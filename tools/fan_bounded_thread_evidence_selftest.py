from pathlib import Path
import argparse,hashlib,json,os,re,shutil,subprocess,sys
from xml.etree import ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
sys.path.insert(0,str(ROOT/'tools'))
from fixtures.sleep_residency.output_scope import (bind_output_environment,checked_output,
                                                   fixture_temporary_directory,project_workspace)

def block(text,signature):
    start=text.index(signature);opened=text.index('{',start);depth=1;end=opened+1
    while depth:
        if text[end]=='{':depth+=1
        elif text[end]=='}':depth-=1
        end+=1
    return text[start:end]

def main():
    parser=argparse.ArgumentParser(description='Actual runtime diagnostics method with deterministic counters/thread-probe seam in a scratch-only Host build; no user CPU benchmark or hardware')
    parser.add_argument('--program',required=True,type=Path);parser.add_argument('--output',help='Retain evidence in a new workspace directory');parser.add_argument('--mode',choices=['legacy','bounded'],required=True);args=parser.parse_args()
    workspace=project_workspace(ROOT);source=args.program.resolve()
    sdk=workspace/'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe'
    feed=workspace/'Environment/Dependency-Caches/nuget-hc-repro-seed-packages'
    if not sdk.is_file() or not sdk.resolve(strict=True).is_relative_to(workspace):parser.error('workspace-local .NET SDK is missing')
    if not feed.is_dir() or not feed.resolve(strict=True).is_relative_to(workspace):parser.error('workspace-local offline NuGet feed is missing')
    if args.output is None:
        with fixture_temporary_directory(ROOT,prefix='ymcc-fan-thread-evidence-') as folder:
            return run_fixture(Path(folder),source,args.mode,sdk,feed)
    out=checked_output(parser,workspace,args.output)
    try:out.mkdir(parents=True,exist_ok=False)
    except OSError as error:parser.error(f'cannot reserve fresh output directory: {error}')
    return run_fixture(out,source,args.mode,sdk,feed)

def run_fixture(out,source,mode,sdk,feed):
    project=ROOT;hostroot=out/'host';hostroot.mkdir();origin=project/'FanLab/real-host'
    inputs=[]
    for p in origin.iterdir():
        if p.is_file() and p.suffix.lower() in ['.cs','.json']:
            chosen=source if p.name=='Program.cs' else p
            shutil.copyfile(chosen,hostroot/p.name);inputs.append({'name':p.name,'source':str(chosen),'sha256':hashlib.sha256(chosen.read_bytes()).hexdigest()})
    raw=source.read_bytes();text=raw.decode('utf-8-sig');nl='\r\n' if '\r\n' in text else '\n'
    engines=list(re.finditer(r'^internal sealed (?:partial )?class FanHostEngine : IDisposable\s*\{',text,re.MULTILINE))
    if len(engines)!=1:raise RuntimeError('Expected exactly one FanHostEngine declaration')
    start=engines[0].end()
    fields='''
    internal static long RuntimeThreadProbeTimestampForFixture = 1;
    internal static double RuntimeThreadProbeCpuMsForFixture = 0d;
    internal static int RuntimeThreadProbeCallsForFixture = 0;
    internal static int RuntimeThreadProbeDetailsForFixture = 0;
    internal static bool RuntimeThreadProbeThrowForFixture = false;
'''.replace('\n',nl)
    text=text[:start]+fields+text[start:]
    sample=block(text,'    internal void WriteRuntimeDiagnostics()')
    metered=sample.replace('var nowTimestamp = Stopwatch.GetTimestamp();','var nowTimestamp = RuntimeThreadProbeTimestampForFixture;').replace('var nowCpu = process.TotalProcessorTime;','var nowCpu = TimeSpan.FromMilliseconds(RuntimeThreadProbeCpuMsForFixture);').replace('var attributionTimestamp = Stopwatch.GetTimestamp();','var attributionTimestamp = RuntimeThreadProbeTimestampForFixture;')
    needle='                diagnostics.Write("host.runtime-sample", new';assert metered.count(needle)==1
    metered=metered.replace(needle,'                RuntimeThreadProbeDetailsForFixture++;'+nl+needle)
    text=text.replace(sample,metered)
    collector=block(text,'    private (object[] HotThreads, object[] ThreadsAdded, int ThreadsRemovedCount)')
    replacement='''    private (object[] HotThreads, object[] ThreadsAdded, int ThreadsRemovedCount) CollectThreadCpuAttribution(Process process)
    {
        RuntimeThreadProbeCallsForFixture++;
        if (RuntimeThreadProbeThrowForFixture)
        {
            RuntimeThreadProbeThrowForFixture = false;
            throw new IOException("fixture-thread-probe-unavailable");
        }
        return ([new { tid = 7701, cpuDeltaMs = 10d, cpuTotalMs = 20d, startedAt = "fixture", state = "Wait" }], [], 0);
    }'''.replace('\n',nl)
    text=text.replace(collector,replacement);(hostroot/'Program.cs').write_bytes(text.encode('utf-8'))
    xml=(origin/'YeManFanHost.csproj').read_text(encoding='utf-8-sig').replace('<AssemblyName>YeManFanHost</AssemblyName>','<AssemblyName>YeManFanHostEvidenceProbe</AssemblyName>').replace('..\\fan-backend\\YeManFanBackend.csproj',str(project/'FanLab/fan-backend/YeManFanBackend.csproj'))
    # Preserve every formal linked compile input when the Host is built outside its source directory.
    linked=[]
    def bind_compile(match):
        exact=(origin/match.group(1).replace('\\','/')).resolve()
        linked.append({'path':str(exact),'sha256':hashlib.sha256(exact.read_bytes()).hexdigest()})
        from xml.sax.saxutils import escape
        return '<Compile Include="'+escape(str(exact),{'"':'&quot;'})+'"'
    xml=re.sub(r'<Compile Include="([^"]+)"',bind_compile,xml)
    (hostroot/'ProbeHost.csproj').write_text(xml,encoding='utf-8')
    targets=out/'exclude-source-outputs.targets'
    targets.write_text('<Project><Target Name="ExcludeWorkspaceOutputs" BeforeTargets="CoreCompile"><ItemGroup><Compile Remove="$(MSBuildProjectDirectory)/bin/**/*.cs"/><Compile Remove="$(MSBuildProjectDirectory)/obj/**/*.cs"/></ItemGroup></Target></Project>',encoding='utf-8')
    runner=out/'runner';runner.mkdir();shutil.copyfile(Path(__file__).with_suffix('.cs'),runner/'Program.cs')
    (runner/'Checks.csproj').write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0-windows10.0.19041.0</TargetFramework><UseWPF>true</UseWPF><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>',encoding='utf-8')
    env=os.environ.copy()
    bind_output_environment(out,env)
    env.update({key:str(out/leaf) for key,leaf in {'USERPROFILE':'profile','LOCALAPPDATA':'profile/Local',
        'APPDATA':'profile/Roaming','DOTNET_CLI_HOME':'dotnet-home','NUGET_PACKAGES':'nuget',
        'NUGET_HTTP_CACHE_PATH':'http-cache','NUGET_PLUGINS_CACHE_PATH':'plugins-cache','NUGET_SCRATCH':'nuget-temp'}.items()})
    env.update(DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_NOLOGO='1',DOTNET_GENERATE_ASPNET_CERTIFICATE='false',
        DOTNET_ADD_GLOBAL_TOOLS_TO_PATH='0',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE='true',
        DOTNET_CLI_USE_MSBUILD_SERVER='0',DOTNET_EnableDiagnostics='0',MSBUILDDISABLENODEREUSE='1')
    config=out/'NuGet.Config'
    settings=ET.Element('configuration');sources=ET.SubElement(settings,'packageSources')
    ET.SubElement(sources,'clear');ET.SubElement(sources,'add',key='workspace-offline',value=str(feed))
    ET.ElementTree(settings).write(config,encoding='utf-8')
    for name,proj,dest in [('host',hostroot/'ProbeHost.csproj',out/'host-bin'),('runner',runner/'Checks.csproj',out/'runner-bin')]:
        with (out/(name+'-build.log')).open('w',encoding='utf-8') as log:
            r=subprocess.run([str(sdk),'build',str(proj),'-c','Release','-p:CustomAfterMicrosoftCommonTargets='+str(targets),
                '--artifacts-path',str(out/(name+'-artifacts')),'-o',str(dest),'--disable-build-servers',
                '-p:UseSharedCompilation=false','-p:NuGetAudit=false','-p:RestoreConfigFile='+str(config)],
                cwd=out,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=180)
        if r.returncode:print((out/(name+'-build.log')).read_text(encoding='utf-8',errors='replace'));return r.returncode
    with (out/'run.log').open('w',encoding='utf-8') as log:
        r=subprocess.run([str(sdk),str(out/'runner-bin/Checks.dll'),str(out/'host-bin/YeManFanHostEvidenceProbe.dll'),str(out/'logs'),mode,str(out/'result.json')],
            cwd=out,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=60)
    binding={'productProgramSha256':hashlib.sha256(raw).hexdigest(),'originalDiagnosticsMethodSha256':hashlib.sha256(sample.encode()).hexdigest(),'originalCollectorSha256':hashlib.sha256(collector.encode()).hexdigest(),'instrumentedProgramSha256':hashlib.sha256(text.encode()).hexdigest(),'hostInputs':inputs,'linkedCompileInputs':linked,'formalProjectSha256':hashlib.sha256((origin/'YeManFanHost.csproj').read_bytes()).hexdigest(),'runnerSourceSha256':hashlib.sha256(Path(__file__).with_suffix('.cs').read_bytes()).hexdigest(),'mode':mode,'scope':'Actual diagnostics scheduling, logger, maintenance finally and control state; process CPU/timestamps and thread collector replaced only in scratch; other process metadata getters read fixture process only; no real Host Main, HC, device, sleep or CPU performance timing','exit':r.returncode}
    (out/'binding.json').write_text(json.dumps(binding,ensure_ascii=False,indent=2),encoding='utf-8');print((out/'run.log').read_text(encoding='utf-8'));return r.returncode
if __name__=='__main__':
    try:sys.exit(main())
    except Exception as error:print(str(error),file=sys.stderr);sys.exit(1)
