// Actual task-only Windows reads through the production native-picker adapter.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {fixturePowerShellJobEnvironment} from './boot_modes_fixture/harness.mjs';
import {freshFanEvidenceDir} from './ymcc_sim/global/fan-api-log-consumer/evidence-dir.mjs';
const root=path.resolve(import.meta.dirname,'..'),req=createRequire(root+'/package.json'),{build,stop}=req('esbuild'),exec=promisify(execFile);
const explicit=process.env.YMCC_PICKER_READ_OUT;
let pending=false, bundling=false;
if(explicit===undefined){
 await withHwinfoFixtureOutput(null,'underlay-reader',run,{retainScratch:()=>pending||bundling});
}else{
 const out=freshFanEvidenceDir(explicit);
 fs.mkdirSync(out);
 await run(out);
}
async function run(out){
const saved=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'].map(k=>[k,process.env[k]]);
try{
 for(const [k] of saved)process.env[k]=out;
 await readFixture(out);
}finally{
 for(const [k,v] of saved){if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
}
async function checkedRead(...args){
 assert(!pending,'Previous reader has not exited');
 pending=true;
 const task=exec(...args);
 try{return await task;}
 finally{pending=!Number.isInteger(task.child?.exitCode)&&!task.child?.signalCode;}
}
async function readFixture(out){
const power={powerScope:[3,1,5],powerPublicationRevision:7,check(){}};
const pwsh=path.resolve(root,'../../../Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
const admission={expectedPowerGeneration:3,expectedPowerSuspendSerial:1,expectedPowerNotificationSequence:5,expectedPowerPublicationRevision:7};

const sample=path.join(out,"图片' $input.png"),state=globalThis.__hudFileReader={picked:sample,calls:[],afterRead:null,afterPick:null};
state.exec=async(program,args,timeoutMs,_cwd,authorization)=>{assert.equal(program,'powershell.exe');assert.equal(timeoutMs,15000);assert.deepEqual(authorization,admission);const decoded=Buffer.from(args.at(-1),'base64').toString('utf16le');assert(decoded.includes(Buffer.from(sample).toString('base64')));state.calls.push(decoded);const result=await checkedRead(pwsh,args,{cwd:out,env:{...fixturePowerShellJobEnvironment(out),PSModuleAnalysisCachePath:'NUL'},windowsHide:true,timeout:15000,maxBuffer:8*1024*1024}).then(r=>({exitCode:0,...r}),e=>({exitCode:e.code||1,stdout:e.stdout||'',stderr:e.stderr||''}));if(state.afterRead)state.afterRead(state.calls.length);return result;};
const checks=[];try{
 let code;bundling=true;
 try{code=await build({absWorkingDir:root,entryPoints:['src/bridge/monitorHudUnderlayPicker.ts'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'read-only-native-fixture',setup(b){b.onResolve({filter:/^\.\/api$/},()=>({path:'api',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export const dialog={async openFile(filters,signal,power){if(!filters[0].extensions.includes('png'))throw Error('missing image filter');if(!signal)throw Error("missing signal");const s=globalThis.__hudFileReader;++s.picks;s.checkDialogPower(power);s.afterPick?.();return s.picked}};export const shell={run:(...args)=>globalThis.__hudFileReader.exec(...args)};`,loader:'js'}))}}]});
 }finally{await stop();bundling=false;}
 const {pickNativeHudUnderlayFile:read}=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].contents).toString('base64'));
 state.picks=0;
 state.checkDialogPower=wire=>assert.deepEqual(wire,{powerScope:power.powerScope,powerPublicationRevision:power.powerPublicationRevision});
 const signal=new AbortController().signal,pick=()=>read(()=>true,signal,power);
 assert.equal(await read(()=>true,signal),null);assert.equal(state.picks,0);checks.push('missing power scope never opens picker');
 let dialogCurrent=true;state.afterPick=()=>{dialogCurrent=false};assert.equal(await read(()=>dialogCurrent,signal,power),null);assert.equal(state.picks,1);assert.equal(state.calls.length,0);state.afterPick=null;checks.push('late dialog response starts no read');
 checks.push('every admitted picker request carries the original Ready publication');
 state.picked=null;assert.equal(await pick(),null);assert.equal(state.calls.length,0);checks.push('cancelled picker performs no file read');state.picked=sample;
 for(const length of [0,57,4*1024*1024+37,12*1024*1024]){const input=Buffer.alloc(length,81);fs.writeFileSync(sample,input);state.calls=[];const file=await pick();assert.equal(file.size,length);assert.deepEqual(Buffer.from(await file.arrayBuffer()),input);assert.equal(state.calls.length,Math.max(1,Math.ceil(length/(4*1024*1024))));checks.push('exact bounded read '+length+' bytes');}
 fs.writeFileSync(sample,Buffer.alloc(12*1024*1024+1));state.calls=[];await assert.rejects(pick(),/12 MB/);assert.equal(state.calls.length,1);checks.push('oversized image rejected before reading bytes');
 fs.writeFileSync(sample,Buffer.alloc(4*1024*1024+37,81));state.calls=[];state.afterRead=count=>{if(count===1)fs.appendFileSync(sample,'changed')};await assert.rejects(pick(),/发生变化/);assert.equal(state.calls.length,2);checks.push('changed image rejected instead of assembling inconsistent chunks');state.afterRead=null;
 const controller=new AbortController();state.calls=[];state.afterRead=()=>controller.abort();assert.equal(await read(()=>true,controller.signal,power),null);assert.equal(state.calls.length,1);checks.push('late first chunk after revocation never starts second read');
 fs.writeFileSync(sample,'image');state.calls=[];state.afterRead=count=>{if(count===1)assert.equal(state.calls.length,1)};const real=state.exec;state.exec=async()=>({exitCode:0,stdout:'123|456|YWJj',stderr:''});await assert.rejects(pick(),/不完整/);state.exec=async()=>({exitCode:0,stdout:'123|456|?bad',stderr:''});await assert.rejects(pick(),/异常/);state.exec=real;checks.push('incomplete and malformed native responses rejected');
 fs.writeFileSync(sample,Buffer.alloc(4*1024*1024+37,81));state.calls=[];let current=true;state.afterRead=()=>{current=false;};
 assert.equal(await read(()=>current,signal,power),null);assert.equal(state.calls.length,1);checks.push('retired power scope stops before next chunk');
 if(explicit)fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({ok:true,checks},null,2),{flag:'wx'});
 console.log('Reader PASS',checks.length);
}catch(error){if(explicit)fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({ok:false,checks,error:String(error)},null,2),{flag:'wx'});throw error;}
finally{
 delete globalThis.__hudFileReader;
 if(explicit&&!pending&&fs.existsSync(sample))fs.unlinkSync(sample);
}
}
