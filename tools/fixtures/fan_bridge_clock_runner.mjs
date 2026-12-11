import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';

const root=path.resolve(import.meta.dirname,'../..');
const workspace=path.resolve('G:/YeManCC-Work');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

function fixtureEvidenceRoot(){
 if(process.env.GITHUB_ACTIONS!=='true'){
  const local=process.env.YMCC_LOCAL_RELEASE_FIXTURE_ROOT;
  if(!local)return workspace;
  const buildRoot=process.env.YEMAN_WORKSPACE_ROOT??'';
  if(!path.isAbsolute(local)||!path.isAbsolute(buildRoot)||
     path.relative(path.join(buildRoot,'ReleaseFixtureTemp'),local)||
     path.relative(path.join(buildRoot,'Mainline/YeManCC-source/YeManCC'),root))
   throw Error('Expected a dedicated local release rehearsal directory');
  const directory=path.resolve(local);
  checkDirectory(directory);
  return directory;
 }
 const runnerTemp=process.env.RUNNER_TEMP??'';
 if(!path.isAbsolute(runnerTemp)||path.resolve(runnerTemp)===path.parse(runnerTemp).root)
  throw Error('Expected a dedicated GitHub Actions temporary directory');
 const directory=path.resolve(runnerTemp);
 checkDirectory(directory);
 return directory;
}

export async function runFanMutationScenario(source, scenario, sourcefile) {
  bindFanFixtureTemp();
  const hostSource=path.join(root,'src/bridge/fanHost.ts');
  let loads = 0;
  const {outputFiles} = await build({absWorkingDir:root,
    stdin:{contents:scenario,sourcefile,resolveDir:path.dirname(hostSource),loader:'ts'},
    bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},
    plugins:[{name:'in-memory-fan-host',setup(b){
      b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanHost\.ts$/},a=>{
        if(a.path!==hostSource)throw Error('Unexpected Fan Host source: '+a.path);
        loads++;
        return {contents:source,loader:'ts',resolveDir:path.dirname(hostSource)};
      });
    }}],
  });
  if(loads!==1)throw Error('Expected exactly one bound Fan Host source');
  const env={...process.env,NODE_DISABLE_COMPILE_CACHE:'1'};
  for(const key of ['NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'])delete env[key];
  const run=spawnSync(process.execPath,['--input-type=module','-'],{cwd:root,env,input:outputFiles[0].contents,
    encoding:'utf8',timeout:30000,windowsHide:true});
  if(run.error||run.signal)throw Error('Scenario did not exit normally',{cause:run.error??run.signal});
  return run;
}

function inside(target,base=workspace){
 const relative=path.relative(base,target);
 return relative&&!path.isAbsolute(relative)&&relative.split(path.sep)[0]!=='..';
}

function checkDirectory(directory){
 const info=fs.lstatSync(directory);
 if(!info.isDirectory()||info.isSymbolicLink()||path.relative(directory,fs.realpathSync.native(directory)))
  throw Error('Expected a non-redirected directory: '+directory);
}

export function checkedFanFixtureOutput(raw){
 const drive=path.parse(raw).root;
 const parts=raw.slice(drive.length).split(/[\\/]/);
 if((drive&&!/^[a-z]:[\\/]$/i.test(drive))||parts.some(p=>!p||/[. ]$|[<>:"|?*%&^!\x00-\x1f]/.test(p)||/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9\u00b9\u00b2\u00b3])(?:[ .]|$)/i.test(p)))
  throw Error('Unsupported evidence path spelling');
 const target=path.resolve(raw);
 const evidenceRoot=fixtureEvidenceRoot();
 if(!inside(target,evidenceRoot)||fs.lstatSync(target,{throwIfNoEntry:false}))
  throw Error('Evidence directory must be new and inside '+evidenceRoot);
 checkDirectory(path.dirname(target));
 return target;
}

export function bindFanFixtureTemp(){
 const temp=process.env.GITHUB_ACTIONS==='true'||process.env.YMCC_LOCAL_RELEASE_FIXTURE_ROOT
  ?fixtureEvidenceRoot():path.join(workspace,'Temp');
 checkDirectory(temp);
 for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])process.env[key]=temp;
}

export async function runFanBridgeClock(entryName,args=process.argv.slice(2),{commonjs=false,rowsKey='cases'}={}){
 const [destination,override,...extra]=args;
 if(extra.length)throw Error('Usage: [fresh output directory [bridge override]]');
 const out=destination===undefined?null:checkedFanFixtureOutput(destination);
 const entry=path.join(root,'tools',entryName);
 const source=path.resolve(override??path.join(root,'src/bridge/fanHost.ts'));
 if(!inside(source)||!fs.lstatSync(source).isFile()||path.relative(source,fs.realpathSync.native(source)))
  throw Error('Bridge source must be a non-redirected file inside G:/YeManCC-Work');
 bindFanFixtureTemp();
 const env={...process.env,NODE_DISABLE_COMPILE_CACHE:'1'};
 for(const key of ['NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'])delete env[key];

 const bridge=fs.readFileSync(source),test=fs.readFileSync(entry);
 let bridgeLoads=0;
 const bundle=await build({stdin:{contents:test.toString('utf8'),sourcefile:entry,resolveDir:path.dirname(entry),loader:'ts'},
  absWorkingDir:root,bundle:true,platform:'node',format:commonjs?'cjs':'esm',alias:{'@':path.join(root,'src')},write:false,
  plugins:[{name:'bound-fan-bridge',setup(b){
   b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanHost\.ts$/},a=>{
    ++bridgeLoads;
    return {contents:bridge.toString('utf8'),loader:'ts',resolveDir:path.dirname(a.path)};
   });
  }}]});
 if(bridgeLoads!==1)throw Error('Expected exactly one bound bridge input');
 const code=bundle.outputFiles[0].contents;
 if(out){
  fs.mkdirSync(checkedFanFixtureOutput(destination));
  fs.writeFileSync(path.join(out,commonjs?'test.cjs':'test.mjs'),code,{flag:'wx'});
 }
 const result=spawnSync(process.execPath,[commonjs?'--input-type=commonjs':'--input-type=module','-'],{
  cwd:root,input:code,encoding:'utf8',env,timeout:30000,killSignal:'SIGKILL',windowsHide:true,
 });
 const stdout=result.stdout??'',stderr=result.stderr??'';
 if(stdout)process.stdout.write(stdout);
 if(stderr)process.stderr.write(stderr);
 const line=stdout.trim().split(/\r?\n/).findLast(l=>l.startsWith('{"ok"'));
 let observed=null;
 try{if(line)observed=JSON.parse(line);}catch{}
 const rows=observed?.[rowsKey];
 const valid=typeof observed?.ok==='boolean'&&Number.isSafeInteger(observed.checks)&&observed.checks>0&&
  Array.isArray(rows)&&rows.length===observed.checks&&
  rows.every(row=>typeof row?.ok==='boolean')&&observed.ok===rows.every(row=>row.ok)&&observed.hardwareCalls===0;
 const child={exitCode:result.status,signal:result.signal,error:result.error?.code??null};
 const report={...(valid?observed:{checks:null,observedReport:observed}),
  ok:!!(valid&&observed.ok&&result.status===0&&!result.error&&!result.signal),
  bridgeSha256:sha(bridge),testSha256:sha(test),bundleSha256:sha(code),hardwareCalls:valid?observed.hardwareCalls:null,
  cpuBenchmark:false,child,artifactsWritten:out?3:0};
 if(out){
  fs.writeFileSync(path.join(out,'output.txt'),stdout+stderr,{flag:'wx'});
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2),{flag:'wx'});
 }
 console.log(JSON.stringify({ok:report.ok,checks:report.checks,artifactsWritten:report.artifactsWritten,child}));
 process.exitCode=report.ok?0:1;
}
