import assert from 'node:assert/strict';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {publishFreshFixtureReport} from './fixtures/single_fixture_file.mjs';

const root=path.resolve(import.meta.dirname,'..');
const [requested,...extra]=process.argv.slice(2);
const usage='Usage: node tools/custom_touch_editor_feedback_selftest.mjs [absolute-fresh-directory]';
assert(!extra.length,usage);
if(requested==='--help')console.log(usage);
else if(requested===undefined)await execute();
else{
 assert(path.isAbsolute(requested),usage);
 await withFreshFixtureOutput(requested,dir=>execute(dir),{boundedOutput:true});
}

function execute(output){
 const child=trackChild();
 return withHwinfoFixtureOutput(null,'native-scratch',out=>{
  try{run(out,output,child.run);}
  catch(error){
   if(output&&!child.pending())for(const leaf of ['compile.log','run.log','results.json']){
    const file=path.join(out,leaf);
    if(fs.existsSync(file)&&!fs.existsSync(path.join(output,leaf)))
     publishFreshFixtureReport(output,leaf,fs.readFileSync(file,'utf8'));
   }
   throw error;
  }
 },{logCleanup:()=>{},retainScratch:child.pending});
}

function run(out,output,spawnSync){
const {vc,env}=monitorWorkspaceMsvc(out);
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const native=path.join(root,'native');
const source=path.join(root,'tools/custom_touch_editor_feedback_selftest.cpp');
const exe=path.join(out,'editor.exe');
const before=Object.fromEntries([source,...['custom_touch_config.h','custom_touch_overlay.h','screen_touchpads.h','screen_touchpad_owner.h'].map(f=>path.join(native,f))].map(f=>[f,sha(f)]));
const args=['/nologo','/EHsc','/std:c++20','/utf-8','/O2','/MT','/DNOMINMAX','/DUNICODE','/D_UNICODE',
 '/DYMCC_SCREEN_NATIVE_INPUT_CANDIDATE=1','/I'+native,'/I'+path.join(root,'deps/json'),source,
 '/Fe:'+exe,'/Fo:'+path.join(out,'editor.obj'),'/sourceDependencies',path.join(out,'dependencies.json'),
 '/link','user32.lib','gdi32.lib','ole32.lib','shell32.lib'];
const built=spawnSync(vc,args,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:90000});
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout||'')+(built.stderr||''));
if(built.error)throw built.error;
assert.equal(built.status,0,'Editor fixture compilation failed: '+(built.stdout||'').slice(-1200));
const report=path.join(out,'results.json');
const run=spawnSync(exe,[report],{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:20000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout||'')+(run.stderr||''));
assert(fs.existsSync(report),'Editor fixture did not produce its report');
const result=JSON.parse(fs.readFileSync(report,'utf8'));
assert(Object.entries(before).every(([file,hash])=>sha(file)===hash),'Selected product inputs changed');
assert(Array.isArray(result.cases)&&result.checks===result.cases.length&&result.checks>0);
assert.equal(result.ok,result.cases.every(item=>item.ok===true));
for(const key of ['physicalInputs','realAudio','realSleep','realSettingsWrites'])assert.equal(result[key],false,key);
for(const key of ['private-desktop-closed','active-input-desktop-unchanged'])
 assert(result.cases.some(item=>item.name===key&&item.ok===true),key);
if(output){
 publishFreshFixtureReport(output,'results.json',fs.readFileSync(report,'utf8'));
 publishFreshFixtureReport(output,'receipt.json',JSON.stringify({sources:before,resultSha256:sha(report),exeSha256:sha(exe),
  compilerSha256:sha(vc),dependenciesSha256:sha(path.join(out,'dependencies.json')),
  exitCode:run.status,checks:result.checks,ok:run.status===0&&result.ok===true},null,2));
}
assert.equal(run.status,0,JSON.stringify(result.cases.filter(test=>!test.ok)));
assert.equal(result.ok,true);
console.log(`CUSTOM_TOUCH_EDITOR_FEEDBACK_OK ${result.checks}`);

}
