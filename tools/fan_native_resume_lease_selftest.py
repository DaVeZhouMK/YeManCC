from pathlib import Path
import argparse,hashlib,json,os,subprocess,sys,shutil
REPO=Path(__file__).resolve().parent.parent;TOOLS=REPO/'tools'
sys.dont_write_bytecode=True
sys.path.insert(0,str(TOOLS))
from fixtures.sleep_residency.output_scope import (bind_output_environment,checked_output,
                                                   fixture_temporary_directory,project_workspace)
from fan_power_http_transport_selftest import run_fixture as run_ticketed_fixture

LEGACY_WORKER='static void fanHostEmergencyResume(unsigned long long generation) {'
TICKETED_WORKER='static void fanHostEmergencyResume(unsigned long long generation, ymcc::fan_resume::RequestTicket ticket) {'

def main():
    parser=argparse.ArgumentParser(description='Replay the matching legacy or ticketed Native Fan resume lease cases')
    parser.add_argument('evidence_root',nargs='?',help='Retain evidence in a new workspace directory')
    parser.add_argument('native_source',nargs='?',type=Path)
    args=parser.parse_args()
    source=(args.native_source or REPO/'native/main.cpp').resolve()
    if args.evidence_root is None:
        with fixture_temporary_directory(REPO,prefix='ymcc-fan-resume-lease-') as folder:
            return run_fixture(Path(folder),source)
    out=checked_output(parser,project_workspace(REPO),args.evidence_root)
    try:out.mkdir(parents=True,exist_ok=False)
    except OSError as error:parser.error(f'cannot reserve fresh output directory: {error}')
    return run_fixture(out,source)

def run_fixture(out,source):
    s=source.read_text(encoding='utf-8-sig').replace('\r\n','\n')
    signatures=(s.count(LEGACY_WORKER),s.count(TICKETED_WORKER))
    if signatures==(0,1):
        return run_ticketed_fixture(out,source,'--resume-lease-only',None)
    if signatures!=(1,0):
        print('Expected exactly one recognized Fan resume worker definition',file=sys.stderr)
        return 2
    return run_legacy_fixture(out,source,s)

def run_legacy_fixture(out,source,s):
    def block(start,end):
     a=s.index(start);b=s.index(end,a+len(start));return s[a:b]
    parts=[block('static bool isFanLeaseIdValid(', 'static std::string fanApiPathFromObject('),block('static void fanLeaseKeepaliveArm(const std::string& leaseId,','static void fanHostNoteMsiModeWrite('),block('static std::string fanHostResponseRequestId(HINTERNET request) {','// 同类入口')]
    if 'struct FanBoundaryHttpReply {' in s:parts.append(block('struct FanBoundaryHttpReply {','struct FanBoundaryEvidence {'))
    parts.extend([block('struct FanBoundaryEvidence {','static bool fanHostEmergencyPost('),block('static bool fanHostEmergencyPost(','// ── Q1'),block('static bool fanHostEmergencyGetState(','static bool fanHostEmergencySuspend('),block('static bool fanHostEmergencySuspend(','/**\n * Main-process exit'),block('using FanResumeHostReply =',LEGACY_WORKER)])
    a=s.index(LEGACY_WORKER);b=s.index('\nstatic ',a+20);parts.append(s[a:b])
    extract='\n'.join(parts);port='WinHttpConnect(session, L"127.0.0.1", 8765, 0)';assert extract.count(port) in [1,2],extract.count(port);replaced=extract.replace(port,'WinHttpConnect(session, L"127.0.0.1", fixturePort, 0)')
    replaced=replaced.replace('static std::string parseFanLeaseIdText(const std::string& text) {','static std::string parseFanLeaseIdText(const std::string& text) {\n    ++leaseBodyParses;',1)
    headerSource=source.parent/'fan_resume_evidence.h'
    if not headerSource.is_file():headerSource=REPO/'native/fan_resume_evidence.h'
    shutil.copy2(headerSource,out/'fan_resume_evidence.h')
    (out/'PowerExtract.inc').write_text(replaced,encoding='utf-8');(out/'source-binding.json').write_text(json.dumps({'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'extractSha256':hashlib.sha256(extract.encode()).hexdigest(),'replacements':'Fan loopback port only; source includes actual safe-release classifier, POST/GET, Suspend and full native resume owner/worker; fake identity/token/log sinks, real WinHTTP','files':[str(source)],'headerSha256':hashlib.sha256(headerSource.read_bytes()).hexdigest()},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    cmd='@echo off\ncall "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul\nif errorlevel 1 exit /b 1\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /wd4189 /wd4505 /MT /I"'+str(out)+'" /I"'+str(REPO/'native')+'" /I"'+str(REPO/'deps/json')+'" "'+str(TOOLS/'fan_native_resume_lease_selftest.cpp')+'" /Fo"'+str(out/'fixture.obj')+'" /Fe"'+str(out/'fixture.exe')+'"\n'
    (out/'compile.cmd').write_text(cmd,encoding='ascii')
    env=os.environ.copy()
    bind_output_environment(out,env)
    env['VSCMD_SKIP_SENDTELEMETRY']='1'
    def run(command,timeout):
        return subprocess.run(command,cwd=out,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace',timeout=timeout)
    p=run(['cmd.exe','/d','/c',str(out/'compile.cmd')],90)
    (out/'compile.txt').write_text(p.stdout,encoding='utf-8')
    print(p.stdout[-3500:])
    if p.returncode:return p.returncode
    p=run(['node',str(TOOLS/'fan_native_resume_lease_selftest.mjs'),str(out)],120)
    (out/'run.txt').write_text(p.stdout,encoding='utf-8')
    print(p.stdout)
    current=source.read_text(encoding='utf-8-sig').replace('\r\n','\n');assert all(part in current for part in parts),'an owned Fan function drifted during the gate'
    assert hashlib.sha256(headerSource.read_bytes()).hexdigest()==json.loads((out/'source-binding.json').read_text())['headerSha256'],'Fan resume header drifted during the gate'
    return p.returncode

if __name__=='__main__':sys.exit(main())
