import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),knownContextRed=args.length===5&&args[4]==='--expect-context-red';
const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,deadline=inherited===undefined?Infinity:Number(inherited);
assert(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(deadline)),'COLD_RETURN_INVALID_DEADLINE');
const stageTimeout=(cap,stage)=>{const remaining=deadline-Date.now();assert(remaining>0,'COLD_RETURN_DEADLINE_EXHAUSTED:'+stage);return Math.min(cap,remaining);};
stageTimeout(1,'admission');
const workspace=path.resolve('G:/YeManCC-Work'),win4PresentCase='win4/ps-edge-present-after-writer-exit';
const inside=(file,root)=>{const rel=path.relative(root,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
function plainWorkspacePath(file){
 const target=path.resolve(file);
 assert(inside(target,workspace),'COLD_RETURN_OUTSIDE_WORKSPACE');
 for(let cursor=target;;cursor=path.dirname(cursor)){
  const stat=fs.lstatSync(cursor,{throwIfNoEntry:false});
  if(stat)assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(cursor,fs.realpathSync.native(cursor))==='',
   'COLD_RETURN_REDIRECTED_OR_NOT_DIRECTORY');
  if(path.relative(workspace,cursor)==='')break;
 }
 return target;
}
function freshOutput(file){
 const target=plainWorkspacePath(file);
 assert(target!==workspace&&!fs.lstatSync(target,{throwIfNoEntry:false}),'COLD_RETURN_OUTPUT_MUST_BE_NEW');
 return target;
}
// Use the same native case and assertions, with no unbounded evidence
// directory on routine replay. Explicit --out retains its existing contract.
const singleCases=['guard/visibility-unknown','win5/ps-edge-session-end-stale',
 'win5/ps-edge-cold-off-physical-return','settlement/all-personas-late-writer',win4PresentCase];
const workspaceClaim=args[0]==='--workspace-managed-claim';
if(workspaceClaim){
 assert(args.length===1,'COLD_RETURN_FIXED_MANAGED_ARGUMENTS');
 const root=plainWorkspacePath(path.join(workspace,'Environment/Toolchains/dotnet-sdk/10.0.400'));
 args.push('--session-claimed-offer',root);
}
const workspaceReplay=workspaceClaim||args[0]==='--workspace-msvc';
if(workspaceReplay){
 assert(workspaceClaim||(args.length===3&&args[1]==='--case'&&singleCases.includes(args[2])),'COLD_RETURN_WORKSPACE_OFFLINE_ONLY');
 const {workspaceMsvcRoot}=await import('./fixtures/monitor_workspace_msvc.mjs');
 args.splice(0,1,'--toolchain',workspaceMsvcRoot());
}
if(args.length===4&&args[0]==='--toolchain'&&path.isAbsolute(args[1])&&
   ((args[2]==='--case'&&singleCases.includes(args[3]))||
    (args[2]==='--session-claimed-offer'&&path.isAbsolute(args[3])))){
 plainWorkspacePath(args[1]);
 const {withHwinfoFixtureOutput,checkContents}=await import('./fixtures/hwinfo_fixture_output.mjs');
 const {returnLaunchGate,returnStorageCheckpoint,withReturnSampler}=await import('./fixtures/virtual_return_replay.mjs');
 let gate;
 await withHwinfoFixtureOutput(null,'cold-return',async(directory,_env,measure)=>{
  const slot=path.resolve(directory);
  const storage=returnStorageCheckpoint(slot,checkContents);
  const during=await withReturnSampler(slot,async checkSampler=>{
  gate=returnLaunchGate(deadline,spawnSync,()=>{storage.check();checkSampler();});
  args.unshift('--out',path.join(slot,'r'));
  await executeCold(slot,gate.run,true,gate.confirm);
  assert(!gate.retainScratch(),'COLD_RETURN_CHILD_UNCONFIRMED');
  storage.check();
  });
  console.log(JSON.stringify({transientFootprint:measure(args[1]),storageSamples:storage.summary(),during}));
 },{retainScratch:()=>gate?.retainScratch()??false,logCleanup:line=>{
  console.log(line);
  if(line.startsWith('YMCC_FIXTURE_CLEANUP_OK: '))console.log(JSON.stringify({scratchCleaned:true}));
 }});
}else if(args.length===6&&args[0]==='--out'&&args[2]==='--toolchain'&&args[4]==='--case'&&args[5]==='win5/ps-live-quarantine-offer'){
 const entry=path.join(repo,'tools/fixtures/virtual_target_return_cold_execution/live-offer.mjs');
 const result=spawnSync(process.execPath,[entry,freshOutput(args[1]),plainWorkspacePath(args[3])],{stdio:'inherit',windowsHide:true});
 if(result.error)throw result.error;
 process.exit(result.status??1);
}else{
 const {runReturnReplay}=await import('./fixtures/virtual_return_replay.mjs');
 await runReturnReplay(repo,args,true,(run,confirm)=>executeCold(undefined,run,false,confirm));
}

async function executeCold(ownedRoot,spawnSync,singleSlot,confirmPeers){
const sharedLateWriterCase='settlement/all-personas-late-writer';
const cases=singleCases;
const claimedOffer=args.length===6&&args[4]==='--session-claimed-offer'&&path.isAbsolute(args[5]);
const sessionRemoteOffer=claimedOffer||(args.length===5&&args[4]==='--session-remote-offer');
const selected=sessionRemoteOffer?cases[1]:args.length===6&&args[4]==='--case'&&cases.includes(args[5])?args[5]:null;
const selectedPsControl=args.length===5&&args[4]==='--selected-ps-fallback-control';
const witnessRetryControl=args.length===5&&args[4]==='--ps-witness-no-retry-control';
const controlSelection=selectedPsControl||witnessRetryControl||(args.length===5&&args[4]==='--cold-off-controls');
const readback=selected===cases[0],physicalFallback=selected===cases[2],sharedLateWriter=selected===sharedLateWriterCase;
const sessionEnd=!knownContextRed&&!readback&&!physicalFallback&&!sharedLateWriter&&!controlSelection&&selected!==win4PresentCase;
assert((args.length===4||knownContextRed||selected||controlSelection)&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),'Use --out ABS_FRESH_PRIVATE --toolchain ABS_CAPTURED [--expect-context-red | --cold-off-controls | --selected-ps-fallback-control | --ps-witness-no-retry-control | --session-remote-offer | --session-claimed-offer ABS_DOTNET_ROOT | --case '+cases.join(' | ')+']');
const out=freshOutput(args[1]),toolchain=plainWorkspacePath(args[3]);assert(!inside(out,repo)&&!inside(out,toolchain),'Fresh private output outside production/toolchain required');
const claimedDotnetRoot=claimedOffer?plainWorkspacePath(args[5]):null;
if(claimedDotnetRoot){
 assert(!inside(out,claimedDotnetRoot),'Fresh private output outside managed SDK required');
 const host=path.join(claimedDotnetRoot,'dotnet.exe');
 assert(fs.lstatSync(host,{throwIfNoEntry:false})?.isFile()&&path.relative(host,fs.realpathSync.native(host))==='',
  'COLD_RETURN_MANAGED_SDK_HOST_MISSING_OR_REDIRECTED');
}
const {returnFileHash:hash,saveReturnLog,returnSourceCopier,returnSourceHash,readReturnJson:json,saveReturnJson:save}=await import('./fixtures/virtual_return_replay.mjs');
const read=f=>fs.readFileSync(f,'utf8'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
let env,tools,byTool,verifySdk,sdkHash=hash;
if(workspaceReplay){
 assert(singleSlot&&ownedRoot&&selected&&singleCases.includes(selected),'COLD_RETURN_WORKSPACE_OFFLINE_ONLY');
 const {monitorWorkspaceMsvc,workspaceSdkInventory}=await import('./fixtures/monitor_workspace_msvc.mjs');
 const sdk=monitorWorkspaceMsvc(ownedRoot);
 env=sdk.env;
 const bin=path.dirname(sdk.vc);
 const inventory=workspaceSdkInventory(toolchain,[bin,...env.INCLUDE.split(';'),...env.LIB.split(';')],stageTimeout);
 byTool=inventory.files;
 verifySdk=inventory.verify;
 sdkHash=inventory.hash;
 tools=['cl.exe','link.exe','dumpbin.exe'].map(name=>{
  const item=byTool.get(path.join(bin,name).toLowerCase());
  assert(item,'Missing workspace compiler tool '+name);return item;
 });
 console.log(JSON.stringify({workspaceSdkInputs:byTool.size,bytesHashed:inventory.bytes}));
}else{
const capture=json(path.join(toolchain,'build-environment.json'));
const tm=json(path.join(toolchain,'toolchain-manifest.json'));
env={...capture.environment};
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|TEMP|TMP|TMPDIR)$/i.test(key))delete env[key];
env.INCLUDE=tm.roots.filter(root=>root.category==='INCLUDE').map(root=>root.frozen).join(';');
env.LIB=tm.roots.filter(root=>root.category==='LIB').map(root=>root.frozen).join(';');
env.LIBPATH=env.LIB;
tools=['cl.exe','link.exe','dumpbin.exe'].map(name=>{
 const file=capture.tools[name].paths[0];
 const tool=tm.tools.find(entry=>path.resolve(entry.original).toLowerCase()===path.resolve(file).toLowerCase());
 assert(tool&&hash(file)===tool.sha256,'Captured tool identity '+file);
 return {path:file,sha256:tool.sha256};
});

byTool=new Map(tm.files.map(file=>[path.resolve(file.frozen).toLowerCase(),file]));
}
const [{path:cl},{path:link},{path:dump}]=tools;
stageTimeout(1,'before-output');
const {bavail,bsize}=fs.statfsSync(repo,{bigint:true});
assert(bavail*bsize>=20n*1024n**3n+512n*1024n**2n,'RECORD_STORAGE_RESERVE');
fs.mkdirSync(path.dirname(out),{recursive:true});
freshOutput(out);
fs.mkdirSync(out);
env.TEMP=env.TMP=env.TMPDIR=path.join(out,'temp');
fs.mkdirSync(env.TEMP);
const relative=['native/virtual_target_return_cold_execution.h','native/virtual_target_return_record.h','native/virtual_target_return_store.h','native/virtual_target_return_session.h','deps/json/json.hpp','tools/fixtures/virtual_target_return_cold_execution/fixture.cpp','tools/virtual_target_return_cold_execution_selftest.mjs','tools/fixtures/virtual_target_return_cold_execution/README.md'];
relative.push('tools/fixtures/virtual_return_replay.mjs','tools/fixtures/native_slot_sampler.mjs');
relative.push('native/win5_ps_return_pnp_timeline.h','native/win5_ps_return_driver_watch.h','native/win5_ps_return_reclaim_pnp.h',
    'native/win5_ps_return_owner_observation.h','native/win5_ps_return_reclaim_claim.h','native/win5_ps_legacy_install_history.h',
    'native/win5_ps_legacy_setupapi_reader.h','native/elite_target_return_witness.h','native/elite_target_return_reclaim.h');
const readbackSource='native/virtual_target_return_cold_runtime.h';
const extractorSource='tools/fixtures/legion_motion_consumer/extract_main.mjs';
const receiptSource='native/virtual_target_return_runtime.h';
const win4Replay=selected===win4PresentCase;
const receiptChain=physicalFallback||(!selected&&!knownContextRed&&!controlSelection);
const win4Projection='tools/fixtures/virtual_target_return_cold_execution/win4-replay-projection.mjs';
if(receiptChain)relative.push(receiptSource,extractorSource,'native/ps_endpoint_ownership.h',
 'tools/lib/hc_controller_motion_fixture.mjs','tools/fixtures/virtual_target_return_cold_execution/ps-create-context.inc');
if(readback)relative.push(readbackSource,extractorSource,'tools/lib/hc_controller_motion_fixture.mjs');
if(win4Replay)relative.push(readbackSource,receiptSource,extractorSource,'tools/lib/hc_controller_motion_fixture.mjs',
 'native/virtual_target_return_pnp_absence.h','tools/fixtures/virtual_target_return_cold_execution/win4-legacy-replay.inc',win4Projection);
if(sessionEnd){
 relative.push('native/main.cpp','native/input_host_shared_power.h','native/sleep_power_state.h',
    'native/sleep_power_observation.h','native/sleep_power_revocation.h');
 if(!relative.includes(extractorSource))relative.push(extractorSource,'tools/lib/hc_controller_motion_fixture.mjs');
}
if(sessionRemoteOffer)relative.push('native/input_host_remote_power.h','native/sleep_power_remote_transport.h',
 'native/sleep_power_remote_provider.h','native/sleep_power_remote_contract.h',
 'tools/fixtures/virtual_target_return_cold_execution/session-remote-peer.inc');
const claimBuilder='tools/fixtures/virtual_target_return_cold_execution/build-session-claim-peer.mjs';
const claimedPeer=claimedOffer?await import(pathToFileURL(path.join(repo,claimBuilder))):null;
if(claimedPeer)relative.push(claimBuilder,...claimedPeer.claimedPeerSources,
 'tools/fixtures/virtual_target_return_cold_execution/session-claimed-case.inc');
const copySource=returnSourceCopier(out);
const sources=relative.map(relative=>{const file=path.join(repo,relative),snapshot=path.join(out,'inputs',relative);fs.mkdirSync(path.dirname(snapshot),{recursive:true});const sha256=copySource(file,snapshot);assert.equal(returnSourceHash(file),sha256);return {relative,path:file,snapshot,sha256};});save(path.join(out,'SOURCES.json'),{sources});
const variants=[{name:'Release',flags:['/O2']},{name:'Checked',flags:['/Od','/RTC1']},
 {name:'negative-proof-guard',flags:['/O2'],before:'if(!env.nativeDead(origin.parent))',after:'if(!env.nativeDead(origin.parent)&&false)',requiredCase:'guard/native-alive'},
 {name:'negative-foreign-sweep',flags:['/O2'],before:'// still have taken effect; only the later readback settles.\n                    (void)env.unhide(path.instanceId);',after:'// still have taken effect; only the later readback settles.\n                    (void)env.unhide(path.instanceId); (void)env.unhide("HID\\\\VID_7777&PID_7777\\\\FOREIGN-B");',requiredCase:'owned/exact-A-foreign-B'},
 {name:'negative-early-consume',flags:['/O2'],before:'if(containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);\n                }\n                reason=guard(group.origin);',after:'if(false&&containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);\n                }\n                reason=guard(group.origin);',requiredCase:'settlement/still-hidden-retains-duty'},
 {name:'negative-cold-off-clears-ps',flags:['/O2'],before:'return defer(Reason::PhysicalReturnedTargetStillPresent);',after:'(void)env.consumeOrigin(ps.origin); return defer(Reason::PhysicalReturnedTargetStillPresent);',requiredCase:cases[2]}];
const noSelectedPs={name:'negative-off-only-selected-ps',flags:['/O2'],before:'return exactWin5 && persona=="dualsense-edge";',after:'return exactWin5 && persona=="dualsense-edge" && false;',requiredCase:cases[2]};
const witnessRetryAssertion='retry after the real sharing conflict persists exactly the captured source without changing the ledger';
const noWitnessRetry={name:'negative-ps-witness-no-retry',flags:['/O2'],file:'virtual_target_return_session.h',before:'if(!detail::samePin(*match->acceptedPsPin,pin))return PsWitnessSave::Rejected;',after:'return PsWitnessSave::Rejected;',requiredCase:cases[2]};
const oldWin4Gate={name:'Win5Only',flags:['/O2'],
 before:'return supportedModel && (persona=="disabled" || persona=="dualsense-edge" ||\n        (exactWin5 && (persona=="steamdeck" || persona=="elite")));',
 after:'(void)supportedModel;\n    return exactWin5 && (persona=="disabled" || persona=="dualsense-edge" ||\n        persona=="steamdeck" || persona=="elite");',requiredCase:win4PresentCase};
const results=[];
let managedClaim=null;
const staged=source=>sources.find(row=>row.relative===source).snapshot;
const win4=win4Replay?await import(pathToFileURL(staged(win4Projection))):null;
try{
 if(claimedPeer){
  const builder=sources.find(row=>row.relative===claimBuilder);
  const staged=await import(pathToFileURL(builder.snapshot));
  managedClaim=staged.buildClaimedPeer(out,claimedDotnetRoot,sources,stageTimeout,spawnSync);
  if(workspaceClaim)env=staged.claimedPeerBuildEnv(env.TEMP,claimedDotnetRoot,env);
  env.YMCC_FIXTURE_CLAIM_DOTNET=managedClaim.dotnet;env.YMCC_FIXTURE_CLAIM_DLL=managedClaim.dll;
  env.DOTNET_ROOT=claimedDotnetRoot;env.DOTNET_MULTILEVEL_LOOKUP='0';
 }
 for(const variant of win4Replay?[variants[0],oldWin4Gate]:selected?variants.slice(0,1):selectedPsControl?[noSelectedPs]:witnessRetryControl?[noWitnessRetry]:controlSelection?variants.slice(3):variants){
 const dir=path.join(out,variant.name);fs.mkdirSync(dir);fs.mkdirSync(path.join(dir,'files'));const generated=[];
  for(const input of sources.filter(x=>/\.(h|hpp|cpp|inc)$/.test(x.relative)&&![readbackSource,receiptSource,'native/main.cpp'].includes(x.relative))){const file=path.join(dir,path.basename(input.relative));const sha256=copySource(input.snapshot,file,input.sha256);generated.push({path:file,sha256,original:input.relative});}
 if(readback){const {extract}=await import(pathToFileURL(sources.find(row=>row.relative===extractorSource).snapshot));const source=sources.find(row=>row.relative===readbackSource),body=extract(read(source.snapshot),'inputHostTargetReturnColdHidden').code;const file=path.join(dir,'cold-readback.inc');fs.writeFileSync(file,body+'\n',{flag:'wx'});generated.push({path:file,sha256:hash(file),original:source.relative,symbol:'inputHostTargetReturnColdHidden',extractedSha256:sha(body)});}
 if(win4){
  const {extract}=await import(pathToFileURL(staged(extractorSource)));
  const emit=(name,source,pieces)=>{
   const file=path.join(dir,name);fs.writeFileSync(file,pieces.map(row=>row.compiled??row.code).join('\n')+'\n',{flag:'wx'});
   generated.push({path:file,sha256:hash(file),original:source==='model'?receiptSource:readbackSource,
    symbol:name,parts:pieces.map(({symbol,code})=>({symbol,sha256:sha(code)}))});
  };
  const projection=win4.projectWin4Replay(extract,read(staged(receiptSource)),read(staged(readbackSource)),emit);
  save(path.join(dir,'REPLAY-PORTS.json'),projection);
 }
  if(receiptChain){
   const {extract}=await import(pathToFileURL(sources.find(row=>row.relative===extractorSource).snapshot));
   const text=read(sources.find(row=>row.relative===receiptSource).snapshot);
   const map=(names,kind)=>names.map(name=>extract(text,name,kind));
   const emit=(name,pieces,compiled=pieces.map(row=>row.code).join('\n'))=>{
    const file=path.join(dir,name);fs.writeFileSync(file,compiled+'\n',{flag:'wx'});
    generated.push({path:file,sha256:hash(file),original:receiptSource,symbol:name,parts:pieces.map(({symbol,sha256})=>({symbol,sha256}))});
   };
   emit('ps-create-state.inc',map(['Target','Physical','State'],'struct'));
   emit('ps-cold-model.inc',map(['psColdReclaimModelSupported']));
   emit('ps-create-reservation.inc',map(['sameFlow','open','contains','flushProven','newKey']));
   const entries=map(['inputHostTargetReturnBeforeCreateLocked','inputHostTargetReturnAcceptPsLocked']);
   const leaf='duty::psPnpTimeline::ProductionReader port;',bound='auto port=fixturePsCreateReader();';
   assert.equal(entries[1].code.split(leaf).length,2,'One PnP observation port');
   const compiled=entries[1].code.replace(leaf,bound);
   assert.equal(compiled.replace(bound,leaf),entries[1].code);
   emit('ps-create-entry.inc',entries,entries[0].code+'\n'+compiled);
  }
 if(sessionEnd){
   const source=sources.find(row=>row.relative==='native/main.cpp'),text=read(source.snapshot);
   const matches=[...text.matchAll(/^    case WM_QUERYENDSESSION:\r?\n[\s\S]*?^    case WM_ENDSESSION:\r?\n[\s\S]*?(?=^    case WM_NCDESTROY:)/gm)];
  assert.equal(matches.length,1,'Exactly one primary window session-end dispatch slice');
  const body=matches[0][0],file=path.join(dir,'session-end.inc');fs.writeFileSync(file,body,{flag:'wx'});
  generated.push({path:file,sha256:hash(file),original:source.relative,symbol:'WM_QUERYENDSESSION/WM_ENDSESSION',extractedSha256:sha(body)});
   const {extract}=await import(pathToFileURL(sources.find(row=>row.relative===extractorSource).snapshot));
   const cleanup=extract(text,'sgCleanupBeforeExit').code,cleanupFile=path.join(dir,'nonfinal-cleanup.inc');
   fs.writeFileSync(cleanupFile,cleanup+'\n',{flag:'wx'});
   generated.push({path:cleanupFile,sha256:hash(cleanupFile),original:source.relative,symbol:'sgCleanupBeforeExit',extractedSha256:sha(cleanup)});
   if(claimedOffer){
    const request=extract(text,'inputHostRequestPreparedLocked').code;
    const matches=[...request.matchAll(/^    if\(publicPowerRequired\)\{\r?\n        auto\* transport=sharedNativeRemotePowerTransport\(\);[\s\S]*?(?=^    const bool deferredVisibilityCommand=)/gm)];
    assert.equal(matches.length,1,'Exactly one authenticated offer block before the request envelope');
    const block=matches[0][0],file=path.join(dir,'prewire-remote-offer.inc');
    fs.writeFileSync(file,block,{flag:'wx'});
    generated.push({path:file,sha256:hash(file),original:source.relative,symbol:'inputHostRequestPreparedLocked/authenticated-offer',extractedSha256:sha(block)});
   }
 }
 if(variant.before){const file=path.join(dir,variant.file??'virtual_target_return_cold_execution.h'),text=read(file);assert.equal(text.split(variant.before).length,2,'One precise semantic mutation anchor');const mutated=text.replace(variant.before,variant.after);assert.equal(mutated.split(variant.after).length,2);assert.equal(mutated.replace(variant.after,variant.before),text);fs.writeFileSync(file,mutated);generated.find(x=>x.path===file).sha256=hash(file);}
 save(path.join(dir,'GENERATED.json'),{files:generated,mutation:variant.before?variant:null});
  const exe=path.join(dir,'ColdExecutionFixture.exe'),command=['/nologo','/std:c++20','/EHsc','/W4','/utf-8','/MT',...variant.flags,...(readback?['/DYMCC_FIXTURE_CLI_READBACK']:[]),...(sessionEnd?['/DYMCC_FIXTURE_SESSION_END']:[]),...(sessionRemoteOffer?['/DYMCC_FIXTURE_SESSION_REMOTE_OFFER']:[]),...(claimedOffer?['/DYMCC_FIXTURE_SESSION_CLAIMED_OFFER']:[]),...(receiptChain?['/DYMCC_FIXTURE_PS_CREATE_RECEIPT']:[]),...(win4Replay?['/DYMCC_FIXTURE_WIN4_LEGACY_REPLAY']:[]),'/sourceDependencies','dependencies.json','fixture.cpp','/Fe:ColdExecutionFixture.exe','/Fo:fixture.obj','/link','/VERBOSE:LIB',...(sessionRemoteOffer?['Advapi32.lib','Bcrypt.lib']:[])];
 const buildStarted=performance.now();
 const buildTimeout=stageTimeout(60000,'compile');const built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:buildTimeout,maxBuffer:16*1024*1024});const buildMs=performance.now()-buildStarted;saveReturnLog(path.join(dir,'build.log'),(built.stdout??'')+(built.stderr??''));save(path.join(dir,'COMMAND.json'),{executable:cl,arguments:command,exit:built.status,error:built.error?.message,elapsedMs:buildMs,timeoutMs:buildTimeout});assert.equal(built.status,0,'Actual compilation failed: '+path.join(dir,'build.log'));
 const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f])),deps=json(path.join(dir,'dependencies.json'));
 const actualInputs=[deps.Data.Source,...deps.Data.Includes].map(file=>{const k=path.resolve(file).toLowerCase(),bound=byGenerated.get(k)??byTool.get(k);assert(bound&&(byTool.has(k)?sdkHash(file):hash(file))===bound.sha256,'Unbound compiler input '+file);return {path:file,sha256:bound.sha256,scope:byGenerated.has(k)?'actual frozen source':workspaceReplay?'workspace SDK prebound':'captured toolchain'};});
 for(const piece of generated.filter(row=>row.symbol))assert(actualInputs.some(row=>path.resolve(row.path).toLowerCase()===path.resolve(piece.path).toLowerCase()&&row.sha256===piece.sha256),'compiler must observe actual source projection '+piece.symbol);
 const libraries=[...new Set([...((built.stdout??'')+'\n'+(built.stderr??'')).matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()))].map(file=>{const bound=byTool.get(path.resolve(file).toLowerCase());assert(bound&&sdkHash(file)===bound.sha256,'Unbound actual linker library '+file);return {path:file,sha256:bound.sha256};});assert(libraries.length);
  const imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:stageTimeout(10000,'imports')});saveReturnLog(path.join(dir,'imports.log'),(imports.stdout??'')+(imports.stderr??''));assert.equal(imports.status,0);
  const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))].sort();
  assert.deepEqual(dlls,sessionRemoteOffer?['advapi32.dll','bcrypt.dll','kernel32.dll']:['kernel32.dll']);
  const processImports=sessionRemoteOffer?['CreateProcessW','GetProcessTimes','OpenProcess']:[];
  const observed=[...new Set([...imports.stdout.matchAll(/\b(CreateProcess[AW]|OpenProcess|GetProcessTimes|DeviceIoControl|SetupDi\w*|CM_\w*|ShellExecute\w*|SHGetKnownFolderPath|RegOpen\w*)\b/g)].map(m=>m[1]))].sort();
  assert.deepEqual(observed,processImports);
  if(sessionRemoteOffer)for(const leaf of ['input_host_remote_power.h','sleep_power_remote_provider.h','sleep_power_remote_transport.h','session-remote-peer.inc'])
   assert(actualInputs.some(row=>path.basename(row.path)===leaf&&row.scope==='actual frozen source'),'required compiled input '+leaf);
  save(path.join(dir,'COMPILE-CLOSURE.json'),{inputs:actualInputs,libraries,tools,binarySha256:hash(exe),staticImportedDlls:dlls,forbiddenImportedFunctions:[],allowedProcessImports:processImports,unbound:[],scope:sessionRemoteOffer?'Real private Session, same-image fixture peer and authenticated offer provider. No device/driver/installed app operation. Static imports only.':'Real Session private file IO only; no device/process/driver/installed app operation. Static imports only, not dynamic module trace.'});
 if(singleSlot){
  const {pinColdReturnBuild}=await import('./fixtures/baseline_build_storage.mjs');
  const linked=pinColdReturnBuild(dir);
  assert.equal(linked.executableSha256,json(path.join(dir,'COMPILE-CLOSURE.json')).binarySha256);
  const [obj]=linked.releaseObject();
  linked.retire(true);
  console.log(JSON.stringify({variant:variant.name,releasedObjectBytes:obj.bytes}));
 }
 const executedCase=selected??(variant.requiredCase===cases[2]||controlSelection?variant.requiredCase:null);
 if(claimedOffer)managedClaim.verify();
 const terminal=path.join(dir,'RESULT.json'),runStarted=performance.now(),runTimeout=stageTimeout(45000,'scenario'),ran=spawnSync(exe,[path.join(dir,'files'),terminal,...(executedCase?[executedCase]:[])],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:runTimeout,maxBuffer:8*1024*1024},claimedOffer?'managed':false);const runMs=performance.now()-runStarted;saveReturnLog(path.join(dir,'run.log'),(ran.stdout??'')+(ran.stderr??''));save(path.join(dir,'RUN-TIMING.json'),{elapsedMs:runMs,timeoutMs:runTimeout,exit:ran.status,error:ran.error?.message});assert(ran.status===0||ran.status===1,'Crash/timeout is not semantic proof');const report=json(terminal);if(claimedOffer)confirmPeers(report);assert(!report.failures.some(f=>f.assertion.startsWith('fixture-exception:')),'Exceptions never count as proof or semantic detection');
  if(executedCase){assert.deepEqual(report.cases.map(row=>row.name),[executedCase]);assert.equal(report.caseCount,1);}
  if(sessionRemoteOffer)assert.equal(report.cases[0]?.remoteOffer?.actualProvider,true,'missing real provider observation');
  if(claimedOffer){
   assert.deepEqual(report.cases[0]?.claimedManagedOffers.map(({terminalPeer,...facts})=>facts),[{epoch:1,claim:true,returned:true,realPeerExit:true},
    {epoch:2,claim:true,retainedUnknownDebt:true,realPeerExit:true,deadPreWireRecovery:true},
    {epoch:3,claim:true,returned:true,realPeerExit:true,livePreWireRefusal:true,samePeerRetry:true}]);
   if(singleSlot)console.log(JSON.stringify({confirmedPeerEpochs:report.cases[0].claimedManagedOffers.map(row=>row.epoch)}));
   managedClaim.verify();
   console.log(JSON.stringify({verifiedManagedInputs:managedClaim.inputCount}));
   assert(actualInputs.some(row=>path.basename(row.path)==='session-claimed-case.inc'&&row.scope==='actual frozen source'));
  }
  if(receiptChain&&!variant.before){
   const receipts=report.cases.find(row=>row.name===cases[2])?.productionCreateReceiptToColdOff;
   assert.equal(receipts?.length,9,'Keep raw create/OFF scenario observations in the original receipt');
  }
 if(variant.before){assert.equal(ran.status,1);assert(report.failures.some(f=>f.case===variant.requiredCase),'Original required semantic scenario catches mutant');if(selectedPsControl)assert(report.failures.some(f=>f.assertion==='selected PS cold failure returns physical input without a player OFF request'));}
 else if(knownContextRed){assert.equal(ran.status,1,'Known original context window must be reproduced');assert(report.failures.length&&report.failures.every(f=>f.case.startsWith('context/expire-after-')&&(f.assertion==='no driver or persistent write after context expiry'||f.assertion==='expiry after any IO forbids later unhide or Session consumption')),'Unexpected production source failure: '+JSON.stringify(report.failures));}
 else {assert.equal(ran.status,0,'Actual source business failures '+JSON.stringify(report.failures));assert(report.pass);}
 if(witnessRetryControl)assert.deepEqual(report.failures,[{assertion:witnessRetryAssertion,case:variant.requiredCase}]);
 if(win4)win4.verifyWin4Replay(report,variant===oldWin4Gate,win4PresentCase);
 const row={variant:variant.name,expectedSemanticFailure:!!variant.before,expectedKnownSourceContextFailure:!variant.before&&knownContextRed,positivePass:!variant.before?report.pass:undefined,caseCount:report.caseCount,assertions:report.assertions,failures:report.failures.length,failedCases:[...new Set(report.failures.map(f=>f.case))],compilerInputs:actualInputs.length,linkLibraries:libraries.length,binarySha256:hash(exe),result:terminal,resultSha256:hash(terminal)};results.push(row);console.log(JSON.stringify(row));
 }
 if(workspaceReplay)verifySdk();
 const sourceDrift=sources.filter(x=>hash(x.path)!==x.sha256);save(path.join(out,'SOURCE-CURRENT.json'),{sourceDrift,freezeOnlyKnownRed:knownContextRed});if(!knownContextRed)assert.equal(sourceDrift.length,0,'Tested source changed; preserve evidence and repeat on final source');
 save(path.join(out,'RESULT.json'),{task:130,status:win4Replay?'ACTUAL_SELECTED_WIN4_PS_LEGACY_REPLAY_AND_OLD_GATE_CAUGHT':selectedPsControl?'ACTUAL_SELECTED_PS_FALLBACK_MUTANT_CAUGHT':witnessRetryControl?'ACTUAL_PS_WITNESS_NO_RETRY_MUTANT_CAUGHT':controlSelection?'ACTUAL_SELECTED_COLD_OFF_MUTANTS_CAUGHT':readback?'ACTUAL_SELECTED_COLD_READBACK_CASE_PASSED':physicalFallback?'ACTUAL_SELECTED_WIN5_PS_COLD_OFF_CASE_PASSED':sharedLateWriter?'ACTUAL_SELECTED_ALL_PERSONAS_LATE_WRITER_PASSED':claimedOffer?'ACTUAL_SELECTED_WIN5_PS_MANAGED_CLAIM_RETURN_CASE_PASSED':selected?'ACTUAL_SELECTED_WIN5_PS_SESSION_RETURN_CASE_PASSED':knownContextRed?'KNOWN_SOURCE_CONTEXT_RED_AND_MUTANTS_CAPTURED':'ACTUAL_COLD_EXECUTION_REGRESSION_PASSED',selection:selectedPsControl?'selected-ps-fallback-control':witnessRetryControl?'ps-witness-no-retry-control':controlSelection?'cold-off-controls':selected,evidenceComplete:true,positivePass:controlSelection?null:!knownContextRed,knownSourceContextFailure:knownContextRed,results,sources,sourceDrift,toolchain:workspaceReplay?{path:toolchain,mode:'workspace-prebound',tools,files:byTool.size}:{path:toolchain,manifestSha256:hash(path.join(toolchain,'toolchain-manifest.json')),tools},actualColdConsumer:true,actualSessionAndStore:true,realPrivateFileIo:true,recordCliWriterProtocol128:true,mainOrColdEnvironmentIncluded:false,actualWin4ColdDispatchWorkerWithReplayPorts:win4Replay,actualMainSessionEndSlice:sessionEnd,actualRemoteOffers:sessionRemoteOffer,privateFixturePeer:sessionRemoteOffer,managedClaimBuild:managedClaim?.manifest??null,productEdits:0,ordinaryCliOrHostRuns:0,deviceCalls:0,installedAppDataAccessed:false});
}catch(error){
 save(path.join(out,'FAILED.json'),{task:130,pass:false,error:error.stack,results,sources,productEdits:0});
 if(ownedRoot){
  const logs=['Release/build.log','Win5Only/build.log'];
  if(claimedOffer)logs.push('managed-peer/version.log','managed-peer/build.log');
  for(const log of logs){
   const file=path.join(out,log);
   if(fs.existsSync(file))console.error(`${log} (tail):\n${read(file).slice(-3500)}`);
  }
 }
 throw error;
}
if(ownedRoot)console.log(JSON.stringify({transient:true,resultSha256:hash(path.join(out,'RESULT.json'))}));

}
