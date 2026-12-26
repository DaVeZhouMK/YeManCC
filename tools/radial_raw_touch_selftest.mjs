import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {withTrackedMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {fixtureScratchParent} from './boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';

const workspace=path.resolve('G:/YeManCC-Work'),root=path.resolve(import.meta.dirname,'..');
const out=process.argv[2]===undefined?null:path.resolve(process.argv[2]);
if(process.argv.length>3)throw Error('Usage: node radial_raw_touch_selftest.mjs [fresh evidence directory]');
function plain(target,directory){
 const rel=path.relative(workspace,target);
 if(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))throw Error('Path must stay inside G:/YeManCC-Work');
 for(let current=target;;current=path.dirname(current)){
  const stat=fs.lstatSync(current);
  if(!(directory?stat.isDirectory():stat.isFile())||stat.isSymbolicLink()||path.relative(current,fs.realpathSync.native(current)))
   throw Error('Redirected path or unexpected file type');
  if(!path.relative(workspace,current))break;
  directory=true;
 }
}
function reportReady(){
 if(!out)return;
 if(process.env.YMCC_SIM_MANAGED_RUN&&!out.toLowerCase().startsWith(fixtureScratchParent().toLowerCase()+path.sep))throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
 plain(path.dirname(out),true);
 if(fs.lstatSync(out,{throwIfNoEntry:false}))throw Error('Output directory must be new');
}
plain(root,true);reportReady();
const sourceFiles=['native/radial_raw_touch.h','tools/radial_raw_touch_selftest.cpp','tools/radial_raw_touch_selftest.mjs',
 'tools/boot_modes_fixture/harness.mjs','tools/fixtures/monitor_workspace_msvc.mjs',
 'tools/fixtures/hc_reviewed_calibration/toolchain.mjs','tools/fixtures/hwinfo_fixture_output.mjs'];
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sources=sourceFiles.map(file=>{const source=path.join(root,file);plain(source,false);return {file,sha256:sha(source)};});
const result={pass:false,sources,physicalAcceptance:false,normalYmccStarted:false,systemRawInputRegistered:false,hardwareAccessed:false};
let receipt,usage,slot;
await withTrackedMotionOutput(workspace,undefined,(work,_keep,spawnSync)=>{
slot=work;
function execFileSync(program,args,options){
 const child=spawnSync(program,args,options);
 if(child.status!==0)throw Object.assign(Error('Raw touch child exit '+child.status+': '+(child.stderr||child.stdout||'').slice(-2048)),
   {status:child.status,stdout:child.stdout});
 return child.stdout;
}
try{
 const {vc:cl,env}=monitorWorkspaceMsvc(work);
 const opts={cwd:work,env,encoding:'utf8',windowsHide:true,maxBuffer:2e6};
 const exe=path.join(work,'raw-touch-selftest.exe');
 execFileSync(cl,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O1','/DUNICODE','/D_UNICODE',
  path.join(root,'tools/radial_raw_touch_selftest.cpp'),`/Fo${path.join(work,'test.obj')}`,`/Fe${exe}`,'/link','user32.lib','hid.lib'],{...opts,timeout:45000});
 try{receipt=JSON.parse(execFileSync(exe,[],{...opts,timeout:20000}));}
 catch(error){if(error.status===2&&error.stdout)receipt=JSON.parse(error.stdout);throw error;}
 if(receipt?.pass!==true||!Array.isArray(receipt.cases)||!receipt.cases.length||receipt.cases.some(row=>row?.pass!==true))throw Error(receipt?.error||'Raw touch receipt failed');
 for(const row of sources)if(sha(path.join(root,row.file))!==row.sha256)throw Error('Source changed during test');
 result.cases=receipt.cases.length;result.executableSha256=sha(exe);result.pass=true;
}catch(error){result.error=error.message;process.exitCode=2;}
finally{
 plain(work,true);let count=0,bytes=0;
 for(const name of fs.readdirSync(work)){
  if(!/^(?:test\.obj|raw-touch-selftest\.(?:exe|pdb|ilk))$/i.test(name))throw Error('Unexpected scratch file: '+name);
  const file=path.join(work,name);plain(file,false);bytes+=fs.statSync(file).size;++count;
 }
 usage={files:count,bytes};
}
});
// Only a confirmed child exit and successful owner-checked cleanup reach here.
result.reclaimed={...usage,residual:fs.existsSync(slot)};
if(out){
 reportReady();fs.mkdirSync(out);plain(out,true);
 if(receipt)fs.writeFileSync(path.join(out,'raw-touch.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
 fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify(result,null,2),{flag:'wx'});
}
console.log(JSON.stringify({pass:result.pass,cases:result.cases,error:result.error,reclaimed:result.reclaimed,out}));
