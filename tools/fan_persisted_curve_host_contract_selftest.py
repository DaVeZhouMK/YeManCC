from pathlib import Path
import argparse,hashlib,json,subprocess,os,sys

ROOT=Path(__file__).resolve().parents[1]
sys.dont_write_bytecode=True
sys.path.insert(0,str(ROOT/'tools'))
from fixtures.sleep_residency.output_scope import (bind_output_environment,checked_output,
                                                   fixture_temporary_directory,project_workspace)

def extract_last(text):
 sig='private static void ValidateCurve(IReadOnlyList<FanNode> nodes)';start=text.rindex(sig);i=text.index('{',start);depth=1;end=i+1
 while depth:
  if text[end]=='{':depth+=1
  elif text[end]=='}':depth-=1
  end+=1
 return text[start:end]

def main():
 p=argparse.ArgumentParser();p.add_argument('--feature-result',type=Path,required=True);p.add_argument('--output',help='Retain evidence in a new workspace directory');a=p.parse_args()
 workspace=project_workspace(ROOT)
 sdk=workspace/'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe'
 if not sdk.is_file() or not sdk.resolve(strict=True).is_relative_to(workspace):p.error('workspace-local .NET SDK is missing')
 if a.output is None:
  with fixture_temporary_directory(ROOT,prefix='ymcc-host-curve-') as folder:
   return run_fixture(a.feature_result,Path(folder),sdk)
 out=checked_output(p,workspace,a.output)
 try:out.mkdir(parents=True,exist_ok=False)
 except OSError as error:p.error(f'cannot reserve fresh output directory: {error}')
 return run_fixture(a.feature_result,out,sdk)

def run_fixture(feature_result,out,sdk):
 source=ROOT/'FanLab/real-host/Program.cs'
 feature_bytes=feature_result.read_bytes()
 if not json.loads(feature_bytes)['hostCurveCases']:raise ValueError('No effective feature curves to check')
 raw=source.read_bytes();method=extract_last(raw.decode('utf-8-sig'));(out/'HostCurveExtract.cs.txt').write_text(method,encoding='utf-8')
 cs=r'''using System.Text.Json;
sealed record FanNode(double TempC,double DutyPercent);
sealed class FanApiException : Exception {public string Code{get;}public FanApiException(int status,string code,string message):base(message){Code=code;}}
static class HostContract {
 public static bool Accepts(IReadOnlyList<FanNode> nodes){try{ValidateCurve(nodes);return true;}catch(FanApiException e)when(e.Code=="INVALID_CURVE"){return false;}}
__HOST_CURVE_METHOD__
}
static class Program {
 static FanNode[] Curve(JsonElement value)=>value.EnumerateArray().Select(n=>new FanNode(n.GetProperty("tempC").GetDouble(),n.GetProperty("dutyPercent").GetDouble())).ToArray();
 static int Main(){using var doc=JsonDocument.Parse(Console.OpenStandardInput());var results=new List<object>();var failed=0;var checks=0;
 foreach(var row in doc.RootElement.GetProperty("hostCurveCases").EnumerateArray()){
  var name=row.GetProperty("name").GetString();var input=HostContract.Accepts(Curve(row.GetProperty("input")));var output=HostContract.Accepts(Curve(row.GetProperty("output")));var expected=row.GetProperty("inputAccepted").GetBoolean();checks+=2;if(input!=expected)failed++;if(!output)failed++;
  results.Add(new{name,inputAccepted=input,expectedInputAccepted=expected,effectiveCurveAccepted=output});
 }
 Console.WriteLine(JsonSerializer.Serialize(new{ok=failed==0,checks,failed,results,hardwareCalls=0,scope="exact HostEngine ValidateCurve; synthetic normalized settings only; standalone net10 fixture, no Host/HC/device loaded"}));return failed==0?0:1;}
}
'''.replace('__HOST_CURVE_METHOD__',method)
 (out/'Program.cs').write_text(cs,encoding='utf-8');(out/'HostCurveContract.csproj').write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultCompileItems>false</EnableDefaultCompileItems></PropertyGroup><ItemGroup><Compile Include="Program.cs" /></ItemGroup></Project>',encoding='utf-8');(out/'NuGet.Config').write_text('<configuration><packageSources><clear /></packageSources></configuration>',encoding='utf-8')
 env=os.environ.copy()
 bind_output_environment(out,env)
 env.update({key:str(out/leaf) for key,leaf in {'USERPROFILE':'profile','LOCALAPPDATA':'profile/Local',
  'APPDATA':'profile/Roaming','DOTNET_CLI_HOME':'dotnet-home','NUGET_PACKAGES':'nuget',
  'NUGET_HTTP_CACHE_PATH':'http-cache','NUGET_PLUGINS_CACHE_PATH':'plugins-cache','NUGET_SCRATCH':'nuget-temp'}.items()})
 env.update(DOTNET_CLI_TELEMETRY_OPTOUT='1',DOTNET_NOLOGO='1',DOTNET_GENERATE_ASPNET_CERTIFICATE='false',
  DOTNET_ADD_GLOBAL_TOOLS_TO_PATH='0',DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE='true',
  DOTNET_CLI_USE_MSBUILD_SERVER='0',DOTNET_EnableDiagnostics='0',MSBUILDDISABLENODEREUSE='1')
 r=subprocess.run([str(sdk),'build',str(out/'HostCurveContract.csproj'),'-c','Release','-o',str(out/'bin'),
  '--disable-build-servers','-p:UseSharedCompilation=false','-p:NuGetAudit=false',
  '-p:RestoreConfigFile='+str(out/'NuGet.Config'),'-v:q'],cwd=out,capture_output=True,text=True,
  encoding='utf-8',errors='replace',env=env,timeout=180)
 (out/'build.out').write_text(r.stdout+r.stderr,encoding='utf-8')
 if r.returncode:print(r.stdout+r.stderr);return 2
 r=subprocess.run([str(sdk),str(out/'bin/HostCurveContract.dll')],cwd=out,input=feature_bytes,capture_output=True,env=env,timeout=30)
 (out/'run.out').write_bytes(r.stdout+r.stderr)
 v=json.loads(r.stdout);assert r.returncode in(0,1);assert extract_last(source.read_bytes().decode('utf-8-sig'))==method,'Host validator drift'
 v.update({'sourceSha256AtExtraction':hashlib.sha256(raw).hexdigest(),'methodSha256':hashlib.sha256(method.encode()).hexdigest(),'featureReportSha256':hashlib.sha256(feature_bytes).hexdigest()});(out/'result.json').write_text(json.dumps(v,indent=2),encoding='utf-8');print(json.dumps({k:v[k]for k in ['ok','checks','failed']}));return r.returncode
if __name__=='__main__':sys.exit(main())
