import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {REPO,contract,sourceInputs,getControllerHostExitAdapters,artifactRows,completionDependencyMismatches} from './adapter.mjs';
import {toolInputs} from '../controller-signal-evidence/adapter.mjs';
import {readNativeExitTools,nativeExitEnvironment,nativeExitChildArgs} from './tool-profile.mjs';
import {readNativeExitChildReceipt,readNativeExitScenarioReceipt,validateHelper,validateParent,validateParentScenarios,validateGateProfiles,validateGates,validateNativeExit} from './receipts.mjs';
import {validateFixedBuildGraphs,verifyGateRuntimeEvidence} from './fixed-build-receipts.mjs';
import {nativeExitRouteBudget} from './run.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const childReceiptLimit=8*1024*1024;
function childReceiptWorkspace(){
 const workspace=path.resolve(REPO,'../../../Testing/YMCC/Workspace');
 assert.equal(path.relative(workspace,fs.realpathSync.native(workspace)),'');
 return fs.mkdtempSync(path.join(workspace,'host-exit-receipt-'));
}
function childReceiptFile(t,bytes){
 const root=childReceiptWorkspace(),file=path.join(root,'RESULT.json');
 t.after(()=>{if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(root);});
 fs.writeFileSync(file,bytes,{flag:'wx'});
 return file;
}
test('native exit child read accepts an exact-limit JSON receipt and hashes its original BOM bytes',t=>{
 const raw=Buffer.alloc(childReceiptLimit,0x20);
 raw.write('\uFEFF{"pass":true}');
 const file=childReceiptFile(t,raw),sha256=createHash('sha256').update(raw).digest('hex');
 assert.deepEqual(readNativeExitChildReceipt(file,sha256),{value:{pass:true},receipt:{path:file,sha256}});
});
test('native exit child read refuses an oversized receipt before reading the body',t=>{
 const file=childReceiptFile(t,'{}');
 fs.truncateSync(file,childReceiptLimit+1);
 const open=t.mock.method(fs,'openSync');
 assert.throws(()=>readNativeExitChildReceipt(file),/NATIVE_EXIT_ACTUAL_CHILD_RECEIPT_LIMIT/);
 assert.equal(open.mock.callCount(),0);
});
test('native exit child read refuses growth after observing the file size',t=>{
 const file=childReceiptFile(t,'{}'),readSync=fs.readSync;
 let appended=false;
 t.mock.method(fs,'readSync',(...args)=>{
  if(!appended){appended=true;fs.appendFileSync(file,' ');}
  return readSync(...args);
 });
 assert.throws(()=>readNativeExitChildReceipt(file),/NATIVE_EXIT_ACTUAL_CHILD_RECEIPT_CHANGED/);
 assert(appended);
});
test('native exit child read refuses a receipt under a redirected parent',t=>{
 const file=childReceiptFile(t,'{}'),aliasRoot=childReceiptWorkspace(),alias=path.join(aliasRoot,'redirect');
 let linked=false;
 t.after(()=>{if(linked){if(process.platform==='win32')fs.rmdirSync(alias);else fs.unlinkSync(alias);}fs.rmdirSync(aliasRoot);});
 fs.symlinkSync(path.dirname(file),alias,process.platform==='win32'?'junction':'dir');
 linked=true;
 assert.throws(()=>readNativeExitChildReceipt(path.join(alias,'RESULT.json')),/NATIVE_EXIT_ACTUAL_CHILD_RECEIPT_PATH/);
});
test('native exit child read checks hash before reporting malformed JSON',t=>{
 const file=childReceiptFile(t,'{bad');
 assert.throws(()=>readNativeExitChildReceipt(file,'0'.repeat(64)),/NATIVE_EXIT_ACTUAL_CHILD_COMPLETION/);
 assert.throws(()=>readNativeExitChildReceipt(file),/NATIVE_EXIT_ACTUAL_CHILD_RECEIPT_JSON/);
});
test('native exit scenario read preserves distinct malformed, mismatch and oversized diagnostics',t=>{
 const expected={scenario:'healthy-ordinary'},profile='Release',scenario=expected.scenario;
 const bytes=Buffer.from('\uFEFF'+JSON.stringify(expected));
 const file=childReceiptFile(t,bytes),read=()=>readNativeExitScenarioReceipt(file,profile,scenario,expected);
 assert.deepEqual(read(),{profile,scenario,path:file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
 fs.writeFileSync(file,'{}');
 assert.throws(read,/SCENARIO_RAW_MISMATCH:Release\/healthy-ordinary/);
 fs.writeFileSync(file,'{bad');
 assert.throws(read,/SCENARIO_RAW_UNREADABLE:Release\/healthy-ordinary/);
 fs.truncateSync(file,childReceiptLimit+1);
 const open=t.mock.method(fs,'openSync');
 assert.throws(read,error=>/SCENARIO_RAW_UNREADABLE:Release\/healthy-ordinary/.test(error.message)&&/CHILD_RECEIPT_LIMIT/.test(error.cause?.message));
 assert.equal(open.mock.callCount(),0);
});
test('native exit route budget preserves standalone limits and reserves time inside the inherited deadline',()=>{
 assert.equal(nativeExitRouteBudget(null,'helper',1000),240000);
 assert.equal(nativeExitRouteBudget(400000,'helper',1000),240000);
 assert.equal(nativeExitRouteBudget(8000,'parent',1000),5000);
 assert.equal(nativeExitRouteBudget(3001,'gates',1000),1);
 assert.throws(()=>nativeExitRouteBudget(3000,'gates',1000),/NATIVE_EXIT_PARENT_DEADLINE_EXHAUSTED:gates/);
 for(const value of [0,NaN,Infinity,55.5,'5000'])assert.throws(()=>nativeExitRouteBudget(value,'helper',1000),/NATIVE_EXIT_PARENT_DEADLINE_INVALID/);
});
test('fixed build receipts admit the historical environment or the exact telemetry opt-out pair',()=>{
 const output=path.resolve('synthetic-exit-output'),windows=path.resolve('synthetic-windows');
 const compiler=path.join(windows,'compiler','cl.exe'),cmd=path.join(windows,'System32','cmd.exe');
 const tools={profileSha256:'profile',sdkVersion:'sdk',primary:{compiler,commandProcessor:cmd},native:{include:[],lib:[]},files:[]};
 const base={SystemRoot:windows,windir:windows,ComSpec:cmd,TEMP:path.join(output,'temp'),TMP:path.join(output,'temp'),
  VSLANG:'1033',WindowsSDKVersion:'sdk',PATH:[path.dirname(compiler),path.join(windows,'System32'),windows].join(';'),INCLUDE:'',LIB:''};
 const pair={VSCMD_DISABLE_VCTIP:'1',VSCMD_SKIP_SENDTELEMETRY:'1'};
 const check=environment=>validateFixedBuildGraphs({compiler:{vcvarsExecuted:false,sdkVersion:'sdk'},
  fixedNativeBuild:{profileSha256:'profile',scenarioBinariesLaunched:0,environment}}, {tools},output,'parent',[],0);
 // Missing tool roles are intentional: they prove the environment check was passed.
 for(const environment of [base,{...base,...pair}])assert.throws(()=>check(environment),/NATIVE_EXIT_FIXED_TOOL_ROLES/);
 assert.throws(()=>check({...base,VSCMD_DISABLE_VCTIP:'1'}),/NATIVE_EXIT_FIXED_ENV_FIELDS/);
 assert.throws(()=>check({...base,...pair,VSCMD_DISABLE_VCTIP:'0'}),/NATIVE_EXIT_FIXED_ENV:VSCMD_DISABLE_VCTIP/);
});

test('fixed gate runtime evidence binds actual payload and process exit without discarding negative diagnostics',()=>{
 const raw={pass:false,failedChecks:['ready:host-local-not-returned'],cases:[{name:'ready',realPrivateResourcesZeroBeforeReturn:true}]};
 const row={profile:'Checked',route:'delete-ready-host-gate',exitCode:1,selection:'legacy',expectedCases:['ready'],testedScopeStable:true,specifiedNegativeObserved:true,...raw};
 const log=Buffer.from(JSON.stringify(raw)+'\r\r\nCHECK_FAILED '+raw.failedChecks[0]+'\r\r\n');
 const exit=Buffer.from('{"exitCode":1}');
 assert.doesNotThrow(()=>verifyGateRuntimeEvidence(row,log,exit));
 assert.throws(()=>verifyGateRuntimeEvidence({...row,failedChecks:[]},log,exit),/NATIVE_EXIT_FIXED_GATE_RAW_MISMATCH/);
 assert.throws(()=>verifyGateRuntimeEvidence({...row,cases:[]},log,exit),/NATIVE_EXIT_FIXED_GATE_RAW_MISMATCH/);
 assert.throws(()=>verifyGateRuntimeEvidence(row,log,Buffer.from('{"exitCode":0}')),/NATIVE_EXIT_FIXED_GATE_PROCESS_EXIT/);
 assert.throws(()=>verifyGateRuntimeEvidence({...row,exitCode:0},log,Buffer.from('{"exitCode":0}')),/NATIVE_EXIT_FIXED_GATE_PROCESS_EXIT/);
 assert.throws(()=>verifyGateRuntimeEvidence(row,Buffer.from('CHECK_FAILED without JSON'),exit),/NATIVE_EXIT_FIXED_GATE_RAW_UNREADABLE/);
});
test('native exit registry reports dependency drift first, then all invalid direct historical pins',t=>{
 const scope=path.join(REPO,contract.completionContract),schema=new URL('../controller-signal-evidence/consumer-schema.json',import.meta.url);
 const dependency='deps/json/json.hpp',file=path.join(REPO,dependency),content=Buffer.from('modeled dependency');
 const expected=createHash('sha256').update(content).digest('hex');
 const historicalMain={path:'G:/fixture/before.cpp',sha256:expected};
 const syntax={path:childReceiptFile(t,'{}'),sha256:expected};
 fs.truncateSync(syntax.path,childReceiptLimit+1);
 const backing=childReceiptFile(t,content);
 const direct=[...contract.originalEvidence,contract.historicalFailure,historicalMain,syntax];
 let actual=Buffer.from('changed dependency'),compositionReads=0;
 const historicalReads=[];
 const readSync=fs.readFileSync,lstat=fs.lstatSync,realpath=fs.realpathSync.native,open=fs.openSync;
 const attemptedOpen=[];
 t.mock.method(fs,'lstatSync',(p,...args)=>{
  const index=direct.findIndex(row=>row.path===p);
  if(index===-1)return lstat(p,...args);
  if(!historicalReads.includes(p))historicalReads.push(p);
  if(index===0||index===1)throw Object.assign(Error('MODELED_READ_FAILURE'),{code:index===0?'ENOENT':'EACCES'});
  return lstat(p===syntax.path?p:backing,...args);
 });
 t.mock.method(fs.realpathSync,'native',(p,...args)=>direct.some(row=>row.path===p)?p:realpath(p,...args));
 t.mock.method(fs,'openSync',(p,...args)=>{
  if(!direct.some(row=>row.path===p))return open(p,...args);
  attemptedOpen.push(p);
  return open(p===syntax.path?p:backing,...args);
 });
 t.mock.method(fs,'readFileSync',(p,...args)=>{
  if(p===scope)return JSON.stringify({schemaVersion:1,dependencyHashes:{[dependency]:expected},historicalMain,
   syntaxR2Provenance:{receipt:syntax.path,receiptRawSha256:syntax.sha256}});
  if(p===file)return actual;
  if(p instanceof URL&&p.href===schema.href){compositionReads++;throw Error('UNEXPECTED_COMPOSITION_READ');}
  assert(!direct.some(row=>row.path===p),'historical pin bypassed bounded reader');
  return readSync(p,...args);
 });
 const [blocked]=getControllerHostExitAdapters();
 assert.equal(blocked.id,'controller.host-exit-owned');
 assert.equal(blocked.resultFiles[0],'host-exit-owned/result.json');
 assert.equal(blocked.timeoutMs,900000);
 assert.equal(blocked.inheritExecutionDeadline,true);
 assert.deepEqual(Object.keys(contract.routes),['helper','parent','gates']);
 assert.equal(new Set(sourceInputs).size,sourceInputs.length);
 assert(sourceInputs.every(n=>fs.existsSync(path.join(REPO,n))));
 assert.deepEqual(blocked.artifactInputs,[]);
 assert.equal(blocked.blockedReason,'NATIVE_EXIT_GATE_DEPENDENCY_PRECHECK:'+dependency);
 assert.deepEqual(historicalReads,[]);
 actual=content;
 const after=getControllerHostExitAdapters()[0];
 const prefix='NATIVE_EXIT_HISTORICAL_DIRECT_PRECHECK:';
 assert(after.blockedReason.startsWith(prefix));
 assert.deepEqual(JSON.parse(after.blockedReason.slice(prefix.length)),[
  {path:direct[0].path,status:'MISSING',code:'ENOENT'},
  {path:direct[1].path,status:'UNREADABLE',code:'EACCES'},
  ...direct.slice(2,-2).map(row=>({path:row.path,status:'HASH_MISMATCH',expected:row.sha256,actual:expected})),
  {path:syntax.path,status:'UNREADABLE',code:'LIMIT'},
 ]);
 assert.deepEqual(historicalReads,direct.map(row=>row.path));
 assert.deepEqual(attemptedOpen,direct.slice(2,-1).map(row=>row.path));
 assert.deepEqual(after.artifactInputs,[]);
 assert.equal(compositionReads,0);
});
test('native exit required dependency pins match raw bytes or give structured mismatch details',()=>{
 const name='deps/json/json.hpp',expected='a'.repeat(64),actual='b'.repeat(64),
  scope={schemaVersion:1,dependencyHashes:{[name]:expected}};
 assert.deepEqual(completionDependencyMismatches(scope,{[name]:expected}),[]);
 assert.deepEqual(completionDependencyMismatches(scope,{[name]:actual}),[{path:name,expectedSha256:expected,actualSha256:actual}]);
 assert.throws(()=>completionDependencyMismatches(scope,{}),/NATIVE_EXIT_GATE_DEPENDENCY_UNDECLARED/);
 assert.throws(()=>completionDependencyMismatches({schemaVersion:1,dependencyHashes:[]},{}),/NATIVE_EXIT_GATE_DEPENDENCY_CONTRACT/);
});
if(process.env.YMCC_NATIVE_HOST_EXIT_HISTORICAL_REGISTRATION==='1')test('native exit registry verifies historical artifacts and negative identity',()=>{
 assert.equal(getControllerHostExitAdapters()[0].blockedReason,undefined);
 assert(artifactRows().length<3072);
 assert.equal(read(contract.historicalFailure.path).status,'ACTUAL_NATIVE_EXIT_PARENT_CONTRACT_FAIL_REPRODUCED');
});
test('native exit scoped tools bind the selected Python and ignore unrelated Git or inherited overrides',t=>{
 const tools=readNativeExitTools(REPO);
 assert.equal(tools.files.some(row=>/\\git\.exe$/i.test(row.path)),false);
 const env=nativeExitEnvironment({Path:'unreviewed',PYTHONHOME:'elsewhere',CL:'/DUNREVIEWED',ComSpec:'elsewhere'},tools,tools.primary.node);
 assert.equal(env.ComSpec,tools.primary.commandProcessor);
 assert.equal(env.PYTHONHOME,undefined);assert.equal(env.CL,undefined);assert(!env.PATH.includes('unreviewed'));
 assert.throws(()=>nativeExitEnvironment({},tools,tools.python),/NATIVE_EXIT_NODE_IDENTITY/);
 const output=path.join(REPO,'unused-test-output'), main='f'.repeat(64);
 for(const [name,route] of Object.entries(contract.routes)){
  assert.deepEqual(nativeExitChildArgs(REPO,route,output,name==='parent'?main:undefined),
   ['-I','-S','-B','-X','utf8',path.join(REPO,route.consumer),route.arg,output,...(name==='parent'?['--expected-main-sha256',main]:[])]);
  assert.deepEqual(nativeExitChildArgs(REPO,route,output,name==='parent'?main:undefined,{fixedBuild:true}),
   ['-I','-S','-B','-X','utf8',path.join(REPO,route.consumer),route.arg,output,'--fixed-native-build',...(name==='parent'?['--expected-main-sha256',main]:[])]);
 }
 const reads=fs.readFileSync;
 const mutate=t.mock.method(fs,'readFileSync',(f,...a)=>f===tools.python?Buffer.from('different Python'):reads(f,...a));
 assert.throws(()=>readNativeExitTools(REPO),/NATIVE_EXIT_TOOL_CHANGED:.*python\.exe/i);
 mutate.mock.restore();
 const stat=fs.lstatSync;
 const missing=t.mock.method(fs,'lstatSync',(f,...a)=>{if(f===tools.python)throw Object.assign(Error('mock missing Python'),{code:'ENOENT'});return stat(f,...a);});
 assert.throws(()=>readNativeExitTools(REPO),{code:'ENOENT',message:'mock missing Python'});
 missing.mock.restore();
 t.mock.method(fs,'lstatSync',(f,...a)=>/\\python312\._pth$/i.test(f)?stat(tools.python):stat(f,...a));
 assert.throws(()=>readNativeExitTools(REPO),/NATIVE_EXIT_PYTHON_STARTUP_OVERRIDE:python312\._pth/);
});
if(process.env.YMCC_NATIVE_HOST_EXIT_PARENT_CASE_RECEIPTS==='1')test('native exit parent case receipts bind historical raw and dead-process pipe debt',t=>{
 const original=contract.originalEvidence[1],parentBytes=fs.readFileSync(original.path),output=path.dirname(original.path);
 assert.equal(createHash('sha256').update(parentBytes).digest('hex'),original.sha256);
 const parent=JSON.parse(parentBytes.toString('utf8').replace(/^\uFEFF/,''));
 const readHistorical=r=>validateParentScenarios(r,output,{historical:true});
 assert.throws(()=>validateParentScenarios(parent,output),/NATIVE_EXIT_PARENT_MATRIX/);
 const raw=readHistorical(parent).scenarioResults;
 assert.deepEqual(raw.map(({profile,scenario})=>[profile,scenario]),['Release','Checked'].flatMap(profile=>contract.historicalParentScenarios.map(scenario=>[profile,scenario])));
 const release=parent.profiles.find(p=>p.name==='Release'),index=release.scenarios.findIndex(s=>s.name==='protected-primary-pipe');
 const draft=()=>{const copy=structuredClone(parent);return [copy,copy.profiles.find(p=>p.name==='Release').scenarios[index].result];};
 const [forged,edited]=draft();edited.actualLogs={replaced:true};
 assert.throws(()=>readHistorical(forged),/SCENARIO_RAW_MISMATCH:Release\/protected-primary-pipe/);
 for(const field of ['processExited','processOwnerClosed','primaryThreadExited']){
  const [copy,x]=draft();x.beforeFixtureFaultRelief[field]=false;
  assert.throws(()=>readHistorical(copy),/DEAD_PROCESS_WITH_PIPE_DEBT/);
 }
 const [debtGone,x]=draft();x.beforeFixtureFaultRelief.pipeState.ownedOriginals=0;
 assert.throws(()=>readHistorical(debtGone),/DEAD_PROCESS_WITH_PIPE_DEBT/);
 const victim=raw.find(p=>p.profile==='Release'&&p.scenario==='protected-primary-pipe').path;
 const simulate=readVictim=>validateParentScenarios(parent,output,{historical:true,readScenarioBytes:file=>file===victim?readVictim():fs.readFileSync(file)});
 assert.throws(()=>simulate(()=>{throw Object.assign(new Error('no scenario receipt'),{code:'ENOENT'});}),/SCENARIO_RAW_UNREADABLE:Release\/protected-primary-pipe/);
 assert.throws(()=>simulate(()=>Buffer.from('{incomplete')),/SCENARIO_RAW_UNREADABLE:Release\/protected-primary-pipe/);
 console.log('NATIVE_EXIT_PARENT_CASE_RECEIPTS '+JSON.stringify({historicalCaseResults:raw,rejectedControls:7,nativeRunsThisCheck:0}));
});
test('native exit parent current matrix distinguishes retained owners from readiness using synthetic files',t=>{
 const output=childReceiptWorkspace(),files=[],folders=[];
 t.after(()=>{
  assert.equal(path.relative(output,fs.realpathSync.native(output)),'');
  for(const folder of folders)assert.equal(path.relative(folder,fs.realpathSync.native(folder)),'');
  for(const file of files)fs.unlinkSync(file);
  for(const folder of folders)fs.rmdirSync(folder);
  fs.rmdirSync(output);
 });
 const write=(file,bytes)=>{fs.writeFileSync(file,bytes,{flag:'wx'});files.push(file);};
 const parent={profiles:['Release','Checked'].map(name=>({name,scenarios:[]}))};
 const cases=[['capture-nonproducer-debt',false,true,true,false,false,true],['capture-worker-retained',false,false,false,true,true,false],
  ['capture-timer-retained',false,false,false,true,true,false],['capture-generation-mismatch',false,false,false,true,true,false],
  ['capture-stop-exception',false,false,false,true,true,false],['busy-host-budget',true,true,false,true,true,false],
  ['permanent-close-budget',true,true,false,false,true,true]];
 const common={scopedLocalOwnerPass:true,fullApplicationExitAccepted:false,assertionsPassed:1,endpointAndPhysicalReleaseProven:false,
  fixtureCleanup:{childKillOrEventBackstop:false,productClosedOriginalOwners:true,privateHandlesClosed:true,permanentFaultDestructionAccepted:false,faultReliefWasConditional:true}};
 // These files exercise the disk reader, not a Native producer or lifecycle acceptance.
 for(const profile of parent.profiles){
  const folder=path.join(output,profile.name);
  fs.mkdirSync(folder);folders.push(folder);
  const binary=Buffer.from('synthetic identity only: '+profile.name);
  write(path.join(folder,'fixture.exe'),binary);
  profile.binarySha256=createHash('sha256').update(binary).digest('hex');
  const add=(name,result)=>{
   const value={...structuredClone(common),scenario:name,...result};
   write(path.join(folder,name+'-result.json'),JSON.stringify(value));
   profile.scenarios.push({name,exitCode:0,result:value});
  };
  for(const name of contract.historicalParentScenarios){
   const forced=name!=='healthy-ordinary';
   add(name,{actualEnsure:{returned:true,actualLocalGetter:true,wholeMainAndWmAppReadyExecuted:false},
    actualExitCleanup:{cleanupCompleted:true,readyPosts:1,stage:'finished'},businessDutyRetained:forced,
    productionResourceProof:{allFourLocalOwnersNull:true,processExitedAndJoined:true,primaryExitedAndJoined:true,
     forceAttempts:forced?1:0,forceBudgetSpent:forced,processExitCode:forced?1067:0,pipeLiveHandleOracle:0,
     pipeRuntime:{available:true,stopped:true,failedCloseDebt:0,ownedDuplicates:0,ownedEvents:0,ownedOriginals:0,pending:0}},
    ...(name==='protected-primary-pipe'?{beforeFixtureFaultRelief:{cleanupCompleted:false,cleanupWorkerStillRunning:true,
     readyPosts:0,localReturnedFlag:false,sameTuple:true,primarySameOwner:true,forceSpent:true,
     processExited:true,processOwnerClosed:true,primaryThreadExited:true,pipeState:{available:true,failedCloseDebt:1,stopped:false,ownedOriginals:1}}}:{})});
  }
  for(const [name,captureReturned,producerReturned,localReturnedFlag,processOwnerRetained,primaryOwnerRetained,forceBudgetSpent] of cases){
   add(name,{actualEnsure:{returned:true,actualLocalGetter:true,wholeMainAndWmAppReadyExecuted:false},
    actualExitCleanup:{cleanupCompleted:true,readyPosts:1,cleanupCode:0,sameWorkerCompleted:true,originalTid:90},
    beforeFixtureFaultRelief:{workerStillRunning:true,workerTid:90,cleanupCompleted:false,readyPosts:0,checkpointLogCount:1,
     actualAwaitStageElapsedMs:31000,steppedSleepCalls:124,retainedReceipt:{observationEnded:false,continuationRetained:true,processExitAuthorized:false},
     captureReturned,producerReturned,ordinaryAttempted:forceBudgetSpent,localReturnedFlag,processOwnerRetained,primaryOwnerRetained,forceBudgetSpent,
     pipeState:{stopped:name!=='permanent-close-budget'},exceptionLogCount:name==='capture-stop-exception'?1:0}});
  }
  add('busy-pipe-independent-force',{realRuntimeMutexHeld:true,forceAttempts:1,retirementWallMsWhilePipeBusy:30,
   busyReceipt:{pipeOwnerAvailable:false,pipeReturned:false,forceAttempted:true}});
 }
 const validate=r=>validateParentScenarios(r,output);
 assert.equal(validate(parent).scenarioResults.length,22);
 const duplicate=structuredClone(parent);duplicate.profiles[0].scenarios[4]=duplicate.profiles[0].scenarios[3];
 assert.throws(()=>validate(duplicate),/NATIVE_EXIT_PARENT_MATRIX/);
 const reject=(name,mutate,error)=>{
  const draft=structuredClone(parent),result=draft.profiles[0].scenarios.find(row=>row.name===name).result;
  mutate(result);assert.throws(()=>validate(draft),error);
 };
 reject('capture-worker-retained',r=>{r.beforeFixtureFaultRelief.producerReturned=true;},/RETAINED_OWNER_BOUNDARY/);
 reject('busy-host-budget',r=>{r.beforeFixtureFaultRelief.processOwnerRetained=false;},/RETAINED_OWNER_BOUNDARY/);
 reject('permanent-close-budget',r=>{r.beforeFixtureFaultRelief.readyPosts=1;},/RETAINED_CHECKPOINT/);
 reject('capture-nonproducer-debt',r=>{r.actualExitCleanup.originalTid++;},/RETAINED_CHECKPOINT/);
 reject('busy-pipe-independent-force',r=>{r.busyReceipt.pipeReturned=true;},/BUSY_PIPE_RETAINS_DEBT/);
 const victim=path.join(output,'Release','healthy-ordinary-result.json');
 fs.truncateSync(victim,childReceiptLimit+1);
 assert.throws(()=>validate(parent),error=>/SCENARIO_RAW_UNREADABLE:Release\/healthy-ordinary/.test(error.message)&&/CHILD_RECEIPT_LIMIT/.test(error.cause?.message));
});
if(process.env.YMCC_NATIVE_HOST_EXIT_GATE_MATRIX==='1')test('native exit gate matrix preserves historical coverage and checks current exact selection',()=>{
 const original=contract.originalEvidence[2],bytes=fs.readFileSync(original.path);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),original.sha256);
 const historical=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 assert.equal(validateGateProfiles(historical,{sourceMode:'captured-execution-only'}).privateThreadsJoined,224);
 assert.throws(()=>validateGateProfiles(historical),/NATIVE_EXIT_GATES_SELECTION/);
 // Current rows below are deliberate models used only to exercise the JS reader.
 const model=structuredClone(historical);
 model.sourceHashes={};
 model.originalHostAndHistoricalControlsExecuted=true;
 const added=['ready:serial-not-returned','no-window-loop:serial-not-returned',
  'fast-completed-top:capture-not-returned','fast-completed-top:host-local-not-returned','fast-completed-top:serial-not-returned',
  'fast-completed-after-wait:capture-not-returned','fast-completed-after-wait:host-local-not-returned','fast-completed-after-wait:serial-not-returned'];
 for(const row of model.profiles){
  const current=row.route==='current';
  if(current)row.cases.push(...added.map(name=>({name,pass:true,processExitUsedAsCleanup:false,realPrivateResourcesZeroBeforeReturn:true})));
  if(row.route==='delete-no-window-host-gate'){
   row.failedChecks=row.failedChecks.filter(name=>!name.endsWith(':pending-loop-must-not-return-to-final-cleanup'));
   assert.equal(row.failedChecks.length,32);
   row.failures=row.failedChecks.length;
  }
  Object.assign(row,{checks:current?513:419,privateThreadsStarted:current?33:28,privateThreadsSignalledAndObserved:current?33:28,
   selection:current?'all':'legacy',expectedCases:row.cases.map(c=>c.name),serialOwnershipIsExplicitMemoryPort:true,
   realSerialWorkerExecuted:false,realSerialWaitOrJoinProven:false});
 }
 assert.deepEqual(validateGateProfiles(model),{profiles:2,currentCasesPerProfile:36,currentChecksPerProfile:513,
  specifiedNegativeBuilds:6,privateThreadsJoined:234,serialDeletionControls:'NOT_RUN',pass:true});
 const reordered=structuredClone(model);
 reordered.profiles.reverse();
 reordered.profiles[0].cases.reverse();
 reordered.profiles.at(-1).expectedCases.reverse();
 assert.deepEqual(validateGateProfiles(reordered),validateGateProfiles(model));
 for(const [edit,error] of [
  [r=>r.status='PASS_ACTUAL_SERIAL_UI_COMPLETION_GATES',/NATIVE_EXIT_GATES_SELECTION/],
  [r=>r.profiles.pop(),/NATIVE_EXIT_GATES_EIGHT_BUILDS/],
  [r=>r.profiles[0].checks=391,/NATIVE_EXIT_GATES_SPECIFIED_ASSERTIONS/],
  [r=>{const p=r.profiles[0];p.cases.at(-1).name=p.cases.at(-2).name;},/NATIVE_EXIT_GATES_EXACT_CASES/],
  [r=>r.profiles[0].expectedCases[0]='ready:wrong-case',/NATIVE_EXIT_GATES_EXACT_CASES/],
  [r=>r.profiles[0].privateThreadsSignalledAndObserved--,/NATIVE_EXIT_GATES_BEFORE_EXIT_ZERO/],
  [r=>r.profiles[0].cases.at(-1).realPrivateResourcesZeroBeforeReturn=false,/NATIVE_EXIT_GATES_BEFORE_EXIT_ZERO/],
  [r=>r.profiles[0].realSerialWaitOrJoinProven=true,/NATIVE_EXIT_GATES_NO_SCOPE_INFLATION/],
  [r=>{const p=r.profiles.find(q=>q.route==='delete-no-window-host-gate');p.failedChecks.pop();p.failedChecks.push('no-window-loop:host-process-retained:pending-loop-must-not-return-to-final-cleanup');},/NATIVE_EXIT_GATES_NEGATIVE_NOT_LOST/],
  [r=>{const p=r.profiles.find(q=>q.route==='delete-ready-host-gate');const i=p.failedChecks.indexOf('ready:host-local-not-returned:retain-cleanup-owner');p.failedChecks[i]='ready:host-local-not-returned:unrelated';},/NATIVE_EXIT_GATES_NEGATIVE_NOT_LOST/],
 ]){const draft=structuredClone(model);edit(draft);assert.throws(()=>validateGateProfiles(draft),error);}
 console.log('NATIVE_EXIT_GATE_MATRIX '+JSON.stringify({historicalRows:8,modeledCurrentRows:8,reorderedRowsAccepted:true,rejectedControls:11,nativeExecutions:0}));
});
const file=process.env.YMCC_NATIVE_HOST_EXIT_RECEIPT;
if(file){const r=read(file),fixed=r.schemaVersion===2,ctx={repo:REPO,sources:r.sourceHashes,tools:r.toolProfile?readNativeExitTools(REPO):toolInputs(REPO),sourceMode:'captured-execution-only',requireFixedBuild:fixed},p=read(r.children.parent.receipt.path),g=read(r.children.gates.receipt.path),h=read(r.children.helper.receipt.path);
 test('captured formal native exit snapshot executes all three actual consumers before parent fixture exit',()=>{const v=validateNativeExit(r,ctx);assert.equal(v.parent.scenariosPerProfile,contract.parentScenarios.length);assert.equal(v.gates.specifiedNegativeBuilds,6);assert.equal(v.gates.privateThreadsJoined,g.originalHostAndHistoricalControlsExecuted===true?234:224);assert.equal(v.fullLifecycleAcceptance,'INCOMPLETE');});
 for(const [name,change,expected] of [
 ['false whole lifecycle',x=>x.fullLifecycleAcceptance='PASS',/NATIVE_EXIT_AGGREGATE_SCOPE/],
 ['missing actual child',x=>delete x.children.parent,/NATIVE_EXIT_THREE_REAL_CHILDREN/],
 ['lost tool seal',x=>x.toolsAfter.pop(),/NATIVE_EXIT_COMPLETE_SOURCE_TOOL_SEALS/],
 ...(fixed?[
  ['historical archive claimed as current inputs',x=>x.compositionArchive.usedForCurrentBuild=true,/NATIVE_EXIT_HISTORICAL_REFERENCE_SCOPE/],
  ['current receipt downgraded to legacy',x=>{x.schemaVersion=1;delete x.toolEvidenceMode;},/NATIVE_EXIT_TOOL_EVIDENCE_MODE/],
  ['current command falls back to vcvars',x=>x.children.helper.args.pop(),/NATIVE_EXIT_ACTUAL_CONSUMER_COMMAND/],
  ['owned child workspace not bound',x=>x.children.helper.ownedWorkspace.jobIdentity.sha256='0'.repeat(64),/NATIVE_EXIT_OWNED_CHILD_PIN/],
 ]:[['lost full nested closure',x=>delete x.nestedAfter,/NATIVE_EXIT_NESTED_SEAL_PIN/]]),
 ['unsettled child execution',x=>x.children.parent.timedOut=true,/NATIVE_EXIT_ACTUAL_CHILD_COMPLETION/],
 ['changed executed receipt',x=>x.children.parent.receipt.sha256='0'.repeat(64),/NATIVE_EXIT_ACTUAL_CHILD_COMPLETION/],
 ])test('fresh native aggregate rejects '+name,()=>{const x=structuredClone(r);change(x);assert.throws(()=>validateNativeExit(x,ctx),expected);});
 for(const [name,change,expected] of [
 ['success before process join',x=>x.profiles[0].scenarios[1].result.productionResourceProof.processExitedAndJoined=false,/NATIVE_EXIT_PARENT_KERNEL_RETURN/],
 ['pending pipe owner',x=>x.profiles[0].scenarios[1].result.productionResourceProof.pipeRuntime.pending=1,/NATIVE_EXIT_PARENT_PIPE_RETURN/],
 ['fixture kill masquerades as product',x=>x.profiles[0].scenarios[1].result.fixtureCleanup.childKillOrEventBackstop=true,/NATIVE_EXIT_PARENT_NO_SALVAGE/],
 ['physical return invented',x=>x.profiles[0].scenarios[1].result.endpointAndPhysicalReleaseProven=true,/NATIVE_EXIT_PARENT_NO_SALVAGE/],
 ['READY during retained debt',x=>x.profiles[0].scenarios[2].result.beforeFixtureFaultRelief.readyPosts=1,/NATIVE_EXIT_PARENT_RETENTION/],
 ['repeat force budget',x=>x.profiles[0].scenarios[1].result.productionResourceProof.forceAttempts=2,/NATIVE_EXIT_PARENT_KERNEL_RETURN/],
 ])test('fresh full native owner rejects '+name,()=>{const x=structuredClone(p);change(x);assert.throws(()=>validateParent(x,ctx,r.children.parent.output),expected);});
 if(fixed)for(const [name,change] of [
  ['false execution marker',row=>{row.executedThisRun=false;}],
  ['missing execution marker',row=>{delete row.executedThisRun;}],
 ])test('fresh fixed native parent rejects '+name,()=>{
  const x=structuredClone(p),row=x.profiles.find(profile=>profile.name==='Release').scenarios.find(s=>s.name==='healthy-ordinary');
  change(row);
  assert.throws(()=>validateParent(x,ctx,r.children.parent.output),/NATIVE_EXIT_PARENT_CASE_NOT_EXECUTED:Release\/healthy-ordinary/);
 });
 for(const [name,change,expected] of [
 ['lost negative route',x=>x.profiles.pop(),/NATIVE_EXIT_GATES_EIGHT_BUILDS/],
 ['uncaught old completion gate',x=>x.profiles.find(p=>p.route==='historical-before-host-gate').failures=0,/NATIVE_EXIT_GATES_SPECIFIED_ASSERTIONS/],
 ['private handle remains',x=>x.profiles[0].privateHandlesRemaining=1,/NATIVE_EXIT_GATES_BEFORE_EXIT_ZERO/],
 ['process exit used as cleanup',x=>x.profiles[0].processExitUsedAsCleanup=true,/NATIVE_EXIT_GATES_BEFORE_EXIT_ZERO/],
 ])test('fresh completion consumers reject '+name,()=>{const x=structuredClone(g);change(x);assert.throws(()=>validateGates(x,ctx,r.children.gates.output),expected);});
 if(fixed)for(const [name,change,expected] of [
  ['missing graph',x=>x.fixedNativeBuild.graphs.pop(),/NATIVE_EXIT_FIXED_GRAPH_COUNT/],
  ['mutated graph pin',x=>x.fixedNativeBuild.graphs[0].sha256='0'.repeat(64),/NATIVE_EXIT_FIXED_PIN/],
  ['inherited linker search override',x=>x.fixedNativeBuild.environment.LIB='unreviewed',/NATIVE_EXIT_FIXED_ENV:LIB/],
  ['graph-only execution',x=>x.fixedNativeBuild.scenarioBinariesLaunched=0,/NATIVE_EXIT_FIXED_PROFILE_OR_LAUNCHES/],
 ])test('fresh fixed build reader rejects '+name,()=>{const x=structuredClone(h);change(x);assert.throws(()=>validateHelper(x,ctx,r.children.helper.output),expected);});
 test('fresh helper rejects a force request without actual private process destruction',()=>{const x=structuredClone(h);x.profiles[0].result.rows[0].evidence.processAndThreadJoined=false;assert.throws(()=>validateHelper(x,ctx,r.children.helper.output),/NATIVE_EXIT_HELPER_REAL_DESTRUCTION/);});
}
