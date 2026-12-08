import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { compileFunction } from 'node:vm';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
if(process.argv.includes('--in-process')){const {runInProcess}=await import('./fixtures/battery_native_host_roundtrip/in-process.mjs');await runInProcess(process.argv.slice(2));process.exit(process.exitCode||0);}
assert.equal(process.argv.length,2,'The contract fixture emits stdout only');

// Run the actual contract program against a byte snapshot and writable memory overlay.
// Explicitly bind its known imports; any new module dependency must be reviewed.
const url=new URL('./battery-charge-contract.mjs',import.meta.url), program=fileURLToPath(url);
const directory=path.join(root,'native','BatteryHost');
const captured=new Map(), names=fs.readdirSync(directory);
const read=file=>{
 const absolute=path.resolve(file), relative=path.relative(root,absolute);
 assert(relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative),'Unexpected contract input');
 assert.equal(path.relative(absolute,fs.realpathSync.native(absolute)),'','Contract inputs cannot be links');
 if(!captured.has(absolute))captured.set(absolute,fs.readFileSync(absolute));
 return captured.get(absolute);
};
const source=read(program).toString('utf8');
const imports=["import fs from 'node:fs';","import path from 'node:path';","import crypto from 'node:crypto';",
 "import assert from 'node:assert/strict';","import { fileURLToPath } from 'node:url';"];
const importLines=source.match(/^import [^\r\n]+/gm);
assert.deepEqual(importLines,imports);
assert.equal(source.split('import.meta.url').length,2);
const body=source.replace(/^import [^\r\n]+/gm,'').replace('import.meta.url','contractUrl');
const runProgram=compileFunction(`"use strict";${body}`,['fs','path','crypto','assert','fileURLToPath','contractUrl','process','console'],{filename:program});
const generated=['native/BatteryHost/runtime-contract.json','native/battery_host_contract.h'].map(name=>path.join(root,name));
const allowed=new Set(generated);
function run(check,overrides=new Map()){
 const messages=[];
 const memory={
  readdirSync(file){assert.equal(file,directory);return [...names]},
  readFileSync(file,encoding){const absolute=path.resolve(file),data=overrides.get(absolute)??read(absolute);
   return encoding?data.toString(encoding):Buffer.from(data);},
  writeFileSync(file,text){const absolute=path.resolve(file);assert(!check&&allowed.has(absolute),'Unexpected contract write');
   overrides.set(absolute,Buffer.from(text,'utf8'));},
 };
 runProgram(memory,path,crypto,assert,fileURLToPath,url.href,{argv:check?['node',program,'--check']:['node',program]},
  {log:text=>messages.push(text)});
 return messages;
}
let productionDrift=null;
try{run(true)}catch(error){
 if(error.code!=='ERR_ASSERTION'||!error.message.startsWith('Stale battery contract:'))throw error;
 productionDrift=error.message.split('\n',1)[0];
}
const generatedControl=new Map();
run(false,generatedControl);
assert.deepEqual([...generatedControl.keys()],generated);
const success=run(true,generatedControl);
const mutants=[['native/BatteryHost/battery-routes.json',/BATTERY_RULE_RESOURCE_BINDER_MISMATCH/],
 ...['native/BatteryHost/MsiApProvider.cs','native/battery_charge_client.h','native/sleep_power_state.h',
 'native/power_source_state.h','native/secondary_display_client.h','capabilities/HcBatteryCapabilityCatalog.generated.cs']
 .map(name=>[name,/Stale battery contract:/])];
for(const [name,expected] of mutants){
 const file=path.join(root,name), overlay=new Map(generatedControl);
 overlay.set(file,Buffer.concat([read(file),Buffer.from('\n')]));
 assert.throws(()=>run(true,overlay),expected,`Mutation not rejected for the expected reason: ${name}`);
}
assert.deepEqual(run(true,generatedControl),success);
const staleFiles=generated.filter(file=>read(file).toString('utf8').replaceAll('\r\n','\n')!==generatedControl.get(file).toString('utf8'));
assert.equal(staleFiles.length>0,productionDrift!==null);
const checkedIn=JSON.parse(read(generated[0]).toString('utf8')).sourceId;
const calculated=JSON.parse(generatedControl.get(generated[0]).toString('utf8')).sourceId;
assert.deepEqual(fs.readdirSync(directory),names,'BatteryHost inputs changed during the fixture');
for(const [file,bytes] of captured)assert(fs.readFileSync(file).equals(bytes),'Battery contract input changed: '+file);
console.log(JSON.stringify({pass:productionDrift===null,generatedControlPassed:true,mutationsRejected:mutants.length,
 productionDrift,staleFiles,checkedInSourceId:checkedIn,calculatedSourceId:calculated,stableInputs:captured.size,fileWrites:0}));
if(productionDrift)process.exitCode=1;
