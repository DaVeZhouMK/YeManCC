from pathlib import Path
import argparse,hashlib,json,os,re,runpy,stat,subprocess,sys,datetime

HERE=Path(__file__).resolve().parent
PROJECT=HERE.parent.parent
WORKSPACE=PROJECT.parents[2]
p=argparse.ArgumentParser()
p.add_argument('--before',default=HERE/'LegacyFunctions.cs',help='Saved InputHost Program.cs inside the workspace')
p.add_argument('--output',help='Retain evidence in a new workspace directory (default: self-cleaning scratch)')
args=p.parse_args()
if os.name!='nt' or (WORKSPACE/'Mainline/YeManCC-source/YeManCC')!=PROJECT or WORKSPACE!=Path(r'G:\YeManCC-Work'):
 p.error('run the fixture from the sole G:/YeManCC-Work mainline')
scope=runpy.run_path(str(HERE.parent/'fixtures/sleep_residency/output_scope.py'))
rawBefore=Path(args.before)
if not rawBefore.name or rawBefore.suffix.lower()!='.cs' or ':' in rawBefore.name or rawBefore.name.endswith(' '):
 p.error('before input must be an ordinary .cs file')
BEFORE=scope['checked_output'](p,WORKSPACE,rawBefore.absolute().parent)/rawBefore.name
try:
 info=BEFORE.lstat()
 if (not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_file_attributes&stat.FILE_ATTRIBUTE_REPARSE_POINT or
     BEFORE.resolve(strict=True)!=BEFORE or info.st_size>16*1024*1024):
  p.error('before input must be an ordinary workspace file within the input budget')
except OSError as error:p.error(f'cannot inspect before input: {error}')
if args.output is None:
 args.before=str(BEFORE)
 os.environ['YMCC_FINGERPRINT_EPHEMERAL']='1'
 status=scope['run_ephemeral'](p,WORKSPACE,args,Path(__file__).resolve(),'fingerprint-',output_flag='--output')
 print('FIXTURE_SCRATCH_CLEANED',flush=True)
 raise SystemExit(status)
OUT=scope['reserve_output'](p,WORKSPACE,args.output)
beforeBytes=BEFORE.read_bytes();source=beforeBytes.decode('utf-8-sig');helperPath=PROJECT/'InputHost/CanonicalFrameFingerprintMemo.cs';helperBytes=helperPath.read_bytes();helper=helperBytes.decode('utf-8-sig')
def extract(name,source=source):
 matches=list(re.finditer(r'^    private static (?:string|void) '+name+r'\([^\n]*\)',source,re.M))
 if len(matches)!=1:raise ValueError('expected one exact function '+name)
 match=matches[0]
 start=match.start();op=source.index('{',match.end());depth=1;i=op+1
 while depth:
  if source[i]=='{':depth+=1
  elif source[i]=='}':depth-=1
  i+=1
 return source[start:i]
legacy=extract('CanonicalFrameHash');append=extract('AppendFrameHashBits')
# Only the two reviewed, LF-normalized functions may reach the compiler.
baseline=(legacy+'\n\n'+append+'\n').replace('\r\n','\n').encode()
if hashlib.sha256(baseline).hexdigest()!='8a5736e7619287541b669697cc9288cffb26983d1349eae5502b236f04f0a48f':
 p.error('unreviewed legacy function bytes')
shaBlock=re.compile(r'        Span<byte> hash = stackalloc byte\[32\];\r?\n        SHA256.HashData\(canonical\[\.\.count\], hash\);\r?\n        return Convert.ToHexStringLower\(hash\);')
assert len(shaBlock.findall(legacy))==1
memo=shaBlock.sub('        return CanonicalFrameFingerprintMemo.GetOrCompute(canonical[..count]);',legacy)
currentPath=PROJECT/'InputHost/Program.cs'
currentBytes=currentPath.read_bytes()
currentProgram=currentBytes.decode('utf-8-sig')
actual=extract('CanonicalFrameHash',currentProgram)
actualAppend=extract('AppendFrameHashBits',currentProgram)
def lf(value):return value.replace('\r\n','\n')
expected=memo.replace('Only the returned 64-character hash is allocated.','Byte-identical frames reuse only a successful hash.')
if lf(actual)!=lf(expected):raise ValueError('integrated function differs from measured candidate')
fastZero='''        // Only positive zero has all bits clear. Preserve the sign bit of negative zero.
        if (bits == 0)
        {
            "00000000"u8.CopyTo(destination[count..]);
            count += 8;
            return;
        }
'''
loop='        for (var shift = 28; shift >= 0; shift -= 4)'
if lf(append).count(loop)!=1 or lf(actualAppend) not in (lf(append),lf(append).replace(loop,fastZero+loop)):
 raise ValueError('unreviewed append-bits change')
legacyPublic=legacy.replace('private static string CanonicalFrameHash','internal static string Compute',1);memoPublic=actual.replace('private static string CanonicalFrameHash','internal static string Compute',1)
code='using System;\nusing System.Security.Cryptography;\n\ninternal static class LegacyCanonical\n{\n'+legacyPublic+'\n'+append+'\n}\n\ninternal static class MemoizedCanonical\n{\n'+memoPublic+'\n'+actualAppend+'\n}\n'
(OUT/'GeneratedCanonical.cs').write_text(code,'utf-8')
assert helper.count('SHA256.HashData(canonical, hash);')==1
fault=helper.replace('internal static class CanonicalFrameFingerprintMemo','internal static class CanonicalFrameFingerprintMemoFaultFixture',1).replace('SHA256.HashData(canonical, hash);','FingerprintFaultInjection.HashData(canonical, hash);',1)
(OUT/'GeneratedFaultMemo.cs').write_text(fault,'utf-8')
sha=lambda x:hashlib.sha256(x).hexdigest()
manifest={'schema':1,'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'beforePath':str(BEFORE),'beforeProgramSha256':sha(beforeBytes),'beforeCanonicalFunctionSha256':sha(legacy.encode()),'beforeAppendBitsFunctionSha256':sha(append.encode()),'helperPath':str(helperPath),'helperSha256':sha(helperBytes),'generatedCanonicalSha256':sha(code.encode()),'faultFixtureSha256':sha(fault.encode()),'faultFixtureTransformation':'exact helper source; only class name and SHA target replaced','productOrHardwareAccess':False,'productionProgramEditedByRunner':False}
manifest.update(legacyFunctionsSha256=sha(baseline),actualIntegratedFunctionMatchesCandidate=True,actualIntegratedFunctionSha256=sha(actual.encode()),
 actualAppendSha256=sha(actualAppend.encode()),actualProgramSha256=sha(currentBytes),
 appendFastZeroAdded=lf(append)!=lf(actualAppend))
manifest['toolFiles']=[{'path':str(x),'sha256':sha(x.read_bytes())} for x in [HERE/'Program.cs',HERE/'CanonicalFrameFingerprintSelfTest.csproj',Path(__file__)]]
(OUT/'input-source-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n','utf-8')
env=os.environ.copy()
scope['bind_output_environment'](OUT,env)
env.update({name:str(OUT/leaf) for name,leaf in {'USERPROFILE':'profile','LOCALAPPDATA':'profile/Local',
 'APPDATA':'profile/Roaming','DOTNET_CLI_HOME':'dotnet-home','NUGET_PACKAGES':'nuget',
 'NUGET_HTTP_CACHE_PATH':'http-cache','NUGET_PLUGINS_CACHE_PATH':'plugins-cache','NUGET_SCRATCH':'nuget-temp'}.items()})
env.update(DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_NOLOGO='1',DOTNET_GENERATE_ASPNET_CERTIFICATE='false',
 DOTNET_ADD_GLOBAL_TOOLS_TO_PATH='0',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE='true',DOTNET_CLI_USE_MSBUILD_SERVER='0',
 DOTNET_EnableDiagnostics='0',MSBUILDDISABLENODEREUSE='1')
dotnet=WORKSPACE/'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe'
if not dotnet.is_file() or not dotnet.resolve(strict=True).is_relative_to(WORKSPACE):p.error('workspace-local .NET SDK is missing')
config=OUT/'NuGet.Config';config.write_text('<configuration><packageSources><clear /></packageSources></configuration>','utf-8')
cmd=[str(dotnet),'build',str(HERE/'CanonicalFrameFingerprintSelfTest.csproj'),'-c','Release','--nologo','--disable-build-servers','-p:EvidenceRoot='+str(OUT),'-p:BaseIntermediateOutputPath='+str(OUT/'obj')+os.sep,'-p:OutputPath='+str(OUT/'bin')+os.sep,'-p:RestoreConfigFile='+str(config),'-p:NuGetAudit=false','-p:UseSharedCompilation=false']
with (OUT/'build.log').open('w',encoding='utf-8') as f:result=subprocess.run(cmd,stdout=f,stderr=subprocess.STDOUT,env=env)
if result.returncode:
 print((OUT/'build.log').read_text('utf-8'));sys.exit(result.returncode)
binary=OUT/'bin/CanonicalFrameFingerprintSelfTest.dll'
with (OUT/'run.log').open('w',encoding='utf-8') as f:result=subprocess.run([str(dotnet),str(binary),str(OUT)],stdout=f,stderr=subprocess.STDOUT,env=env)
manifest['actualProgramStable']=currentPath.read_bytes()==currentBytes
manifest['binarySha256']=sha(binary.read_bytes());manifest['exitCode']=result.returncode;manifest['helperUnchangedDuringRun']=helperBytes==helperPath.read_bytes();manifest['beforeUnchangedDuringRun']=beforeBytes==BEFORE.read_bytes();(OUT/'run-binding.json').write_text(json.dumps(manifest,indent=2)+'\n','utf-8')
if result.returncode:
 print((OUT/'run.log').read_text('utf-8'));sys.exit(result.returncode)
if not manifest['actualProgramStable'] or not manifest['helperUnchangedDuringRun'] or not manifest['beforeUnchangedDuringRun']:
 raise RuntimeError('fixture inputs changed during replay')
r=json.loads((OUT/'results.json').read_text('utf-8'));print('CORRECTNESS',r['correctness']);print('DYNAMIC_GATE',r['benchmarks']['dynamicGatePassed'])
for x in r['benchmarks']['cases']:print(x['name'],'old_ns',round(x['oldMedianNs'],2),'new_ns',round(x['newMedianNs'],2),'ratio',round(x['ratio'],3),'old_bytes',x['oldBytesPerCall'],'new_bytes',x['newBytesPerCall'])
print('SOURCE_BINDING',json.dumps({key:manifest.get(key) for key in ('beforeProgramSha256','legacyFunctionsSha256','helperSha256','actualIntegratedFunctionMatchesCandidate','actualProgramStable','appendFastZeroAdded','binarySha256')}))
if os.environ.get('YMCC_FINGERPRINT_EPHEMERAL')!='1':print('EVIDENCE',OUT)
