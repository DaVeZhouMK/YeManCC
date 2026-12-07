import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),workspace=path.resolve('G:/YeManCC-Work');
const [destination,sourceOverride,...extra]=process.argv.slice(2);
if(extra.length)throw Error('Usage: [fresh output directory [bridge override]]');
const out=destination?path.resolve(destination):null,override=sourceOverride?path.resolve(sourceOverride):null;
const source=override||path.join(root,'src/bridge/fanHost.ts');
const entry=path.join(root,'tools/fan_duplicate_wake_replay_selftest.ts');
function inside(file){
  const relative=path.relative(workspace,file);
  return relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
}
function checkDestination(){
  if(!inside(out)||fs.lstatSync(out,{throwIfNoEntry:false}))throw Error('Output must be new and inside G:/YeManCC-Work');
  const parent=path.dirname(out);
  if(!fs.lstatSync(parent).isDirectory()||path.relative(parent,fs.realpathSync.native(parent)))throw Error('Output parent must be a non-redirected directory');
}
if(out)checkDestination();
if(override&&(!inside(override)||!fs.lstatSync(override).isFile()||path.relative(override,fs.realpathSync.native(override))))throw Error('Override must be a non-redirected file inside G:/YeManCC-Work');
const bundle=await build({entryPoints:[entry],absWorkingDir:root,bundle:true,platform:'node',format:'esm',alias:{'@':path.join(root,'src')},write:false,plugins:override?[{name:'scratch-only-bridge-source-override',setup(b){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanHost\.ts$/},a=>({contents:fs.readFileSync(source,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)}));}}]:[]});
const timeoutMs=15000;
if(out){
  checkDestination();
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out,'test.mjs'),bundle.outputFiles[0].contents,{flag:'wx'});
}
const started=performance.now();
const result=spawnSync(process.execPath,out?[path.join(out,'test.mjs')]:['--input-type=module','-'],{cwd:root,input:out?undefined:bundle.outputFiles[0].text,encoding:'utf8',timeout:timeoutMs,killSignal:'SIGKILL',windowsHide:true});
const stdout=result.stdout??'',stderr=result.stderr??'';
if(stdout)console.log(stdout);
if(stderr)console.error(stderr);
const child={timeoutMs,wallMs:performance.now()-started,exitCode:result.status,signal:result.signal,error:result.error?.code??null};
const line=stdout.trim().split(/\r?\n/).findLast(l=>l.startsWith('{"ok"'));
let report;
try{report=line?JSON.parse(line):null;}catch{report=null;}
const valid=typeof report?.ok==='boolean'&&Number.isSafeInteger(report.checks)&&report.checks>0&&
  Array.isArray(report.cases)&&report.cases.length===report.checks&&
  report.cases.every(row=>typeof row?.ok==='boolean')&&report.ok===report.cases.every(row=>row.ok);
if(!valid||result.error||result.signal||result.status===null){
  report={ok:false,status:child.error==='ETIMEDOUT'?'TIMEOUT':'INCOMPLETE',checks:null,observedReport:report??null};
}else if(result.status!==0){report.ok=false;}
report.child=child;
report.bridgeSha256=createHash('sha256').update(fs.readFileSync(source)).digest('hex');
report.testSha256=createHash('sha256').update(fs.readFileSync(entry)).digest('hex');
report.cpuBenchmark=false;
report.artifactsWritten=out?3:0;
if(out){
  fs.writeFileSync(path.join(out,'output.txt'),stdout+stderr,{flag:'wx'});
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2),{flag:'wx'});
}
console.log(JSON.stringify({ok:report.ok,checks:report.checks,artifactsWritten:report.artifactsWritten,child}));
process.exitCode=report.ok?0:1;
