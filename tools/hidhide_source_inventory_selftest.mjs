import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {extract} from './fixtures/msi_owned_return_retired_io/source-binding.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [out,mode,...extra]=process.argv.slice(2);
assert(path.isAbsolute(out??'')&&!/["%\r\n]/.test(out)&&!extra.length&&(!mode||mode==='--baseline'),
    'Expected a fresh absolute output directory and optional --baseline');
const main='native/main.cpp', fixture='tools/fixtures/hidhide_source_inventory.cpp';
const source=fs.readFileSync(path.join(repo,main),'utf8'), spans=[];
const actual=['hidHideInventoryContainsInstance','hidHideBuildSourceInterfaceInventory']
    .map(name=>extract(source,'function',name,main,spans)).join('\n');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const template=fs.readFileSync(path.join(repo,fixture),'utf8');
assert.equal(template.split('/* @inventory@ */').length,2);
const cpp=template.replace('/* @inventory@ */',()=>actual);
fs.mkdirSync(out);
for(const [file,data] of [['Actual.cpp',cpp],['INPUT.json',JSON.stringify({spans,fixtureSha256:hash(template),
    inventorySourceSha256:hash(actual),generatedSha256:hash(cpp),baseline:!!mode,realDeviceCalls:false},null,2)]])
    fs.writeFileSync(path.join(out,file),data,{flag:'wx'});
const vcvars='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(path.join(out,'build.cmd'),calibrationToolchainPreamble(vcvars)+
    `cl /nologo /std:c++20 /utf-8 /W4 /WX /EHsc /Od ${mode?'/DINVENTORY_BASELINE ':''}Actual.cpp /Fe:Inventory.exe\r\nexit /b %errorlevel%\r\n`,{flag:'wx'});
const run=(file,args,name)=>{
    const result=spawnSync(file,args,{cwd:out,windowsHide:true,timeout:60000,encoding:'utf8'});
    fs.writeFileSync(path.join(out,name),(result.stdout??'')+(result.stderr??''),{flag:'wx'});
    if(result.error)throw result.error;
    return result;
};
assert.equal(run('cmd.exe',['/d','/c','build.cmd'],'build.log').status,0,'Inventory fixture build failed');
const tested=run(path.join(out,'Inventory.exe'),[],'RESULT.json');
const result=JSON.parse(tested.stdout);
if(mode){
    assert.equal(tested.status,1);
    assert.deepEqual(result.failures,['changed-instance/guarded','changed-instance/legacy']);
}else{
    assert.equal(tested.status,0);
    assert.deepEqual(result.failures,[]);
}
console.log(tested.stdout.trim());
