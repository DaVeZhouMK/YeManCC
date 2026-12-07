import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {register} from 'node:module';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readPcReturn} from './pc_return_receipt.mjs';

export const pcDirectSelector='wake-dead-host:PC:direct-control';
export const pcDirectOriginalCase='WAKE/PC/wake-dead-host-real-managed-pipe';
const lateWakeAssertion='same-power wake delivered after PC OFF return cannot reopen owned output';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=file=>sha(fs.readFileSync(file));
const self=fileURLToPath(import.meta.url),here=path.dirname(self),repo=path.resolve(here,'../../..');
const producer=path.join(repo,'tools/input_coordinator_lifecycle_selftest.mjs');
const pipe=path.join(here,'pipe_cases.inc'), fixture=path.join(here,'fixture.cpp');
const returnVerifier=fileURLToPath(new URL('./pc_return_receipt.mjs',import.meta.url));
const runtimeRootAnchor="(pcPublicSelected||managedHelloEofSelected||initialHelloExpirySelected||psExitReceiptSelected||wakeKeptSourceSelected||gpdExpiredFirstOnFullCycleSelected)?{runtimeRoot:path.join(out,'full-pipe-core')";
const runtimeRootEdit=[runtimeRootAnchor,`(pcDirectSelected||${runtimeRootAnchor.slice(1)}`];

export function pcDirectScope(){
 assert.equal(fs.readFileSync(producer,'utf8').split(runtimeRootEdit[0]).length,2,'PC_DIRECT_RUNTIME_ROOT_ANCHOR_REQUIRED');
 const source=fs.readFileSync(pipe,'utf8');
 assert.equal([...source.matchAll(/\{"MSI","ROG","GPD","PC"\}\)fullPipePsProtectedCycleCase\("wake-dead-host",family\);/g)].length,1,'PC_DIRECT_ORIGINAL_CASE_REQUIRED');
 return {suite:'lifecycle-directed',selectedCase:pcDirectSelector,expectedCases:[pcDirectOriginalCase],requestedModes:['full-pipe-core'],publicReady:false,defaultSelectionChanged:false,requiresLateWakeAfterReturn:true};
}

export function inspectPcDirect(result,run,coreRoot,scope){
 const view={status:'FAIL',passed:false,problem:null,actualCases:[],checks:null,producerStatus:result.status,returnRecord:null,durableReturn:null};
 try{
  view.actualCases=run.cases.map(r=>r.name);view.checks=run.checks;
  assert.deepEqual(result.requestedModes,scope.requestedModes);assert.deepEqual(view.actualCases,scope.expectedCases);
  assert.equal(result.results.length,1);
  const [mode]=result.results;
  assert.deepEqual(mode.result,run);
  assert.deepEqual([mode.exitCode,mode.originalModeTimeoutMs,mode.timedOut],[0,90000,false]);
  assert.deepEqual([run.status,run.forbiddenIo,run.normalProductMainExecuted,run.realDeviceIo],['PASS',0,false,false]);
  assert.equal(run.failures.length,0);assert.equal(run.assertionTrace.length,view.checks);
  assert(run.assertionTrace.every((x,i)=>x.case===view.actualCases[0]&&x.checkIndex===i+1&&x.passed===true));
  for(const assertion of ['actual unknown endpoint topology keeps old return debt and forbids replacement Host','dead-Host wake return proof names exact retired tuple and completion names actual new Host','dead-Host wake case ends without target visibility or process ownership debt'])
   assert.equal(run.assertionTrace.filter(x=>x.assertion===assertion).length,1,assertion);
  const [row]=run.cases;
  assert(!row.jointPcPower&&!row.nativeEvents.some(x=>x.event==='input-host-lifecycle-work'&&x.detail?.action==='power-rearm'),'PC_DIRECT_PUBLIC_ROUTE_FORBIDDEN');
  assert(row.retiredManagedReceipt.processId!==row.managedReceipt.processId);
  for(const child of [row.retiredManagedReceipt,row.managedReceipt])assert.deepEqual([child.nativeObservedProcessExit,child.finalCleanupOk,child.hasController,child.hasContext],[true,true,false,false]);
  const {record,durable}=readPcReturn(coreRoot,run,{direct:true});
  view.returnRecord=record;view.durableReturn=durable;
  assert(durable.passed,'PC_DIRECT_DURABLE_RETURN_FAILED: '+Object.entries(durable.checks).filter(([,ok])=>!ok).map(([name])=>name).join(', '));
  if(scope.requiresLateWakeAfterReturn){
   assert.equal(run.assertionTrace.filter(x=>x.assertion===lateWakeAssertion).length,1,'PC_DIRECT_LATE_WAKE_CHECK_REQUIRED');
   const delivered=row.lateWakeAfterReturn;
   const {expected}=durable.wakeCompletion;
   const {settlementIndex}=durable.directOff.positions;
   assert(delivered&&Number.isSafeInteger(delivered.firstEventIndex)&&delivered.firstEventIndex>settlementIndex&&
    delivered.powerGeneration===expected.powerGeneration,'PC_DIRECT_LATE_WAKE_AFTER_RETURN_REQUIRED');
   // RequestWakeRescan logs the retired-player decision synchronously at the dispatch marker.
   const decision=row.nativeEvents[delivered.firstEventIndex],d=decision?.detail;
   assert(decision?.event==='input-host-wake-execution'&&d?.stage==='retired'&&
    d.reason==='duplicate-power-notification-from-retired-player'&&
    Object.entries(expected).every(([key,value])=>d[key]===value),'PC_DIRECT_LATE_WAKE_DECISION_REQUIRED');
  }
  assert.equal(result.status,'PASS','PC_DIRECT_PRODUCER_NOT_ACCEPTED');
  view.status='PASS_DIRECT_ORIGINAL_ONLY';view.passed=true;
 }catch(error){view.problem=error.message;}
 return view;
}

function observe(out,scope){
 const coreRoot=path.join(out,'full-pipe-core'),raw=path.join(coreRoot,'fixture-result.json');
 let view,rawPin=null;
 try{
  const result=JSON.parse(fs.readFileSync(path.join(out,'RESULT.json'),'utf8')),bytes=fs.readFileSync(raw);
  rawPin={path:raw,bytes:bytes.length,sha256:sha(bytes)};
  view=inspectPcDirect(result,JSON.parse(bytes),coreRoot,scope);
 }catch(error){view={status:rawPin?'FAIL':'INCOMPLETE',passed:false,problem:error.message,actualCases:[],checks:null};}
 fs.writeFileSync(path.join(out,'pc-direct-selection-observed.json'),JSON.stringify({...scope,...view,raw:rawPin,physicalReturnAccepted:false},null,2)+'\n',{flag:'wx'});
 assert.equal(view.status,'PASS_DIRECT_ORIGINAL_ONLY',view.problem);
}

if(process.argv[1]&&path.resolve(process.argv[1])===self){
 const args=process.argv.slice(2), flags=['--out','--suite','--case','--managed-dll','--dotnet'];
 assert.deepEqual(args.filter((_,i)=>i%2===0),flags,'PC_DIRECT_EXACT_MANAGED_SCOPE_REQUIRED');
 assert.equal(args.length,10,'PC_DIRECT_EXACT_MANAGED_SCOPE_REQUIRED');
 assert.equal(args[3],'lifecycle-directed');assert.equal(args[5],pcDirectSelector);
 for(const file of [args[1],args[7],args[9]])assert(path.isAbsolute(file)&&!/[\0\r\n]/.test(file),'PC_DIRECT_ABSOLUTE_PATH_REQUIRED');
 assert.equal(path.extname(args[7]).toLowerCase(),'.dll');assert.equal(path.basename(args[9]).toLowerCase(),'dotnet.exe');
 assert(!process.env.NODE_OPTIONS&&!process.env.NODE_PATH&&process.execArgv.length===0,'PC_DIRECT_AMBIENT_NODE_INJECTION_REFUSED');
 const deadline=Number(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS);
 assert(Number.isSafeInteger(deadline)&&deadline>Date.now(),'PC_DIRECT_INHERITED_FUTURE_DEADLINE_REQUIRED');
 const scope=pcDirectScope(), inputs=[producer,fixture,pipe,self,returnVerifier], before=inputs.map(digest), url=pathToFileURL(producer).href;
 register('data:text/javascript,'+encodeURIComponent(String.raw`
  import {createHash} from 'node:crypto';
  let data;
  export function initialize(options){data=options;}
  export async function load(url,context,next){
   const loaded=await next(url,context);
   if(url!==data.url)return loaded;
   const original=Buffer.from(loaded.source).toString('utf8');
   const sha=value=>createHash('sha256').update(value).digest('hex');
   if(sha(loaded.source)!==data.before[0])throw Error('PC_DIRECT_PRODUCER_CHANGED');
   const edits=[
    ["const wakeKeptSelected=selectedCase==='wake-kept-visibility';",'const pcDirectSelected=selectedCase==='+JSON.stringify(data.scope.selectedCase)+';\nconst wakeKeptSelected=pcDirectSelected||selectedCase===\'wake-kept-visibility\';'],
    ['function wakeKeptScope(source){','function wakeKeptScope(source){\n if(pcDirectSelected)return '+JSON.stringify(data.scope)+';'],
    data.runtimeRootEdit,
    ['let fixture=settingsMutexIsolation.text;',[ 'let fixture=settingsMutexIsolation.text;',
     'if(pcDirectSelected){',
     ' const before=fixture, explicit=\'selectedCase==L"case:'+data.scope.selectedCase+'"\';',
     ' const allow=\'||selectedCase==L"case:gpd-settled-first-on-full-cycle"||\', dispatch=\'else if(mode==L"full-pipe-core"){if(selectedCase==L"case:gpd-settled-first-on-full-cycle")\';',
     ' const replace=(text,a,b)=>replaceUniqueSourceText(text,a,b,"exact PC direct selector");',
     ' const allowAfter=allow+explicit+"||", dispatchAfter=\'else if(mode==L"full-pipe-core"){if(\'+explicit+\')fullPipePsProtectedCycleCase("wake-dead-host","PC",true);else if(selectedCase==L"case:gpd-settled-first-on-full-cycle")\';',
     ' fixture=replace(replace(before,allow,allowAfter),dispatch,dispatchAfter);',
     ' if(replace(replace(fixture,dispatchAfter,dispatch),allowAfter,allow)!==before)throw Error("PC_DIRECT_FIXTURE_INVERSE");',
     ' substitutions.push({symbol:"original PC wake-dead-host selector",fixtureBeforeSha256:sha(before),fixtureAfterSha256:sha(fixture),originalBodyChanged:false,publicReady:false});',
     '}',
    ].join('\n')],
    ["const p=spawnSync('cmd.exe',['/d','/c',path.join(out,'build.cmd')],{cwd:out,windowsHide:true,encoding:'utf8',timeout:300000,maxBuffer:4*1024*1024});",[
     "const nativeBuildTemp=fs.mkdtempSync(path.join(out,'native-build-temp-'));",
     "const p=spawnSync('cmd.exe',['/d','/c',path.join(out,'build.cmd')],{cwd:out,env:{...process.env,TEMP:nativeBuildTemp,TMP:nativeBuildTemp},windowsHide:true,encoding:'utf8',timeout:300000,maxBuffer:4*1024*1024});",
     "const nativeBuildTempEntries=fs.readdirSync(nativeBuildTemp);",
     "if(nativeBuildTempEntries.length===0)fs.rmdirSync(nativeBuildTemp);",
    ].join('\n')],
   ];
   const apply=(source,from,to)=>{if(source.split(from).length!==2)throw Error('PC_DIRECT_PRODUCER_ANCHOR:'+from);return source.replace(from,()=>to);};
   const text=edits.reduce((s,[a,b])=>apply(s,a,b),original);
   if(edits.reverse().reduce((s,[a,b])=>apply(s,b,a),text)!==original)throw Error('PC_DIRECT_PRODUCER_INVERSE');
   return {...loaded,source:text};
  }`),import.meta.url,{data:{url,before,scope,runtimeRootEdit}});
 process.argv[1]=producer;
 let error=null;
 try{await import(url);}catch(cause){error=cause;}
 assert.deepEqual(inputs.map(digest),before,'PC_DIRECT_SOURCE_CHANGED');
 if(fs.existsSync(path.join(args[1],'RESULT.json')))observe(args[1],scope);
 if(error)throw error;
 assert.equal(process.exitCode,0,'PC_DIRECT_PRODUCER_NOT_ACCEPTED');
}
