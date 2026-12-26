"""Opt-in Decky recovery tests. No installed services, device I/O or real sleep."""
from __future__ import annotations
import argparse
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
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def steps(group, out, sim, assets, steam):
    """One producer per step. --plan and actual execution consume this same list."""
    def node(name, script, *args, limit=60):
        return name, limit, ['node', 'tools/'+script, *args]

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
        yield 'menu-native',90,['pwsh','-NoProfile','-File','tools/verify-screen-touchpads-standalone-special.ps1',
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
        yield 'typecheck',125,['node','node_modules/vue-tsc/bin/vue-tsc.js','--noEmit']


def check(name, log, out, sim):
    """Require actual receipts where the consumer emits structured results."""
    text = log.read_text('utf-8-sig', errors='replace').strip()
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
        require(contacts.issubset(row['name'] for row in r['cases']),name)
        live={f'rog-live-{key}-{host}-{n}' for key in ('home','qam') for host in ('held','empty') for n in range(28,39)}
        require(live.issubset(row['name'] for row in r['cases']),name)
        return {'cases':len(r['cases']),'menuWake':len(expected),'win5Contact':len(contacts),'rogLive':len(live)}
    if name=='steam-disk':
        r=read(log)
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
                len(cases)==7 and all(row['passed'] for row in cases.values()) and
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
    if name in ('cpu','dual','offline'):
        rows=[json.loads(line) for line in text.splitlines()]
        proof=[row for row in rows if row.get('event')=='PASS']
        require(len(proof)==1 and not proof[0]['errors'] and proof[0]['writeCount']==int(name=='cpu'),'browser result')
        return proof[0]
    if name.startswith('wp-'):
        r=read(out/name/'wallpaper-startup-results.json')
        require(r['ok'] and r['checks']>0 and len(r['results'])==1 and r['results'][0]['variant']==name[3:],name)
        return {'checks':r['checks']}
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
    if name in ('client','qam_placement','slider_drag','connection_probe','qam-power'):
        pattern={'client':r'Mirror client tests passed: (\d+)','qam_placement':r'contracts passed: (\d+)',
                 'slider_drag':r'Slider drag regression PASS (\d+)','connection_probe':r'Connection probe PASS (\d+)',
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


def compare_archive(path, modules):
    import zipfile
    from steam_wake_relogin_readback import inspect
    with zipfile.ZipFile(path) as archive:
        return compare_field(modules,inspect(archive))


def save(path, report):
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n','utf8')
    tmp.replace(path)


def run_child(command, env, timeout, log):
    with log.open('xb') as stream:
        child=subprocess.Popen(command,env=env,stdout=stream,stderr=subprocess.STDOUT,
                               creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            return child.wait(timeout)
        finally:
            if child.poll() is None:
                # Only terminate the process tree started by this invocation.
                subprocess.run(['taskkill.exe','/pid',str(child.pid),'/t','/f'],timeout=10,
                               stdout=stream,stderr=subprocess.STDOUT)
                child.wait(timeout=5)


def main():
    os.chdir(ROOT)
    parser=argparse.ArgumentParser(description=__doc__,allow_abbrev=False)
    parser.add_argument('--profile',choices=(*PROFILES,'full'),default='quick')
    parser.add_argument('--plan',action='store_true')
    parser.add_argument('--keep-copies',action='store_true',help='keep successful wake scratch files unpacked')
    parser.add_argument('--assets',type=Path,default=TESTING/'Workspace/DeckyRecoveryInputs/v4.0.0')
    parser.add_argument('--steam-sp',type=Path,default=Path('D:/Game/Steam/steamui/chunk~5ad53110ba.js'))
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--steam-dir',type=Path,help='Use a specific Steam DLL pair instead of the installed pair')
    source.add_argument('--simulation-only',action='store_true',help='Explicitly omit real DLL qualification in wake/full')
    parser.add_argument('--compare-relogin',type=Path,help='Compare the disk result with one original wake log ZIP (diagnostic only)')
    parser.add_argument('--budget',type=int,choices=range(1,1801),metavar='1..1800',default=900)
    args=parser.parse_args()
    registry=read(REGISTRY)['tests']['deckyReconnect']
    require(registry['id']==ID and registry['profiles']==list(PROFILES) and
            Path(registry['path'])==Path(__file__).resolve().relative_to(ROOT),'Decky suite registration mismatch')
    selected=PROFILES if args.profile=='full' else [args.profile]
    key='D4-'+time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8]
    out=TESTING/'Evidence/DeckyRecovery'/key
    sim=TESTING/'Evidence/Build/Sim/Temp'/key
    assets=args.assets.resolve()
    plan=[]
    if args.steam_dir or args.simulation_only:
        require('wake' in selected, 'Steam qualification options require wake or full')
    disk='wake' in selected and not args.simulation_only
    if args.compare_relogin:
        require(disk,'--compare-relogin requires wake or full with a disk check')
    if disk:
        source_args=[str(args.steam_dir.resolve())] if args.steam_dir else []
        plan.append(dict(group='wake',name='steam-disk',limit=100,status='NOT_RUN',
                         argv=[sys.executable,'-B',str(FIX/'steam_disk_contract.py'),*source_args]))
    for group in selected:
        for name,limit,cmd in steps(group,out,sim,assets,args.steam_sp.resolve()):
            plan.append(dict(group=group,name=name,limit=limit,argv=list(map(str,cmd)),status='NOT_RUN'))
    require(plan and len({x['name'] for x in plan})==len(plan),'empty plan or duplicate step')
    report=dict(id=ID,profile=args.profile,budget=args.budget,status='PLAN',steps=plan,realSleep=False,installedSteam=False)
    report['nativeDiskSource']=('supplied' if args.steam_dir else 'installed') if disk else 'none'
    report['nativeDiskCompatibility']='PENDING' if disk else 'NOT_TESTED'
    report['simulationOnly']=args.simulation_only
    if args.compare_relogin:
        report['comparisonArchive']=str(args.compare_relogin.resolve())
    report['realSteamRecoveryVerified']=False
    compact='wake' in selected and not args.keep_copies
    report['packWakeOnSuccess']=compact
    if args.plan:
        print(json.dumps(report,indent=2))
        return 0
    require(os.name=='nt' and WORK==Path('G:/YeManCC-Work') and TESTING.is_dir(),'requires YMCC Windows workspace')
    require(shutil.disk_usage(WORK).free>20*1024**3,'insufficient G: space')
    out.mkdir(parents=True)
    print(out,flush=True)
    target=out/'result.json'
    start=time.monotonic()
    report.update(status='RUNNING',started=time.time(),evidence=str(out))
    save(target,report)
    try:
        env=os.environ.copy()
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
            env['NODE_PATH']=os.pathsep.join(filter(None,[module_dir,env.get('NODE_PATH')]))
        files={Path('tools/decky_recovery_suite.py'),REGISTRY,Path('decky-plugin/vendor/decky-loader.lock.json'),
               Path('src/bridge/deckyMirrorHost.ts'),Path('src/bridge/powerLifecycleState.ts'),Path('native/steam_live.js')}
        files.update(p for p in Path('decky-plugin/src').rglob('*') if p.suffix in ('.ts','.tsx'))
        files.update(p for p in FIX.glob('*') if p.suffix in ('.json','.mjs','.cjs'))
        files.update(Path(arg) for step in plan for arg in step['argv'][1:] if Path(arg).is_file())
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
        pins=read(FIX/'inputs.json')
        for item,expected in pins.items():
            if ('browser' if item.endswith('.ts') else 'wallpaper') not in selected:
                continue
            file=assets/item
            require(file.is_file() and digest(file)==expected,'missing or changed fixture input '+str(file))
            files.add(file)
        if 'controls' in selected:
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
            modules=['playwright']
            if 'browser' in selected:
                modules.append('playwright-core')
            if 'controls' in selected:
                modules.extend(['react','react-dom'])
            probe=subprocess.check_output(
                ['node','-e',"console.log(JSON.stringify(process.argv.slice(1).map(m=>require.resolve(m+'/package.json'))))",*modules],
                timeout=min(10,args.budget),env=env,text=True)
            for module,manifest in zip(modules,json.loads(probe),strict=True):
                files.add(Path(manifest))
                if module in ('react','react-dom'):
                    files.add(Path(manifest).parent/'umd'/(module+'.production.min.js'))
                if module=='playwright-core':
                    files.add(Path(manifest).parent/'lib/utilsBundle.js')
        files.add(Path('package.json'))
        report['inputs']={str(p):digest(p) for p in sorted(files)}
        report['tools']={exe:digest(exe) for exe in [sys.executable,shutil.which('node')]}
        for step in plan:
            name=step['name']
            step['status']='RUNNING'
            tick=time.monotonic()
            save(target,report)
            try:
                if name.startswith('wp-'):
                    dest=out/name
                    dest.mkdir()
                    for f in ('react.js','react-dom.js','wake-fixture.mp4'):
                        shutil.copyfile(assets/f,dest/f)
                        require(digest(dest/f)==pins[f],f)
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
                            report['archiveComparison']=comparison
                            print('archive',json.dumps(comparison),flush=True)
                        except Exception as error:
                            report['comparisonError']=str(error)
                    require(code==0 and ready,f'Steam disk contract rejected, see {log}')
                    require('comparisonError' not in report,report.get('comparisonError'))
                else:
                    require(code==0,f'{name} exit {code}, see {log}')
                    step['receipt']=check(name,log,out,sim)
                step['status']='PASS'
            except (TimeoutError,subprocess.TimeoutExpired):
                step['status']='TIMEOUT'
                raise
            except BaseException:
                step['status']='FAIL'
                raise
            finally:
                step['seconds']=round(time.monotonic()-tick,3)
                save(target,report)
                print(name,step['status'],step['seconds'],flush=True)
        for file,sha in report['inputs'].items():
            require(digest(file)==sha,'source changed during run '+file)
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
        save(target,report)
    # Archive after all native consumers and their log checks have finished.
    # Preserve the test outcome separately from storage failures.
    if compact and report['status']=='PASS':
        try:
            runner=WORK/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
            child=subprocess.run([runner,FIX/'pack_wake.mjs',key],env=env,cwd=ROOT,
                                 capture_output=True,encoding='utf-8',errors='replace')
            require(child.returncode==0,child.stderr[-1200:] or 'wake archive failed')
            report['nativeArchive']=json.loads(child.stdout)
        except (ValueError,OSError) as error:
            report['nativeArchiveError']=str(error)
            print('Wake archive failed:',error,file=sys.stderr)
        report['includingArchiveSeconds']=round(time.monotonic()-start,3)
        save(target,report)
    print(args.profile,report['status'],report['passed'],'/',len(plan),
          'nativeDisk='+report['nativeDiskCompatibility'],'realRecovery=NOT_TESTED',target)
    return 0 if report['status']=='PASS' and 'nativeArchiveError' not in report else 1


if __name__=='__main__':
    sys.exit(main())
