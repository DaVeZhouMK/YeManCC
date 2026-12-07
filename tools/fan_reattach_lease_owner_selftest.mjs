import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=path.resolve(import.meta.dirname,'..'), workspace=path.resolve('G:/YeManCC-Work');
const [destination,override,...extra]=process.argv.slice(2);
if(extra.length)throw Error('Usage: [fresh output directory [bridge override]]');
const out=destination?path.resolve(destination):null;
const entry=path.join(root,'tools/fan_reattach_lease_owner_selftest.ts');
const source=override?path.resolve(override):path.join(root,'src/bridge/fanHost.ts');
const inside=file=>{
 const relative=path.relative(workspace,file);
 return relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
};
const redirected=file=>path.relative(file,fs.realpathSync.native(file))!=='';
function checkDestination(){
 if(!inside(out)||fs.lstatSync(out,{throwIfNoEntry:false}))throw Error('Output must be new and inside G:/YeManCC-Work');
 const parent=path.dirname(out);
 if(!fs.lstatSync(parent).isDirectory()||redirected(parent))throw Error('Output parent must be a non-redirected directory');
}
if(out)checkDestination();
if(override&&(!inside(source)||!fs.lstatSync(source).isFile()||redirected(source)))throw Error('Override must be a non-redirected file inside G:/YeManCC-Work');

let overrideLoads=0;
const bundle=await build({absWorkingDir:root,entryPoints:[entry],bundle:true,platform:'node',format:'cjs',write:false,
 alias:{'@':path.join(root,'src')},plugins:override?[{name:'scratch-only-bridge-source-override',setup(b){
  b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanHost\.ts$/},a=>{
   overrideLoads++;
   return {contents:fs.readFileSync(source,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)};
  });
 }}]:[]});
if(override&&overrideLoads!==1)throw Error('bridge override load '+overrideLoads);
const result=spawnSync(process.execPath,['--input-type=commonjs','-'],{cwd:root,input:bundle.outputFiles[0].text,
 encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024*1024});
if(result.error)throw result.error;
if(out&&result.stdout)process.stdout.write(result.stdout);
if(result.stderr)process.stderr.write(result.stderr);
const line=result.stdout.trim().split(/\r?\n/).findLast(l=>l.startsWith('{"ok"'));
if(!line)throw Error('No test report');
const report=JSON.parse(line);
if(out){
 checkDestination();
 fs.mkdirSync(out);
 const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 Object.assign(report,{bridgeSha256:sha(source),testSha256:sha(entry),overrideLoads,hardwareCalls:0,cpuBenchmark:false});
 for(const [name,data] of [['test.cjs',bundle.outputFiles[0].contents],['output.txt',result.stdout+result.stderr],['result.json',JSON.stringify(report,null,2)]]){
  fs.writeFileSync(path.join(out,name),data,{flag:'wx'});
 }
}
const ok=result.status===0&&report.ok===true;
if(!out){
 const failed=report.cases.filter(row=>!row.ok);
 console.log(JSON.stringify({ok,checks:report.checks,failedCases:failed.length,artifactsWritten:0}));
 if(failed.length)console.error(JSON.stringify(failed.slice(0,3)));
}
process.exitCode=ok?0:1;
