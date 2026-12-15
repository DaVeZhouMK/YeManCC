/** Whitelisted machine-capability scalars -> current bridge/IPC presentation.
 * The diagnostic record omits real response binding/fence. Any admitted
 * presentation uses explicit inert fixture labels and remains INCOMPLETE.
 * No archived value selects code, a path, a command or a setting operation. */
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
import {freshFanEvidenceDir} from '../fan-api-log-consumer/evidence-dir.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {gunzipSync} from 'node:zlib';
const here=path.dirname(fileURLToPath(import.meta.url)),defaultRepo=path.resolve(here,'../../../..'),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const maxEvents=20000;
function freshGpuWorkDir(raw,repoRoot){
 const dir=freshFanEvidenceDir(raw),relative=path.relative(repoRoot,dir);
 if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('WORK_MUST_BE_OUTSIDE_REPOSITORY');
 return dir;
}
const providers=new Set(['intel-gmm','rog-apu','rog-vram']),verification=new Set(['none','pending_restart','verified','default_read','unconfirmed','driver_changed','not_effective']),optionId=v=>typeof v==='string'&&/^(?:auto|mib:[1-9][0-9]{0,6})$/.test(v),uint=v=>Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff;
function sanitize(event,index){
 if(!event||event.domain!=='performance'||event.event!=='machine-capability'||event.capability!=='gpu.dedicatedMemory')throw Error('UNSUPPORTED_GPU_SIGNAL');
 if(typeof event.id==='string'&&event.id.length>80)throw Error('INVALID_GPU_SIGNAL_ID');
 const result={id:typeof event.id==='string'&&/^(?:member-\d{4}:\d+|fixture-\d+)$/.test(event.id)?event.id:`fixture-${index}`,domain:'performance',event:'machine-capability',capability:'gpu.dedicatedMemory'};
 for(const key of ['ok','available','capacityRead'])if(Object.hasOwn(event,key)){if(typeof event[key]!=='boolean')throw Error('INVALID_GPU_SIGNAL_FIELD');result[key]=event[key];}
 for(const[key,allowed]of [['provider',providers],['verification',verification],['status',new Set(['available','unconfirmed'])]])if(Object.hasOwn(event,key)){if(typeof event[key]!=='string'||!allowed.has(event[key]))throw Error('INVALID_GPU_SIGNAL_FIELD');result[key]=event[key];}
 if(Object.hasOwn(event,'dedicatedBytes')){if(!Number.isSafeInteger(event.dedicatedBytes)||event.dedicatedBytes<0)throw Error('INVALID_GPU_SIGNAL_FIELD');result.dedicatedBytes=event.dedicatedBytes;}
 for(const key of ['selected','pendingOption'])if(Object.hasOwn(event,key)){if(!optionId(event[key]))throw Error('INVALID_GPU_SIGNAL_FIELD');result[key]=event[key];}
 if(Object.hasOwn(event,'options')){if(!Array.isArray(event.options)||event.options.length<2||event.options.length>64)throw Error('INVALID_GPU_SIGNAL_OPTIONS');const ids=new Set();result.options=event.options.map(o=>{if(!o||!optionId(o.id)||ids.has(o.id)||!uint(o.raw)||typeof o.removeOverride!=='boolean'||!Object.hasOwn(o,'capacityMiB')||(o.capacityMiB!==null&&(!uint(o.capacityMiB)||o.capacityMiB===0)))throw Error('INVALID_GPU_SIGNAL_OPTIONS');ids.add(o.id);return{id:o.id,raw:o.raw,capacityMiB:o.capacityMiB,removeOverride:o.removeOverride};});}
 return result;
}
export async function replayGpuMemorySignals({repoRoot=defaultRepo,events=[],sourceArchive=null,workDir}={}){
 const result={schemaVersion:1,kind:'gpu-memory-log-signal-consumption',status:'BLOCKED',sourceArchive:sourceArchive&&/^[a-f0-9]{64}$/i.test(sourceArchive.sha256??'')?{sha256:sourceArchive.sha256,stable:sourceArchive.stable===true}:null,evidence:[],sourceHashes:[],sourceChanges:[],diagnostics:[],remainingGaps:['Capability logs do not contain original response binding/fence. Presentation uses explicit inert fields; no hardware binding, save operation, native dispatch or physical effect is accepted.'],claims:{hardwareValidated:false,operatingSystemSleepPerformed:false,installedApplicationMutated:false,fullProductAcceptance:false,exactEventTimelineReplayed:false},summary:{}};
 let dir,scratch,ownedCreated=false;try{
  if(!Array.isArray(events)||!events.length||events.length>maxEvents)throw Error('BOUNDED_GPU_EVENTS_REQUIRED');const filtered=events.map(sanitize);
  const root=fs.realpathSync(repoRoot);
  if(workDir!==undefined){dir=freshGpuWorkDir(workDir,root);fs.mkdirSync(dir);ownedCreated=true;}
  if(!dir)scratch=createFixtureCaseScratch();
  const temp=dir??scratch.root;
  if(!fs.lstatSync(temp).isDirectory()||path.relative(temp,fs.realpathSync.native(temp)))throw Error('PLAIN_GPU_TEMP_REQUIRED');
  const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),actual=new Map();
  const entry=path.join(root,'tools/ymcc_sim/global/gpu-memory-signals/log-fixture.ts'),bundle=dir&&path.join(dir,'consumer.mjs');
  const plugin={name:'exact-source-read-hashes',setup(build){build.onLoad({filter:/\.(?:[cm]?js|tsx?|json)$/},args=>{const bytes=fs.readFileSync(args.path),rel=path.relative(root,args.path).split(path.sep).join('/'),digest=crypto.createHash('sha256').update(bytes).digest('hex');if(actual.has(rel)&&actual.get(rel)!==digest)throw Error('SOURCE_CHANGED_DURING_COMPILE');actual.set(rel,digest);return{contents:bytes,loader:path.extname(args.path)==='.ts'?'ts':path.extname(args.path)==='.json'?'json':'js'};});}};
  const compiled=await esbuild.build({absWorkingDir:root,entryPoints:[entry],outfile:bundle,write:false,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',metafile:true,plugins:[plugin]});
  for(const required of ['src/bridge/gpuDedicatedMemory.ts','src/bridge/ipc.ts'])if(!actual.has(required))throw Error('REAL_PRODUCT_MODULE_NOT_COMPILED');
  const input=JSON.stringify({events:filtered}),code=compiled.outputFiles[0].text;
  const inputFile=dir&&path.join(dir,'filtered-events.json'),outputFile=dir&&path.join(dir,'consumer-result.json');
  if(dir){fs.writeFileSync(bundle,code,{flag:'wx'});fs.writeFileSync(inputFile,input,{flag:'wx'});fs.writeFileSync(path.join(dir,'metafile.json'),JSON.stringify(compiled.metafile,null,2),{flag:'wx'});}
  result.sourceHashes=[...actual].map(([path,sha256])=>({path,sha256}));result.sourceHashes.push({path:'tools/ymcc_sim/global/gpu-memory-signals/log-consumer.mjs',sha256:sha(path.join(root,'tools/ymcc_sim/global/gpu-memory-signals/log-consumer.mjs'))});
  const args=dir?[bundle,inputFile,outputFile]:['--input-type=module','-'];
  // The response echoes the reviewed input once, plus bounded per-read metadata.
  const maxOutputLength=Buffer.byteLength(input)+2048*filtered.length+8192;
  const maxBuffer=dir?1024*1024:Math.min(maxOutputLength+65536,32*1024*1024);
  const run=spawnSync(process.execPath,args,{cwd:temp,input:dir?undefined:`globalThis.__ymccGpuFixtureInput=${JSON.stringify(input)};\n${code}`,windowsHide:true,timeout:15000,maxBuffer,env:{...Object.fromEntries(['SystemRoot','WINDIR','PATH','PATHEXT','USERPROFILE'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),TEMP:temp,TMP:temp,TMPDIR:temp,NODE_DISABLE_COMPILE_CACHE:'1'}});
  if(dir){fs.writeFileSync(path.join(dir,'consumer.stdout.log'),run.stdout??'',{flag:'wx'});fs.writeFileSync(path.join(dir,'consumer.stderr.log'),run.stderr??'',{flag:'wx'});}
  result.process={exitCode:run.status,timedOut:run.error?.code==='ETIMEDOUT',error:run.error?.code??null};
  if(run.status!==0||run.error)throw Error('GPU_LOG_CONSUMER_FAILED');
  let worker;
  try{
   if(dir&&fs.statSync(outputFile).size>maxOutputLength)throw Error('GPU_LOG_RECEIPT_TOO_LARGE');
   const bytes=dir?fs.readFileSync(outputFile):gunzipSync(run.stdout,{maxOutputLength});
   worker=JSON.parse(bytes.toString('utf8'));
   if(worker.status!=='PASS'||worker.rows.length!==filtered.length||worker.requests.length!==filtered.length||
      worker.rows.some((row,i)=>row.eventId!==filtered[i].id||row.status!=='PASS'||row.feedback.bindingVerified!==false)||
      worker.requests.some(r=>r.cmd!=='gpu.dedicatedMemory.get'))throw Error('GPU_LOG_RECEIPT_MISMATCH');
  }catch{throw Error('GPU_LOG_RECEIPT_INVALID');}
  result.evidence=worker.rows.map(row=>({eventId:row.eventId,input:row.input,consumer:row.consumer,state:row.state,feedback:row.feedback}));result.executedProductModules=worker.executedProductModules;result.ioAttempts=worker.attempts;result.sourceChanges=result.sourceHashes.filter(row=>sha(path.join(root,row.path))!==row.sha256);if(result.sourceChanges.length)throw Error('SOURCE_CHANGED_DURING_RUN');
  result.status='INCOMPLETE';result.diagnostics.push({code:'ARCHIVE_BINDING_NOT_PRESENT',stage:'binding',status:'INCOMPLETE'});result.summary={events:filtered.length,actualMemoryReads:worker.requests.length,parsedPresentation:worker.rows.filter(r=>r.state.parsed).length,rejectedPresentation:worker.rows.filter(r=>!r.state.parsed).length,physicalReceipts:0};
 }catch(error){result.status=['GPU_LOG_CONSUMER_FAILED','GPU_LOG_RECEIPT_INVALID','SOURCE_CHANGED_DURING_RUN'].includes(error.message)?'FAIL':'BLOCKED';result.diagnostics.push({code:/^[A-Z_]{1,80}$/.test(error.message)?error.message:'GPU_LOG_SOURCE_OR_EXECUTION_UNAVAILABLE',stage:'execution',status:result.status});}
 finally{scratch?.remove();}
 if(ownedCreated&&dir&&fs.existsSync(dir))fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});return result;
}
export async function runGpuLogRegressions({repoRoot=defaultRepo,workDir}={}){
 const root=workDir===undefined?null:freshGpuWorkDir(workDir,fs.realpathSync(repoRoot));
 if(root)fs.mkdirSync(root);
 const base={id:'fixture-0',domain:'performance',event:'machine-capability',capability:'gpu.dedicatedMemory',ok:true,available:true,provider:'rog-apu',verification:'verified',capacityRead:true,dedicatedBytes:4*1024**3,selected:'mib:4096',options:[{id:'auto',raw:0,capacityMiB:null,removeOverride:false},{id:'mib:4096',raw:260,capacityMiB:4096,removeOverride:false}]};
 const events=[base,{...base,id:'fixture-1',verification:'pending_restart'},{...base,id:'fixture-2',verification:'none',dedicatedBytes:2*1024**3},{id:'fixture-3',domain:'performance',event:'machine-capability',capability:'gpu.dedicatedMemory',ok:false,available:false},{...base,id:'fixture-4',provider:'intel-gmm'}];
 const replay=await replayGpuMemorySignals({repoRoot,events,workDir:root?path.join(root,'formal-consumer'):undefined});const cases=[];const check=(id,ok)=>cases.push({id,status:ok?'PASS':'FAIL'});
 check('actual source/IPC reads all five observations',replay.summary.actualMemoryReads===5);check('explicit inert binding cannot become full acceptance',replay.status==='INCOMPLETE'&&replay.evidence.every(r=>r.feedback.bindingVerified===false));
 check('verified label from actual presentation',replay.evidence[0]?.state.status==='已生效');check('pending restart label',replay.evidence[1]?.state.status==='请重启');check('capacity mismatch remains unconfirmed',replay.evidence[2]?.state.status==='未确认');check('unavailable cannot be parsed as a supported route',replay.evidence[3]?.state.parsed===false);check('Intel unsupported product route remains rejected',replay.evidence[4]?.state.parsed===false);check('no hardware/control/storage/network attempt',replay.ioAttempts&&Object.values(replay.ioAttempts).every(n=>n===0));
 for(const[name,event]of [['array-provider',{...base,provider:['rog-apu']}],['string-capacity',{...base,dedicatedBytes:'4'}],['duplicate-options',{...base,options:[base.options[0],base.options[0]]}],['unreviewed-capability',{...base,capability:'arbitrary-command'}]]){const r=await replayGpuMemorySignals({repoRoot,events:[event],workDir:root?path.join(root,name):undefined});check(name+' rejected before consumer execution',r.status==='BLOCKED'&&!r.process);}
 const result={schemaVersion:1,status:cases.every(c=>c.status==='PASS')?'PASS':'FAIL',cases,sourceHashes:replay.sourceHashes,sourceChanges:replay.sourceChanges,inputConsumerStateFeedback:replay.evidence,claims:replay.claims,archiveReplayStatus:replay.status};if(root)fs.writeFileSync(path.join(root,'regression-result.json'),JSON.stringify(result,null,2),{flag:'wx'});return result;
}
