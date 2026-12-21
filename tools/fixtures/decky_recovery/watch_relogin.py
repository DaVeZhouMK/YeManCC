"""Opt-in Windows field observation. Does not interrupt Steam, change networking or launch a game."""
import argparse
import ctypes
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid

TOOLS = Path(__file__).resolve().parents[2]
ROOT = TOOLS.parent
sys.path.insert(0, str(TOOLS))
from steam_wake_relogin_readback import connection_event, primary_conflict, require, verified_card


def process_interference(events):
    return any(e['event'] in ('launch', 'additional-process', 'untracked', 'primary-changed') for e in events)


def verdict(events, samples, *, native_reference=False):
    """Event timestamps are Steam log seconds. Observation timestamps are UTC epoch seconds."""
    if process_interference(events):
        return 'PROCESS_INTERFERENCE'
    if len(samples)<2 or not samples[0]['running']:
        return 'INSUFFICIENT_EVIDENCE'
    def times(name):
        return [e['time'] for e in events if e['event']==name]
    drop, login, ssgl = times('disconnect'), times('login'), times('ssgl')
    if len(drop)!=1 or len(login)!=1 or len(ssgl)!=1 or not (
            samples[0]['time'] < drop[0] < login[0] and abs(login[0]-ssgl[0])<=1):
        return 'RELOGIN_NOT_OBSERVED'
    if not any(drop[0]<=s['time']<login[0] and s['running'] for s in samples):
        return 'INSUFFICIENT_EVIDENCE'
    loss = next((s for s in samples if s['status']==11 and not s['listed']), None)
    if loss is None:
        if not native_reference or not all(s['running'] for s in samples):
            return 'LOSS_NOT_OBSERVED_AT_LOGIN'
    elif not login[0]<=loss['time']<=login[0]+6:
        return 'LOSS_NOT_OBSERVED_AT_LOGIN'
    tail = samples[-5:]
    since = login[0] if loss is None else loss['time']
    if len(tail)<5 or tail[0]['time']<since or tail[-1]['time']-tail[0]['time']<5 or not all(
            0 < right['time']-left['time'] <= 5 for left,right in zip(tail,tail[1:])):
        return 'INSUFFICIENT_EVIDENCE'
    if native_reference:
        if loss is None:
            return 'NATIVE_NO_LOSS_OBSERVED'
        return 'NATIVE_LOSS_THEN_RUNNING' if all(s['running'] for s in tail) else 'NATIVE_LOSS_UNRESOLVED'
    return 'CARD_RECOVERED' if all(s['running'] for s in tail) else 'CARD_RECOVERY_FAILED'


def events_since(filename, lines, app, full, pid):
    for line in lines:
        if len(line)<22 or line[0]!='[' or line[20:22]!='] ':
            continue
        body = line[22:]
        kind = None
        if filename=='connection_log.txt':
            kind = connection_event(body)
        elif filename=='gameprocess_log.txt':
            if body.startswith('SSGL: logged on while running'):
                kind = 'ssgl'
            elif body.startswith('SSGL: InternalUpdateClientGame indicates change to games list'):
                kind = 'global-list-change'  # No AppID in this event.
            elif body.startswith(f'AppID {full} adding PID '):
                kind = 'additional-process'
            elif body.startswith(f'AppID {full} no longer tracking PID {pid},'):
                kind = 'untracked'
        elif filename=='console_log.txt' and primary_conflict(body, app, pid):
            kind = 'primary-changed'
        elif filename=='console_log.txt' and body.startswith(f'Game process updated : AppID {app} '):
            # primary_conflict above has already ruled out a different or malformed PID.
            kind = 'primary-updated'
        elif filename=='console_log.txt' and body.startswith(f'GameAction [AppID {app},') and 'LaunchApp changed task' in body:
            kind = 'launch'
        if kind:
            yield dict(event=kind, time=datetime.datetime.strptime(line[1:20],'%Y-%m-%d %H:%M:%S').timestamp())


def native_primary(lines, app, pid, launch):
    # Steam may retain the launcher's *label* after it publishes the actual game PID.
    # Validate the final local primary against the independently tracked executable.
    last = None
    for line in lines:
        if line[:1]!='[' or line[20:22]!='] ':
            continue
        body = line[22:]
        if not any(body.startswith(f'Game process {kind} AppID {app} ')
                   for kind in ('added :','updated :','removed:')):
            continue
        at = datetime.datetime.strptime(line[1:20],'%Y-%m-%d %H:%M:%S').timestamp()
        if at >= launch:
            last = (at, body)
    require(last is not None and not primary_conflict(last[1], app, pid), 'native primary unconfirmed')
    return dict(pid=pid, time=last[0], updated=last[1].startswith('Game process updated : '))


def read_game(fixture, root, account, app, full, *, native_reference=False):
    output = subprocess.run([fixture,'--live-running-read',root,str(account),str(app)],capture_output=True,
                            timeout=8, check=False)
    text = output.stdout.decode('utf-8').replace('\r\n','\n')
    start = text.find('{\n  "hardwareWrites": 0,\n  "runningLinkRead":')
    require(output.returncode==0 and start>=0 and 'STEAM_LIVE_TRANSPORT_OK' in text,'Steam read unavailable')
    data = json.JSONDecoder().raw_decode(text[start:])[0]['runningLinkRead']
    require(data['ok'] is True and data['mutated'] is False and 'runningAppIDs' in data, 'missing read-only response')
    running = verified_card(data,app,full,native_reference=native_reference)
    row=data['overviews'][0]
    return dict(time=time.time(),status=row['localDisplayStatus'],listed=row['inRunningList'],running=running)


def collect(args, out, report):
    import winreg
    from ctypes import wintypes
    from contextlib import ExitStack
    kernel = ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.OpenProcess.restype=wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes=[wintypes.HANDLE,wintypes.DWORD]
    kernel.CloseHandle.argtypes=[wintypes.HANDLE]
    with ExitStack() as held:
        def bind(pid):
            h = kernel.OpenProcess(0x101000,False,pid)
            require(h,'process unavailable')
            held.callback(kernel.CloseHandle,h)
            image = ctypes.create_unicode_buffer(32768)
            length = wintypes.DWORD(len(image))
            times = [ctypes.c_uint64() for _ in range(4)]
            handle = wintypes.HANDLE(h)
            require(kernel.QueryFullProcessImageNameW(handle,0,image,ctypes.byref(length)) and
                    kernel.GetProcessTimes(handle,*map(ctypes.byref,times)), 'process identity unavailable')
            return handle,Path(image.value),str(times[0].value)

        def active():
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r'Software\Valve\Steam\ActiveProcess') as key:
                return tuple(winreg.QueryValueEx(key,k)[0] for k in ('pid','ActiveUser'))

        steam_pid, account = active()
        require(steam_pid and account and steam_pid!=args.game_pid, 'Steam not active')
        steam,exe,steam_birth = bind(steam_pid)
        game,path,born = bind(args.game_pid)
        require(exe.name.lower()=='steam.exe','Steam image changed')
        app=args.appid
        full=str(app) if args.native_reference else str((app<<32)|0x02000000)
        report['targetKind']='native-reference' if args.native_reference else 'shortcut'
        report.update(steam=dict(pid=steam_pid,created=steam_birth),game=dict(pid=args.game_pid,created=born),
                      appid=app,gameid=full)
        def current():
            require(all(kernel.WaitForSingleObject(h,0)==258 for h in (steam,game)) and
                    active()==(steam_pid,account),'Steam, account or game changed')

        env=dict(os.environ, TEMP=str(out), TMP=str(out))
        with (out/'fixture-build.log').open('wb') as log:
            built=subprocess.run(['pwsh','-NoProfile','-File',TOOLS/'steam_live_transport_selftest.ps1',
                                  '-OutputDirectory',out,'-ListenerInventoryOnly'],cwd=ROOT,env=env,
                                  timeout=120,stdout=log,stderr=subprocess.STDOUT,check=False)
        require(built.returncode==0,'transport fixture build or control failed')
        fixture=out/'fixture.exe'
        report['readerSha256']=hashlib.sha256(fixture.read_bytes()).hexdigest()
        logs=exe.parent/'logs'
        files={}
        for name in ('gameprocess_log.txt','connection_log.txt','console_log.txt'):
            log=logs/name
            stat=log.stat()
            files[name]=(stat.st_ino,stat.st_size)
        with (logs/'gameprocess_log.txt').open('rb') as stream:
            stream.seek(max(0,files['gameprocess_log.txt'][1]-2*1024*1024))
            lines=stream.read(2*1024*1024).decode('utf-8-sig').splitlines()
        prefix=f'AppID {full} adding PID {args.game_pid} as a tracked process '
        matches=[line for line in lines if line[22:].startswith(prefix) and
                 line[22+len(prefix):].lstrip('"').lower().startswith(str(path).lower()+'"')]
        require(matches,'missing original process tracking')
        launch=datetime.datetime.strptime(matches[-1][1:20],'%Y-%m-%d %H:%M:%S').timestamp()
        require(abs(launch-(int(born)/10000000-11644473600))<=4,'launch time mismatch')
        if args.native_reference:
            end=files['console_log.txt'][1]
            with (logs/'console_log.txt').open('rb') as stream:
                start=max(0,end-2*1024*1024)
                stream.seek(start)
                rows=stream.read(end-start).decode('utf-8-sig',errors='replace').splitlines()
            report['primary']=native_primary(rows[1:] if start else rows, app, args.game_pid, launch)
        current()
        count=1 if args.control else 1+args.seconds//2
        started=time.monotonic()
        for n in range(count):
            if n:
                time.sleep(2)
                if time.monotonic()-started>args.seconds:
                    break
            current()
            sample=read_game(fixture,exe.parent,account,app,full,native_reference=args.native_reference)
            current()
            report['samples'].append(sample)
            if not n:
                require(sample['running'],'no healthy baseline')
                print('BASELINE_RUNNING',flush=True)
        for name,(identity,offset) in files.items():
            log=logs/name
            stat=log.stat()
            require(stat.st_ino==identity and 0<=stat.st_size-offset<=2*1024*1024,'rotated or oversized log')
            with log.open('rb') as stream:
                stream.seek(offset)
                lines=stream.read(stat.st_size-offset).decode('utf-8-sig').splitlines()
            report['events'].extend(events_since(name,lines,app,full,args.game_pid))
        current()
        if args.native_reference:
            # The native game is a control. Never certify shortcut recovery with its results.
            events=report['events']
            if process_interference(events):
                report['verdict']='PROCESS_INTERFERENCE'
            elif args.control:
                report['verdict']='NATIVE_BASELINE_ONLY'
            else:
                report['verdict']='NATIVE_REFERENCE_ONLY'
                report['observation']=verdict(events,report['samples'],native_reference=True)
        else:
            report['verdict']='BASELINE_ONLY' if args.control else verdict(report['events'],report['samples'])


def main():
    parser=argparse.ArgumentParser(description=__doc__,allow_abbrev=False)
    parser.add_argument('--game-pid',type=int,required=True)
    parser.add_argument('--appid',type=int,required=True)
    parser.add_argument('--native-reference',action='store_true',help='Observe a regular Steam game as a separate reference')
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--control',action='store_true')
    mode.add_argument('--seconds',type=int,choices=(60,90,120))
    args=parser.parse_args()
    require(0<args.game_pid<=0xffffffff and 0<args.appid<=0xffffffff,'invalid target')
    require(not args.native_reference or args.appid<=0xffffff,'invalid native game AppID')
    work=ROOT.parents[2]
    require(work==Path('G:/YeManCC-Work') and os.name=='nt','use the Windows workspace')
    out=work/'Testing/YMCC/Evidence/DeckyRecovery'/('Watch-'+time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8])
    out.mkdir(parents=True,exist_ok=False)
    print(out,flush=True)
    report=dict(verdict='UNKNOWN',samples=[],events=[],readOnly=True,realSleepVerified=False,buttonVerified=False)
    try:
        collect(args,out,report)
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as error:
        report['reason']=type(error).__name__ if isinstance(error,subprocess.TimeoutExpired) else str(error)
    finally:
        (out/'result.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    print(report['verdict'])
    if report['verdict'] in ('CARD_RECOVERY_FAILED','PROCESS_INTERFERENCE'):
        return 1
    return 0 if report['verdict'] in ('CARD_RECOVERED','BASELINE_ONLY','NATIVE_BASELINE_ONLY') else 2


if __name__=='__main__':
    raise SystemExit(main())
