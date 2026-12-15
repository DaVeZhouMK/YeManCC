from pathlib import Path
import argparse,hashlib,json,os,re,stat,subprocess,sys

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from fixtures.sleep_residency.output_scope import bind_output_environment, checked_output, fixture_temporary_directory

WORK_ROOT = Path('G:/YeManCC-Work')

def checked_workspace_path(value):
    path = Path(os.path.abspath(value))
    relative = path.relative_to(WORK_ROOT)
    for part in [WORK_ROOT, *(WORK_ROOT.joinpath(*relative.parts[:i]) for i in range(1, len(relative.parts)+1))]:
        try:
            info = part.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f'Redirected fixture path: {part}')
    return path

def extract(text,signature):
    start=text.index(signature);begin=text.index('{',start);depth=1;end=begin+1
    while depth:
        if text[end]=='{':depth+=1
        elif text[end]=='}':depth-=1
        end+=1
    return text[start:end]

def extract_disarm(text):
    receipt='static bool fanLeaseKeepaliveReceiptCurrentLocked('
    disarm='static void fanLeaseKeepaliveDisarm(const char* reason, const std::string* expectedLease'
    if receipt not in text:return extract(text,disarm+') {')
    expires='static void fanLeaseKeepaliveExpireRendererGrace('
    helpers=['static bool fanLeaseKeepaliveClearLocked()','static void fanLeaseKeepaliveLogDisarm(']
    signatures=[receipt,*(helpers if expires in text else []),disarm+',',*([expires] if expires in text else [])]
    return '#define FIXTURE_BOUND_RECEIPT 1\n'+'\n'.join(extract(text,sig) for sig in signatures)

def main():
    parser=argparse.ArgumentParser(description='Exact Fan keepalive tick with real JSON and inert transport/clock/log boundaries; no hardware or CPU timing')
    parser.add_argument('--native',required=True,type=Path)
    parser.add_argument('--output',type=Path,help='Retain files in a new workspace subdirectory; default: temporary workspace run')
    parser.add_argument('--mode',choices=['eager','guarded'],required=True)
    args=parser.parse_args()
    try:
        source=checked_workspace_path(args.native)
        project=checked_workspace_path(Path(__file__).absolute().parents[1])
        if not source.is_file():
            raise ValueError(f'Native source not found: {source}')
        if args.output is not None:
            out=checked_output(parser,WORK_ROOT,args.output)
            if out.exists():
                raise ValueError('Output must be a new workspace subdirectory; existing evidence will not be cleared')
    except (OSError, ValueError) as error:
        parser.error(str(error))

    if args.output is not None:
        out.mkdir(parents=True)
        return run_fixture(project,source,out,args.mode,retain=True)

    with fixture_temporary_directory(project,prefix='fan-keepalive-') as directory:
        return run_fixture(project,source,Path(directory),args.mode,retain=False)

def run_fixture(project,source,out,mode,*,retain):
    temp=out/'tmp'
    temp.mkdir()
    child_env=os.environ.copy()
    bind_output_environment(temp,child_env)
    raw=source.read_bytes();text=raw.decode('utf-8-sig')
    original=extract(text,'static void fanLeaseKeepaliveTick() {')
    disarm=extract_disarm(text)
    (out/'DisarmExtract.inc').write_bytes(disarm.encode('utf-8'))
    patterns=[(r'json detail = (\{\s*\{"status", static_cast<int>\(status\)\},\s*\{"leasePresent", true\},\s*\{"source", "native.ready"\}(?:,\s*\{"requestLeaseSequence", logLeaseSequence\},\s*\{"requestFanPowerGeneration", requestPower\})?\s*\});','CountSuccessDetail'),
              (r'json detail = (\{\s*\{"status", static_cast<int>\(status\)\},\s*\{"errorCode", errorCode\},\s*\{"rejected", rejected\}(?:,\s*\{"missLogSelection", selection\},\s*\{"requestLeaseSequence", logLeaseSequence\},\s*\{"requestFanPowerGeneration", requestPower\})?\s*\});','CountFailureDetail')]
    metered=original;replacements=[]
    for pattern,counter in patterns:
        matches=list(re.finditer(pattern,metered));assert len(matches)==1,counter+' payload shape drift; review fixture'
        match=matches[0];replacement='json detail = '+counter+'('+match.group(1)+');'
        metered=metered[:match.start()]+replacement+metered[match.end():];replacements.append((replacement,match.group(0)))
    leaseCopy='leaseId = g_fanLeaseId;'
    assert metered.count(leaseCopy)==1
    metered=metered.replace(leaseCopy,'FixtureLeaseCopy(leaseId, g_fanLeaseId);',1)
    restored=metered.replace('FixtureLeaseCopy(leaseId, g_fanLeaseId);',leaseCopy,1)
    for replacement,before in replacements:
        assert restored.count(replacement)==1;restored=restored.replace(replacement,before,1)
    assert restored==original,'metering changed production control code'
    success_payload = re.search(patterns[0][0], original).group(1)
    success_scope = '#define FIXTURE_SUCCESS_REQUEST_SCOPE 1\n' if 'requestLeaseSequence' in success_payload else ''
    (out/'TickExtract.inc').write_bytes((success_scope + metered).encode('utf-8'))
    fixture=Path(__file__).with_suffix('.cpp');fixture_copy=out/'fixture.cpp';fixture_copy.write_bytes(fixture.read_bytes())
    compile_cmd=out/'compile.cmd'
    compile_cmd.write_text('@echo off\nset "PATH=%SystemRoot%\\System32;%PATH%"\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\nif errorlevel 1 exit /b 1\ncl /nologo /std:c++20 /EHsc /W4 /WX /utf-8 /MT /I"'+str(project/'native')+'" /I"'+str(out)+'" "'+str(fixture_copy)+'" /Fo"'+str(out/'fixture.obj')+'" /Fe"'+str(out/'fixture.exe')+'"\n',encoding='ascii')
    with (out/'compile.log').open('w',encoding='utf-8') as log:compiled=subprocess.run(['cmd.exe','/d','/c',str(compile_cmd)],cwd=out,env=child_env,stdout=log,stderr=subprocess.STDOUT)
    if compiled.returncode:print((out/'compile.log').read_text(encoding='utf-8',errors='replace'));return compiled.returncode
    cases=['steady','transitions','auth401','auth403','rejected409','stale-owner','off-after-post','early-gates','throttle-and-inflight','renderer-grace','payload-failure-before-exchange','transient-miss-throttle','busy-admission','busy-auth-refused','busy-lifecycle-refused','busy-off-inflight','busy-new-owner-inflight','busy-sleep-boundary','busy-renderer-grace','post-exception-retry','post-allocation-exception','lease-copy-exception','throw-after-owner-change','throw-after-off','reentrant-post-exception'];results=[]
    cases.extend(['miss-outcome-scope','miss-after-recovery','miss-detail-exception-on-rejection','public-power-admission'])
    cases.extend(['withdrawn-success','withdrawn-rejection','republished-success','new-power-success',
                  'same-id-rearm-success','same-id-rearm-rejection','withdrawn-before-disarm'])
    cases.extend(['renderer-expiry-same-lease','renderer-expiry-new-lease','renderer-expiry-second-reload',
                  'renderer-expiry-suspend','renderer-expiry-off'])
    cases.extend(['renderer-renewal-during-clock-read', 'renewal-boundary', 'grant-miss-then-expiry'])
    for case in cases:
        run=subprocess.run([str(out/'fixture.exe'),case,mode],cwd=out,env=child_env,capture_output=True,text=True,encoding='utf-8')
        if retain:
            (out/(case+'.log')).write_text(run.stdout+run.stderr,encoding='utf-8')
        if run.returncode not in (0,1):raise RuntimeError('fixture execution failed: '+run.stdout+run.stderr)
        value=json.loads(run.stdout);assert value['ok']==(run.returncode==0);results.append(value)
        print(('PASS 'if value['ok']else'FAIL ')+case+' success-detail-materializations='+str(value['successDetailsConstructed']))
        if not retain and not value['ok']:
            print(run.stdout+run.stderr,file=sys.stderr,end='')
    # Bind the tested region even if another task edited an unrelated part of main.cpp.
    current=source.read_bytes().decode('utf-8-sig')
    assert extract(current,'static void fanLeaseKeepaliveTick() {')==original,'tick changed during checks'
    assert extract_disarm(current)==disarm,'retirement changed during checks'
    worker=extract(text,'static void fanLeaseKeepaliveThreadProc() {');ensure=extract(text,'static void fanLeaseKeepaliveEnsureThread() {')
    usages=[m.start() for m in re.finditer(r'\bfanLeaseKeepaliveTick\b',text)];assert len(usages)==2 and 'fanLeaseKeepaliveTick();' in worker,'single-worker call-site assumption changed'
    assert 'std::lock_guard<std::mutex> lock(g_fanLeaseKeepaliveMx);' in ensure and 'g_fanLeaseKeepaliveThread.joinable()' in ensure
    sha=lambda b:hashlib.sha256(b).hexdigest()
    result={'ok':all(x['ok']for x in results),'compiled':True,'cases':len(results),'checks':sum(r['checks'] for r in results),'mode':mode,'sourceSha256AtExtraction':sha(raw),'tickSha256':sha(original.encode()),'retirementExtractSha256':sha(disarm.encode()),'meteredSha256':sha(metered.encode()),'fixtureSha256':sha(fixture_copy.read_bytes()),'responseHeaderSha256':sha((project/'native/fan_response_contract.h').read_bytes()),'singleProductionTickCaller':True,'workerSha256':sha(worker.encode()),'threadCreationSha256':sha(ensure.encode()),'scope':'actual production tick/retirement and real JSON/receipt header; reversible payload/lease-copy fault wrappers; deterministic clock/transport/log/power; no native transport, Host, HC, devices or CPU timing','hardwareCalls':0,'cpuBenchmark':False,'results':results}
    if retain:
        (out/'result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:result[k] for k in ['ok','cases','checks','mode','tickSha256','singleProductionTickCaller']}))
    return 0 if result['ok']else 1

if __name__=='__main__':
    try:sys.exit(main())
    except Exception as error:print(str(error),file=sys.stderr);sys.exit(1)
