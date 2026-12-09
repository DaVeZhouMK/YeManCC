from pathlib import Path
import argparse,hashlib,json,os,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
sys.path.insert(0,str(ROOT/'tools'))
from fixtures.sleep_residency.output_scope import (bind_output_environment,checked_output,
                                                   fixture_temporary_directory,project_workspace)

def block(text,marker):
    start=text.index(marker)
    opening=text.index('{',start)
    depth=1;pos=opening+1
    while depth:
        if text[pos]=='{': depth+=1
        elif text[pos]=='}': depth-=1
        pos+=1
    return text[start:pos]

def main():
    parser=argparse.ArgumentParser(description='Exact Fan thread-attribution collector with fake read-only thread metadata; no CPU benchmark or hardware.')
    parser.add_argument('--program',required=True,type=Path)
    parser.add_argument('--output',help='Retain evidence in a new workspace directory')
    parser.add_argument('--mode',choices=['legacy','selected'],default='selected')
    args=parser.parse_args()
    program=args.program.resolve()
    workspace=project_workspace(ROOT)
    sdk=workspace/'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe'
    if not sdk.is_file() or not sdk.resolve(strict=True).is_relative_to(workspace):
        parser.error('workspace-local .NET SDK is missing')
    if args.output is None:
        with fixture_temporary_directory(ROOT,prefix='ymcc-fan-thread-metadata-') as folder:
            return run_fixture(program,Path(folder),args.mode,sdk)
    out=checked_output(parser,workspace,args.output)
    try:out.mkdir(parents=True,exist_ok=False)
    except OSError as error:parser.error(f'cannot reserve fresh output directory: {error}')
    return run_fixture(program,out,args.mode,sdk)

def run_fixture(program,out,mode,sdk):
    raw=program.read_bytes();text=raw.decode('utf-8-sig')
    fragments=[block(text,'    private readonly struct ThreadCpuRow'),block(text,'    private (object[] HotThreads, object[] ThreadsAdded, int ThreadsRemovedCount)')]
    shape='    private static (object[] HotThreads, object[] ThreadsAdded) ShapeThreadCpuAttribution('
    if shape in text: fragments.append(block(text,shape))
    fields='    private readonly Dictionary<int, double> lastThreadCpuMs = new();\n    private HashSet<int> lastThreadIds = new();'
    if fields.splitlines()[0] not in text or fields.splitlines()[1] not in text: raise RuntimeError('Production accounting fields changed; review fixture bindings.')
    extracted='using System;\nusing System.Collections.Generic;\nusing System.Linq;\ninternal sealed partial class FanThreadChecks\n{\n'+fields+'\n'+'\n'.join(fragments)+'\n}\n'
    (out/'Collector.cs').write_text(extracted,encoding='utf-8')
    fixture=Path(__file__).with_suffix('.cs').read_bytes();(out/'Program.cs').write_bytes(fixture)
    (out/'ThreadChecks.csproj').write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>',encoding='utf-8')
    manifest={'source':str(program),'sourceSha256':hashlib.sha256(raw).hexdigest(),'fixtureSha256':hashlib.sha256(fixture).hexdigest(),'fragmentSha256':[hashlib.sha256(x.encode()).hexdigest() for x in fragments],'mode':mode,'scope':'exact production row/collector/selection bodies; Process/ProcessThread are deterministic read-only substitutes; no runtime CPU, hardware, Host or sleep operation'}
    (out/'binding.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    env=os.environ.copy()
    bind_output_environment(out,env)
    env.update({key:str(out/leaf) for key,leaf in {'USERPROFILE':'profile','LOCALAPPDATA':'profile/Local',
        'APPDATA':'profile/Roaming','DOTNET_CLI_HOME':'dotnet-home','NUGET_PACKAGES':'nuget',
        'NUGET_HTTP_CACHE_PATH':'http-cache','NUGET_PLUGINS_CACHE_PATH':'plugins-cache','NUGET_SCRATCH':'nuget-temp'}.items()})
    env.update(DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_NOLOGO='1',DOTNET_GENERATE_ASPNET_CERTIFICATE='false',
        DOTNET_ADD_GLOBAL_TOOLS_TO_PATH='0',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE='true',
        DOTNET_CLI_USE_MSBUILD_SERVER='0',DOTNET_EnableDiagnostics='0',MSBUILDDISABLENODEREUSE='1')
    config=out/'NuGet.Config'
    config.write_text('<configuration><packageSources><clear /></packageSources></configuration>','utf-8')
    with (out/'build.log').open('w',encoding='utf-8') as log:
        built=subprocess.run([str(sdk),'build',str(out/'ThreadChecks.csproj'),'-c','Release','-o',str(out/'bin'),
            '--disable-build-servers','-p:UseSharedCompilation=false','-p:NuGetAudit=false',
            '-p:RestoreConfigFile='+str(config)],cwd=out,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=180)
    if built.returncode:
        print((out/'build.log').read_text(encoding='utf-8'));return built.returncode
    with (out/'run.log').open('w',encoding='utf-8') as log:
        ran=subprocess.run([str(sdk),str(out/'bin/ThreadChecks.dll'),mode,str(out/'result.json')],
            cwd=out,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=30)
    print((out/'run.log').read_text(encoding='utf-8'))
    return ran.returncode

if __name__=='__main__':
    try: sys.exit(main())
    except Exception as error: print(str(error),file=sys.stderr);sys.exit(1)
