import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const [destination,source,...extra]=process.argv.slice(2);
if(extra.length)throw Error('Usage: [fresh output directory [bridge override]]');
const workspace=path.resolve('G:/YeManCC-Work');
function inside(file){
 const relative=path.relative(workspace,file);
 return relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
}
const out=destination?path.resolve(destination):null,override=source?path.resolve(source):null;
function checkDestination(){
 if(!inside(out)||fs.lstatSync(out,{throwIfNoEntry:false}))throw Error('Output must be new and inside G:/YeManCC-Work');
 const parent=path.dirname(out);
 if(!fs.lstatSync(parent).isDirectory()||path.relative(parent,fs.realpathSync.native(parent)))throw Error('Output parent must be a non-redirected directory');
}
if(out)checkDestination();
if(override&&(!inside(override)||!fs.lstatSync(override).isFile()||path.relative(override,fs.realpathSync.native(override)))){
 throw Error('Override must be a non-redirected file inside G:/YeManCC-Work');
}
let overrideLoads=0;
const bundle=await build({absWorkingDir:root,entryPoints:['tools/fan_lease_status_recovery_selftest.ts'],bundle:true,platform:'node',format:'esm',alias:{'@':path.join(root,'src')},write:false,plugins:override?[{name:'scratch-bridge-override',setup(b){b.onLoad({filter:/src[\\/]bridge[\\/]fanHost\.ts$/},a=>{overrideLoads++;return{contents:fs.readFileSync(override,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)};});}}]:[]});
if(override&&overrideLoads!==1)throw Error('bridge override must load exactly once, got '+overrideLoads);
const run=spawnSync(process.execPath,['--input-type=module','-'],{cwd:root,input:bundle.outputFiles[0].text,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:4*1024*1024});
if(run.error)throw run.error;
const line=run.stdout?.trim().split(/\r?\n/).findLast(l=>l.startsWith('{"ok"'));
if(!line)throw Error('lease recovery report missing: '+run.stderr?.slice(-4000));
const r=JSON.parse(line),sha=f=>createHash('sha256').update(fs.readFileSync(path.resolve(root,f))).digest('hex');
r.bridgeSha256=sha(override||'src/bridge/fanHost.ts');r.testSha256=sha('tools/fan_lease_status_recovery_selftest.ts');r.fixtureSha256=sha('tools/fixtures/fan_registered_route_domain_20261017.json');r.overrideLoads=overrideLoads;
if(out){
 checkDestination();
 fs.mkdirSync(out);
 for(const [name,data] of [['test.mjs',bundle.outputFiles[0].contents],['output.txt',run.stdout+run.stderr],['result.json',JSON.stringify(r,null,2)]]){
  fs.writeFileSync(path.join(out,name),data,{flag:'wx'});
 }
}
const failed=r.cases.filter(c=>!c.ok);
console.log(JSON.stringify({ok:r.ok&&run.status===0,models:r.models,checks:r.checks,failedCases:failed.length,failedModels:new Set(failed.map(c=>c.model)).size,overrideLoads,artifactsWritten:out?3:0}));
if(failed.length)console.error(JSON.stringify(failed.slice(0,3)));
process.exitCode=run.status===0&&r.ok?0:1;
