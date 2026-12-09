from pathlib import Path
import argparse,hashlib,json,os,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
sys.path.insert(0,str(ROOT/'tools'))
from fixtures.sleep_residency.output_scope import (bind_output_environment,checked_output,
                                                   fixture_temporary_directory,project_workspace)

def main():
 p=argparse.ArgumentParser()
 p.add_argument('--native',type=Path,required=True)
 p.add_argument('--output',help='Retain compiled fixture and result in a new workspace directory')
 p.add_argument('--wire-bodies',type=Path)
 a=p.parse_args()
 if a.output is None:
  with fixture_temporary_directory(ROOT,prefix='ymcc-lease-parser-') as folder:
   return run_fixture(a,Path(folder),retain=False)
 out=checked_output(p,project_workspace(ROOT),a.output)
 try:out.mkdir(parents=True,exist_ok=False)
 except OSError as error:p.error(f'cannot reserve fresh output directory: {error}')
 return run_fixture(a,out,retain=True)

def run_fixture(a,out,*,retain):
 root=ROOT;source=a.native.resolve()
 raw=source.read_bytes();text=raw.decode('utf-8-sig');start=text.index('static bool isFanLeaseIdValid(const std::string& id) {');end=text.index('static std::string fanApiPathFromObject(',start);part=text[start:end]
 swaps=[('json::parse(text)','FixtureLeaseParse(text)'),('text.substr(prefixLength, quote - prefixLength)','FixtureLeaseSlice(text, prefixLength, quote - prefixLength)')];metered=part;used=[]
 for old,new in swaps:
  if old in metered:assert metered.count(old)==1;metered=metered.replace(old,new);used.append((old,new))
 restored=metered
 for old,new in reversed(used):restored=restored.replace(new,old)
 assert restored==part
 (out/'LeaseParserExtract.inc').write_bytes(metered.encode('utf-8'));(out/'original-extract.txt').write_bytes(part.encode('utf-8'));fixture=root/'tools/fan_lease_request_parse_selftest.cpp';(out/'fixture.cpp').write_bytes(fixture.read_bytes())
 batch='\n'.join(['@echo off',r'set "PATH=%SystemRoot%\System32;%PATH%"',r'call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul','if errorlevel 1 exit /b 1','cl /nologo /std:c++20 /EHsc /W4 /WX /utf-8 /MT /I"'+str(root/'native')+'" /I"'+str(out)+'" "'+str(out/'fixture.cpp')+'" /Fo"'+str(out/'fixture.obj')+'" /Fe"'+str(out/'fixture.exe')+'"'])
 (out/'compile.cmd').write_text(batch,encoding='ascii')
 env=os.environ.copy()
 bind_output_environment(out,env)
 env['VSCMD_SKIP_SENDTELEMETRY']='1'
 with(out/'compile.log').open('w',encoding='utf-8')as log:r=subprocess.run(['cmd','/d','/c',str(out/'compile.cmd')],cwd=out,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=90)
 if r.returncode:print((out/'compile.log').read_text(encoding='utf-8',errors='replace'));return 2
 r=subprocess.run([str(out/'fixture.exe')]+([str(a.wire_bodies.resolve())]if a.wire_bodies else[]),cwd=out,env=env,capture_output=True,text=True,encoding='utf-8',timeout=30);v=json.loads(r.stdout);assert r.returncode in(0,1);latest=source.read_bytes().decode('utf-8-sig');assert part in latest,'owned parser drift';v.update({'sourceSha256':hashlib.sha256(raw).hexdigest(),'fixtureSha256':hashlib.sha256(fixture.read_bytes()).hexdigest(),'extractSha256':hashlib.sha256(part.encode()).hexdigest(),'meteringRestorationVerified':True})
 if retain:(out/'result.json').write_text(json.dumps(v,indent=2),encoding='utf-8')
 print(json.dumps({'ok':v['ok'],'checks':v['checks'],'cases':len(v['cases']),'failures':v['failures'][:5],'normalRequestGenericParses':v['normalRequestGenericParses']}));return r.returncode
if __name__=='__main__':sys.exit(main())
