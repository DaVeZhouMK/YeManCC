/** Supporting backend for settings.boot-modes-file-ui; no new parent or global suite. */
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync,spawn} from 'node:child_process';import {createInterface} from 'node:readline';
import {bootFixtureChildEnvironment,bootFixtureOutputFile,createFixtureCaseScratch,fixtureOutputDirectory,repo,fixture,runtimeBundle,hash} from './harness.mjs';
export const nativeInputs=['native/main.cpp','native/gyro_telemetry_record.h','native/settings_baseline.h','native/input_startup_policy.h','native/controller_persona_settings.h','native/controller_persona.h','native/boot_mode_shortcuts.h','deps/json/json.hpp','tools/boot_modes_fixture/diskSettingsNative.cpp.in'];
const binaries=['file-settings.exe','file-settings.obj'];
function inspectBinary(parent,name){
 const file=bootFixtureOutputFile(parent,name),info=fs.lstatSync(file,{bigint:true});
 assert(info.size>0n,'Empty disk helper artifact: '+name);
 return {name,bytes:Number(info.size),sha256:hash(file),identity:[info.dev,info.ino,info.birthtimeNs].join(':')};
}
export function prepareDiskSettings(out,options={}){
 out=fixtureOutputDirectory(out);
 const root=fixtureOutputDirectory(options.storageRoot??out);
 const temp=fixtureOutputDirectory(options.tempRoot??out);
 fs.mkdirSync(out,{recursive:true});
 if(!options.sourceOnly){
  for(const name of [...binaries,'file-settings.cpp','source-dependencies.json','compile.log','compile-process.json','native-build.json','native-request-count.json','request-timings.jsonl']){
   assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'Disk helper requires fresh output: '+name);
  }
 }
 const mainSource=options.mainSource?path.resolve(options.mainSource):repo+'/native/main.cpp',main=fs.readFileSync(mainSource,'utf8');
 const slice=(a,b)=>{assert.equal(main.split(a).length,2,'production anchor '+a);const start=main.indexOf(a),end=main.indexOf(b,start+a.length);assert(end>start,'production end '+b);return main.slice(start,end);};
 const groups=[slice('bool sgWriteFileAtomicFlags(','static bool sgWriteFileAtomicTransient('),slice('static void ymSettingsReadRawInto(','static void ymSettingsApplyDelta('),slice('static void ymSettingsApplyDelta(','static json ymSettingsReadUnlocked()'),slice('static json ymSettingsReadUnlocked()','class SettingsFileGuard'),slice('static bool ymSettingsFileExceedsLimit(','static bool ymSettingsWriteDocument('),slice('static json ymSettingsReadSnapshot(','static json ymSettingsResetApplication(')];
 // This disk-only consumer isolates CSS; the full Runtime wake is tested by the original appearance case.
 const pendingDeclaration='static thread_local bool g_settingsBootOwnerChanged = false;',hasOwnerNotification=main.includes(pendingDeclaration);
 const notificationPort=hasOwnerNotification?pendingDeclaration+'\nstatic struct {bool notifyRequestChanged() noexcept {return false;}} g_steamCssUse;\n':'';
 if(hasOwnerNotification){assert.equal(groups[3].split(pendingDeclaration).length,2);groups[3]=groups[3].replace(pendingDeclaration,'');}
 const serialFence=groups.some(body=>body.includes('GamepadSerialEvent::'))
  ?slice('struct GamepadSerialEvent {','static thread_local unsigned long long g_gamepadSerialActionPower=0;'):'';
 let guard='struct SettingsFileGuard {};',ioPorts='',touchHeaders='',touchHandler='',touchDispatch='';
 let includeRoot=repo,extraInputs=[];
 assert(!(options.settingsPreparation&&options.touchProfiles),'Choose settings-only or original touch preparation');
 if(options.settingsPreparation){
  ({guard,ioPorts,touchHeaders,touchHandler,touchDispatch,includeRoot,extraInputs}=options.settingsPreparation({out,main,slice,groups}));
 }else if(options.touchProfiles){
  const {prepareTouchProfilesNative}=options.touchProfilePreparation;
  const prepared=prepareTouchProfilesNative({out,main,slice,groups});
  ({guard,ioPorts,touchHeaders,touchHandler,touchDispatch,includeRoot,extraInputs}=prepared);
 }
 if(options.mainSource)extraInputs.push(mainSource);
 const source=fs.readFileSync(fixture+'/diskSettingsNative.cpp.in','utf8')
  .replace('// FILE_SETTINGS_GUARD',notificationPort+(serialFence?'#include "gyro_telemetry_record.h"\n':'')+serialFence+'\n'+guard).replace('// FILE_SETTINGS_IO_PORTS',ioPorts)
  .replace('// FILE_SETTINGS_TOUCH_HEADERS',touchHeaders).replace('// FILE_SETTINGS_TOUCH_HANDLER',touchHandler)
  .replace('// FILE_SETTINGS_TOUCH_DISPATCH',touchDispatch).replace('// FILE_SETTINGS_PRODUCTION_BODIES',groups.join('\n'));
 if(options.sourceOnly===true)return {source,includeRoot,extraInputs,sourceOnly:true};
 const cpp=out+'/file-settings.cpp';fs.writeFileSync(cpp,source,{flag:'wx'});
 const compiled=createFixtureCaseScratch(out),exe=path.join(compiled.root,binaries[0]),obj=path.join(compiled.root,binaries[1]);
 const msvc=process.env.YMCC_BOOT_FIXTURE_MSVC||'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Tools/MSVC/14.44.35207',sdk=process.env.YMCC_BOOT_FIXTURE_SDK||'C:/Program Files (x86)/Windows Kits/10',version='10.0.26100.0';
 const childEnv=bootFixtureChildEnvironment(temp);
 const compiler=msvc+'/bin/Hostx64/x64/cl.exe',env={...childEnv,INCLUDE:[msvc+'/include',...['um','shared','ucrt','winrt','cppwinrt'].map(part=>sdk+'/Include/'+version+'/'+part),includeRoot+'/deps/json',includeRoot+'/native'].join(';'),LIB:[msvc+'/lib/x64',sdk+'/Lib/'+version+'/um/x64',sdk+'/Lib/'+version+'/ucrt/x64'].join(';'),PATH:[msvc+'/bin/Hostx64/x64','C:/Windows/System32',process.env.PATH].join(';')};
 const compileArgs=['/nologo','/EHsc','/std:c++20','/utf-8',...(options.touchProfiles?['/DUNICODE','/D_UNICODE','/DYMCC_SCREEN_NATIVE_INPUT_CANDIDATE=1']:[]),
  '/sourceDependencies',out+'/source-dependencies.json',cpp,'/Fo'+obj,'/Fe'+exe,'/link','/VERBOSE:LIB',...(options.touchProfiles?['user32.lib','gdi32.lib','ole32.lib']:[])];
 const compileBegan=Date.now(),build=spawnSync(compiler,compileArgs,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:45000});
 fs.writeFileSync(out+'/compile.log',(build.stdout||'')+(build.stderr||''),{flag:'wx'});
 fs.writeFileSync(out+'/compile-process.json',JSON.stringify({program:compiler,args:compileArgs,elapsedMs:Date.now()-compileBegan,timeoutMs:45000,exitCode:build.status,signal:build.signal,error:build.error?.message??null},null,2),{flag:'wx'});
 assert(!build.error&&!build.signal,'native file compiler did not finish naturally');assert.equal(build.status,0,build.stdout+build.stderr);
 const built=binaries.map(name=>inspectBinary(compiled.root,name));
 const safe=value=>{const file=path.resolve(value),rel=path.relative(root,file);assert(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel),'outside file evidence '+file);return file;};
 const evidence={compiledThisRun:true,...(options.mainSource?{mainSource,mainSourceSha256:hash(mainSource)}:{}),compilerSha256:hash(compiler),exeSha256:built[0].sha256,binaries:built.map(({name,bytes,sha256})=>({name,bytes,sha256})),sourceSha256:hash(cpp),productionGroups:groups.length,serialActionFence:serialFence?{source:'native/main.cpp',symbol:'GamepadSerialEvent',verbatim:true,recordHeader:'native/gyro_telemetry_record.h',recordHeaderSha256:hash(repo+'/native/gyro_telemetry_record.h'),jsonHeader:'deps/json/json.hpp',jsonHeaderSha256:hash(includeRoot+'/deps/json/json.hpp')}:null,realFileIo:true,extraInputs,systemMutexAndInputHostAdmission:options.touchProfiles||options.settingsPreparation?'original settings guard with owned process mutex; InputHost isolated':'isolated; not hardware acceptance'};
 fs.writeFileSync(out+'/native-build.json',JSON.stringify(evidence,null,2),{flag:'wx'});
 let closing,replies=0;
 const child=spawn(exe,[],{cwd:out,env:childEnv,windowsHide:true,stdio:['pipe','pipe','pipe']}),pending=[];let helperError='',calls=0;
 const helperClosed=new Promise(resolve=>child.once('close',resolve));
 child.stderr.on('data',data=>helperError=(helperError+data.toString()).slice(-16384));
 const lines=createInterface({input:child.stdout});lines.on('line',line=>{const task=pending.shift();if(!task)return;replies++;clearTimeout(task.timer);try{const value=JSON.parse(line);if(value.error)task.reject(Error(value.error));else task.resolve(value);}catch(error){task.reject(error);}});
 child.on('error',error=>{for(const task of pending.splice(0)){clearTimeout(task.timer);task.reject(error);}});child.on('exit',code=>{for(const task of pending.splice(0)){clearTimeout(task.timer);task.reject(Error('native file helper exited '+code+' '+helperError));}});
 const invoke=(file,request)=>{if(closing)return Promise.reject(Error('native file helper is closing'));const target=safe(file),started=performance.now(),queueDepth=pending.length;const operationPromise=new Promise((resolve,reject)=>{if(child.killed||child.exitCode!==null||child.signalCode!==null){reject(Error('native file helper is no longer available'));return;}const task={resolve,reject,timer:null};task.timer=setTimeout(()=>{const index=pending.indexOf(task);if(index>=0)pending.splice(index,1);reject(Error('native file request deadline'));child.kill();},6000);pending.push(task);calls++;child.stdin.write(JSON.stringify({...request,file:target,root})+'\n');});
  const observe=error=>fs.appendFileSync(out+'/request-timings.jsonl',JSON.stringify({operation:request.operation,file:path.relative(root,target).split(path.sep).join('/'),startedMs:started,elapsedMs:performance.now()-started,queueDepth,contentBytes:typeof request.content==='string'?Buffer.byteLength(request.content):0,...(error?{error:String(error.message??error)}:{})})+'\n');
  void operationPromise.then(()=>observe(),error=>observe(error));return operationPromise;
 };
 const finish=async()=>{
  child.stdin.end();
  await helperClosed;
  lines.close();
  const end={helperProcesses:1,helperPid:child.pid,requests:calls,replies,perRequestBudgetMs:6000,
   pending:pending.length,exitCode:child.exitCode,signalCode:child.signalCode,binariesRemoved:false};
  try{
   if(child.exitCode!==0||child.signalCode!==null)throw Error('native file helper did not exit cleanly: '+(child.signalCode??child.exitCode));
   assert(!pending.length&&replies===calls,'Unanswered disk helper requests');
   // Only remove the two compiler outputs pinned before the helper started.
   fixtureOutputDirectory(compiled.root);
   assert.deepEqual(fs.readdirSync(compiled.root).sort(),binaries,'Unexpected disk helper scratch contents');
   for(const pin of built)assert.deepEqual(inspectBinary(compiled.root,pin.name),pin,'Disk helper binary changed: '+pin.name);
   compiled.remove();
   end.binariesRemoved=true;
  }catch(error){
   end.cleanupError=error.message;
   throw error;
  }finally{
   fs.writeFileSync(bootFixtureOutputFile(out,'native-request-count.json'),JSON.stringify(end,null,2),{flag:'wx'});
  }
 };
 const close=()=>closing??=finish();
 return {invoke,safe,root,evidence,close};
}
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

// Concatenating complete gzip members retains the original byte digests.
// The per-case receipts remain authoritative even if the index changes.
const dataName='cases.jsonl.gz',indexName='cases.index.json';
const nativeCase=/^(?:native-first|native-invalid|transaction)-[a-z0-9_-]+$/i;
function caseBytes(parent,receipt){
 const dir=fixtureOutputDirectory(path.dirname(parent));
 if(receipt.directory!==undefined){
  assert(nativeCase.test(receipt.directory)&&receipt.directory===path.basename(parent),'Invalid native case directory');
 }else assert.equal(path.basename(dir),'files');
 const index=bootFixtureOutputFile(dir,indexName);
 assert(fs.statSync(index).size<=256*1024,'Oversized case index');
 const rows=JSON.parse(fs.readFileSync(index,'utf8'));
 assert(Array.isArray(rows)&&rows.length>0&&rows.length<=512,'Invalid case index');
 let position=0,start;
 const names=new Set();
 for(const [name,length,digest] of rows){
  assert(typeof name==='string'&&/^[\w.-]+$/.test(name)&&!names.has(name.toLowerCase()));
  names.add(name.toLowerCase());
  assert(Number.isSafeInteger(length)&&length>0&&length<=16*1024**2&&/^[a-f0-9]{64}$/.test(digest));
  if(name===path.basename(parent)){
   assert.equal(length,receipt.packed);
   assert.equal(digest,receipt.sha256);
   start=position;
  }
  position+=length;
 }
 assert(start!==undefined&&position<=128*1024**2,'Unknown case or oversized disk bundle');
 const fd=fs.openSync(bootFixtureOutputFile(dir,dataName),'r');
 try{
  assert.equal(fs.fstatSync(fd).size,position);
  const bytes=Buffer.alloc(receipt.packed);
  assert.equal(fs.readSync(fd,bytes,0,bytes.length,start),bytes.length);
  return bytes;
 }finally{fs.closeSync(fd);}
}

export function bundleUiEvidence(out,report,pending){
 if(report.pass!==true)return;
 assert(report.assertions.length<=512);
 const rows=report.assertions.filter(row=>row.height&&row.fileEvidence&&!row.fileEvidence.directory);
 return bundleCases(out,report,rows,false,pending);
}

export function bundleNativeEvidence(out,report,pending){
 if(report.pass!==true)return;
 assert(report.assertions.length<=512);
 const rows=[];
 for(const assertion of report.assertions){
  if(!Array.isArray(assertion.evidence))continue;
  for(const {fileEvidence} of assertion.evidence){
   if(fileEvidence?.directory&&nativeCase.test(fileEvidence.directory)){
    rows.push({name:fileEvidence.directory,fileEvidence});
   }
  }
 }
 return bundleCases(out,report,rows,true,pending);
}

export function publishDiskReport(out,name,report,pending,write){
 if(report.pass===true)for(const group of pending)group.verify();
 const text=JSON.stringify(report,null,2);
 write(out,name,text);
 assert.equal(fs.readFileSync(bootFixtureOutputFile(out,name),'utf8'),text,'Disk report readback mismatch');
 if(report.pass!==true)return;
 // Validate all groups before the first destructive step.
 try{
  for(const group of pending)group.verify();
  for(const group of pending)group.retire();
 }catch(error){
  // Mark our own receipt failed, but never replace a concurrent writer's change.
  report.pass=false;
  report.evidenceFailure=String(error.stack||error);
  if(fs.readFileSync(bootFixtureOutputFile(out,name),'utf8')===text)
   write(out,name,JSON.stringify(report,null,2));
  throw error;
 }
}

function bundleCases(out,report,rows,native,pending){
 if(rows.length<2)return;
 assert(rows.length<=512&&report.assertions.every(row=>row.pass===true));
 fixtureOutputDirectory(out);
 const dir=fixtureOutputDirectory(native?out:path.join(out,'files'));
 const data=bootFixtureOutputFile(dir,dataName),index=bootFixtureOutputFile(dir,indexName);
 const entries=[],names=new Set();
 let packed=0;
 for(const {name,fileEvidence:receipt} of rows){
  assert(typeof name==='string'&&(native?nativeCase:/^(720|800)-[\w.-]+$/).test(name)&&!names.has(name.toLowerCase()),'Invalid case name');
  names.add(name.toLowerCase());
  const parent=fixtureOutputDirectory(path.join(dir,name));
  assert.deepEqual(fs.readdirSync(parent),['evidence.jsonl.gz']);
  readDiskEvidence(parent,receipt);
  const file=bootFixtureOutputFile(parent,receipt.archive);
  const original=fs.lstatSync(file,{bigint:true});
  entries.push({parent,file,original,receipt,name});
  packed+=receipt.packed;
 }
 if(packed>128*1024**2)return;
 const listing=JSON.stringify(entries.map(({name,receipt:r})=>[name,r.packed,r.sha256]));
 assert(Buffer.byteLength(listing)<=256*1024);
 assert(!fs.existsSync(index)&&!fs.existsSync(data),'Disk bundle exists');
 const fd=fs.openSync(data,'wx');
 try{
  for(const {file,receipt} of entries){
   const bytes=fs.readFileSync(file);
   assert.equal(bytes.length,receipt.packed);
   assert.equal(createHash('sha256').update(bytes).digest('hex'),receipt.sha256);
   fs.writeFileSync(fd,bytes);
  }
  fs.fsyncSync(fd);
 }finally{fs.closeSync(fd);}
 fs.writeFileSync(index,listing,{flag:'wx',flush:true});
 // Verify every range before retiring any original, including the final member.
 function verify({parent,file,original,receipt}){
  fixtureOutputDirectory(parent);
  assert.deepEqual(fs.readdirSync(parent),[receipt.archive]);
  const current=fs.lstatSync(bootFixtureOutputFile(parent,receipt.archive),{bigint:true});
  for(const k of ['dev','ino','birthtimeNs','mtimeNs','size'])assert.equal(current[k],original[k]);
  const bytes=caseBytes(parent,receipt);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),receipt.sha256);
  assert(bytes.equals(fs.readFileSync(file)));
 }
 const group={
  verify:()=>entries.forEach(verify),
  retire(){
   for(const entry of entries){
    verify(entry);
    fs.unlinkSync(entry.file);
    fs.rmdirSync(entry.parent);
   }
  }
 };
 group.verify();
 if(pending)pending.push(group);else group.retire();
 return {directory:native?'.':'files',archive:dataName,index:indexName,packed,cases:entries.length};
}
// File UI captures snapshots at different steps. Publish each step immediately,
// including on a later assertion failure. Each gzip member holds one JSON line.
export function readDiskEvidence(dir,receipt){
 const parent=fixtureOutputDirectory(dir);
 assert(receipt?.archive==='evidence.jsonl.gz'&&Number.isSafeInteger(receipt.packed)&&receipt.packed>0&&
   receipt.packed<=16*1024*1024&&Number.isSafeInteger(receipt.files)&&receipt.files>0&&receipt.files<=128,
   'Invalid disk evidence receipt');
 const file=bootFixtureOutputFile(parent,receipt.archive);
 let compressed;
 if(fs.existsSync(file)){
  assert.equal(fs.statSync(file).size,receipt.packed);
  compressed=fs.readFileSync(file);
 }else compressed=caseBytes(parent,receipt);
 assert.equal(createHash('sha256').update(compressed).digest('hex'),receipt.sha256,'Disk evidence digest');
 const raw=gunzipSync(compressed,{maxOutputLength:24*1024*1024}).toString('utf8');
 assert(raw.endsWith('\n'),'Incomplete disk evidence');
 const lines=raw.slice(0,-1).split('\n');
 assert.equal(lines.length,receipt.files);
 const records=new Map(),names=new Set();
 let total=0;
 for(const line of lines){
  const {path:relative,base64}=JSON.parse(line);
  assert(typeof relative==='string'&&typeof base64==='string');
  bootFixtureOutputFile(parent,relative.replace(/^persisted\//,''));
  const key=relative.toLowerCase();
  assert(!names.has(key),'Duplicate disk evidence');
  names.add(key);
  const data=Buffer.from(base64,'base64');
  assert(data.toString('base64')===base64,'Invalid disk evidence encoding');
  total+=data.length;
  assert(total<=16*1024*1024,'Disk evidence exceeds per-case budget');
  records.set(relative,data);
 }
 assert.equal(total,receipt.bytes);
 return records;
}

export function createDiskEvidence(dir,compact){
 const parent=fixtureOutputDirectory(dir);
 const name='evidence.jsonl.gz',seen=new Set();
 const digest=createHash('sha256');
 let prior,bytes=0,packed=0;
 const save=(relative,raw)=>{
  const leaf=relative.replace(/^persisted\//,'');
  const target=relative===leaf?parent:path.join(parent,'persisted');
  const file=bootFixtureOutputFile(target,leaf);
  if(!compact){
   fs.mkdirSync(target,{recursive:true});
   fs.writeFileSync(file,raw,{flag:'wx'});
   return;
  }
  assert(!seen.has(relative.toLowerCase()),'Repeated disk artifact: '+relative);
  const payload=Buffer.isBuffer(raw)?raw:Buffer.from(raw);
  assert(bytes+payload.length<=16*1024*1024&&seen.size<128,'Disk evidence exceeds per-case budget');
  const record=Buffer.from(JSON.stringify({path:relative,base64:payload.toString('base64')})+'\n');
  const member=gzipSync(record,{level:1});
  assert(packed+member.length<=16*1024*1024,'Disk archive exceeds per-case budget');
  const archive=bootFixtureOutputFile(parent,name);
  const fd=fs.openSync(archive,prior?'r+':'wx+');
  try{
   const stat=fs.fstatSync(fd,{bigint:true});
   assert(stat.isFile()&&stat.nlink===1n&&stat.size===BigInt(packed)&&
    (!prior||(prior.ino===stat.ino&&prior.dev===stat.dev&&prior.birthtimeNs===stat.birthtimeNs)),
    'Disk archive changed during capture');
   if(prior){
    const prefix=Buffer.alloc(packed);
    assert.equal(fs.readSync(fd,prefix,0,packed,0),packed);
    assert.equal(createHash('sha256').update(prefix).digest('hex'),prior.digest,'Disk archive content changed');
   }
   assert.equal(fs.writeSync(fd,member,0,member.length,packed),member.length);
   const saved=Buffer.alloc(member.length);
   assert.equal(fs.readSync(fd,saved,0,saved.length,packed),saved.length);
   assert(gunzipSync(saved,{maxOutputLength:record.length}).equals(record),'Disk archive readback mismatch');
   prior=fs.fstatSync(fd,{bigint:true});
   prior.digest=digest.update(member).copy().digest('hex');
   packed+=member.length;bytes+=payload.length;seen.add(relative.toLowerCase());
  }finally{fs.closeSync(fd);}
 };
 return {save,receipt:()=>compact?{archive:name,sha256:prior?.digest,files:seen.size,bytes,packed}:undefined};
}

export async function createDiskRuntime(dir,native,options={}){
 fixtureOutputDirectory(dir);
 if(options.storageDirectory)fixtureOutputDirectory(options.storageDirectory);
 if(options.moduleDirectory)fixtureOutputDirectory(options.moduleDirectory);
 fs.mkdirSync(dir,{recursive:true});const config=options.storageDirectory||dir+'/PowerControl';fs.mkdirSync(config,{recursive:true});const file=config+'/yeman-settings.json',trace=[],faults={failWrite:false,failRead:false,dropWriteAck:false,holdWrite:false,releaseWrite:null},store={file,config,trace,faults};
 const raw=p=>fs.readFileSync(native.safe(p),'utf8');
 const api={location:async()=>({directory:config,file,backup:file+'.bak'}),read:async(p,stamp)=>{trace.push({op:'read',path:native.safe(p)});if(faults.failRead)throw Error('isolated settings read failure');return native.invoke(p,{operation:'read',stamp:stamp||''});},exists:async p=>fs.existsSync(native.safe(p)),readTextFile:async(p,max=4194304)=>{const content=raw(p);assert(Buffer.byteLength(content)<=max,'maxBytes');return content;},rename:async(a,b)=>{fs.renameSync(native.safe(a),native.safe(b));return true;},write:async(p,content,transaction={})=>{assert.equal(path.resolve(p),path.resolve(file));trace.push({op:'write',initialize:transaction.initialize===true,expectedInputRevision:transaction.expectedInputRevision});if(faults.holdWrite){faults.holdWrite=false;await new Promise(resolve=>faults.releaseWrite=resolve);faults.releaseWrite=null;}if(faults.failWrite){faults.failWrite=false;return false;}const result=await native.invoke(p,{operation:'write',content,...transaction});if(faults.dropWriteAck){faults.dropWriteAck=false;throw Error('isolated commit acknowledgement lost');}return result;}};
 const bind=()=>globalThis.__bootDiskPort=api;
 const moduleAt=async name=>{bind();const folder=fixtureOutputDirectory(options.moduleDirectory||dir+'/'+name);fs.mkdirSync(folder,{recursive:true});const a=await runtimeBundle(folder,{bootModesSource:options.bootModesSource,settingsSources:options.settingsSources,diskSettingsPort:fixture+'/diskApiPort.ts',reuseCompiled:!!options.moduleDirectory});a.repository.setSettingsDirectory(config);
 // The simulated native owner reads its own current file facts, never the
 // request's supplied context or a stale renderer-era memory mirror.
 const refreshMouseFacts=async()=>{bind();Object.assign(a.ports.settings,await a.repository.loadSettings());};
 a.ports.hooks.mouseRead=refreshMouseFacts;a.ports.hooks.mouseWrite=refreshMouseFacts;a.ports.hooks.mouseBackend=refreshMouseFacts;
 a.ports.hooks.steamStartupOwnerRead=refreshMouseFacts;
 a.ports.hooks.legacyStartupMutation=refreshMouseFacts;
 // FxSound validates the same boot owner after the startup claim is persisted.
 a.ports.hooks.fxSet=refreshMouseFacts;
 a.ports.hooks.touchWrite=refreshMouseFacts;
 return a;};
 const a=await moduleAt('initial');
 const evidence=createDiskEvidence(dir,options.compactEvidence);
 const capture=name=>evidence.save(name,fs.readFileSync(native.safe(file)));
 const flush=()=>{
  evidence.save('file-trace.json',JSON.stringify(trace,null,2));
  const skippedAtomicTemps=[];
  for(const name of fs.readdirSync(config)){
   if(!name.startsWith('yeman-settings.json'))continue;
   // A timed-out request may still own its scratch file. Only copy the published artifacts.
   if(/\.ymcc\.\d+\.\d+\.tmp$/.test(name)){skippedAtomicTemps.push(name);continue;}
   evidence.save('persisted/'+name,fs.readFileSync(bootFixtureOutputFile(config,name)));
  }
  if(skippedAtomicTemps.length)evidence.save('skipped-atomic-temps.json',JSON.stringify(skippedAtomicTemps,null,2));
  return evidence.receipt();
 };
 return {...store,a,bind,moduleAt,capture,read:()=>JSON.parse(raw(file)),writeRaw:value=>fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value,null,2)),startup:(boot,session)=>native.invoke(file,{operation:'startup',boot,session}),flush};
}


/** Original VM repository terminal backed by the same owned native file helper.
 * Caller owns helper lifetime; no app directory or device lookup is allowed. */
export function createNativeSettingsFixtureStorage(native,directory){
 const root=fixtureOutputDirectory(directory);fs.mkdirSync(root,{recursive:true});
 const safe=file=>{const target=path.resolve(file),relative=path.relative(root,target);assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&path.dirname(target)===root,'Native fixture storage escaped owned directory');assert(path.basename(target).startsWith('yeman-settings.json'),'Unexpected native fixture filename');return native.safe(target);};
 return {directory:root,
  snapshot:()=>new Map(fs.readdirSync(root).filter(name=>name.startsWith('yeman-settings.json')).map(name=>{const file=safe(path.join(root,name));return [file,fs.readFileSync(file,'utf8')];})),
  seed:(file,raw)=>{fs.writeFileSync(safe(file),raw);},
  read:args=>native.invoke(safe(args.path),{operation:'read',stamp:args.stamp||''}),
  write:args=>native.invoke(safe(args.path),{operation:'write',content:args.content,baseline:args.baseline,initialize:args.initialize===true,...(args.expectedInputRevision===undefined?{}:{expectedInputRevision:args.expectedInputRevision}),...(args.guardBootMode?{guardBootMode:true}:{}),...(args.readPreimage?{readPreimage:args.readPreimage}:{})})
 };
}
