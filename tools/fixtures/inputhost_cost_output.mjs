import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withMotionOutput} from './hc_reviewed_calibration/toolchain.mjs';
import {resolveHwinfoInput} from './hwinfo_fixture_output.mjs';

// One private, offline SDK root for producer and continuity fixtures.
export function withCostOutput(repo, requested, action) {
  const workspace=path.resolve(repo,'../../..');
  const sdk=path.join(workspace,'Environment/Toolchains/dotnet-sdk/10.0.400');
  const dotnet=resolveHwinfoInput(path.join(sdk,'dotnet.exe'));
  return withMotionOutput(workspace,requested,async(out,retained)=>{
    const cache=path.join(out,'.sdk');
    fs.mkdirSync(cache);
    const env={
      ...Object.fromEntries(Object.entries(process.env).filter(([key])=>! /^(DOTNET_|NUGET_|MSBUILD|TEMP$|TMP$|TMPDIR$)/i.test(key))),
      TEMP:cache,TMP:cache,TMPDIR:cache,DOTNET_ROOT:sdk,DOTNET_ROOT_X64:sdk,DOTNET_MULTILEVEL_LOOKUP:'0',
      DOTNET_CLI_HOME:cache,DOTNET_NOLOGO:'1',DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1',
      DOTNET_GENERATE_ASPNET_CERTIFICATE:'false',DOTNET_CLI_TELEMETRY_OPTOUT:'1',
      DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true',MSBUILDDISABLENODEREUSE:'1',
      NUGET_PACKAGES:path.join(cache,'packages'),NUGET_HTTP_CACHE_PATH:path.join(cache,'http'),
      NUGET_PLUGINS_CACHE_PATH:path.join(cache,'plugins'),NUGET_SCRATCH:path.join(cache,'nuget'),
    };
    function run(args,log){
      const command=[...args];
      if(args[0]==='build'||args[0]==='restore'){
        command.push('--disable-build-servers');
        if(!args.includes('--no-restore')&&!args.includes('--source'))
          command.push('--configfile',path.join(out,'NuGet.Config'));
      }
      const r=spawnSync(dotnet,command,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:4*1024*1024});
      const text=(r.stdout??'')+(r.stderr??'');
      if(retained)fs.writeFileSync(path.join(out,log),text,{flag:'wx'});
      if(r.error||r.status!==0)throw Error(log+': '+(r.error??r.status)+' '+text.slice(-1400));
    }
    return action(out,retained,run,{dotnet,env});
  });
}
