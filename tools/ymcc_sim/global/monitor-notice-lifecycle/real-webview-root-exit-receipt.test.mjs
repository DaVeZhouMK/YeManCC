import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {ROOT_EXIT_CHECK_NAMES,verifyRootExitRuntime} from './real-webview-root-exit-receipt.mjs';
import {describeFailedBrowserExit,readFailedBrowserExitFile,ORIGINAL_CHECK_NAMES,verifyWebViewSourcePins} from './real-webview-global.mjs';
import {WEBVIEW_INPUTS} from './real-webview-adapter.mjs';

test('failed browser receipt tolerates short reads without accepting a size change',t=>{
 const file='C:/fixture/failed.json';
 const raw={status:'FAIL',error:ORIGINAL_CHECK_NAMES.at(-1),checks:19,
  cases:ORIGINAL_CHECK_NAMES.map((name,index)=>({name,passed:index<18}))};
 const bytes=Buffer.from('\uFEFF'+JSON.stringify(raw));
 let size=bytes.length;
 t.mock.method(fs,'realpathSync',()=>file);
 t.mock.method(fs,'lstatSync',()=>({size,isFile:()=>true}));
 t.mock.method(fs,'openSync',()=>42);
 t.mock.method(fs,'closeSync',()=>{});
 t.mock.method(fs,'readSync',(_fd,buffer,offset,length,position)=>{
  const count=Math.min(37,length,bytes.length-position);
  return count>0?bytes.copy(buffer,offset,position,position+count):0;
 });
 assert.deepEqual(readFailedBrowserExitFile(file),{status:'SAMPLES_NOT_RECORDED',originalReceipt:{path:file,
  bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}});
 size++;
 assert.equal(readFailedBrowserExitFile(file),null);
 size-=2;
 assert.equal(readFailedBrowserExitFile(file),null);
});

test('failed browser wait preserves complete timing evidence without upgrading the verdict',()=>{
 const raw={status:'FAIL',error:ORIGINAL_CHECK_NAMES.at(-1),checks:19,
  cases:ORIGINAL_CHECK_NAMES.map((name,index)=>({name,passed:index<18})),browserOwnership:[{pid:120}],
  browserExitObservation:{releaseBeginTickMs:10,waitBeginTickMs:20,waitEndTickMs:15020,boundBrowserCount:1}};
 assert.deepEqual(describeFailedBrowserExit(raw),{status:'SAMPLES_NOT_RECORDED'});
 const observation=raw.browserExitObservation;
 const sample=(tickMs,waitResult)=>({tickMs,handles:[{pid:120,waitResult,waitError:0}]});
 observation.afterFailedWait=sample(15020,258);
 observation.beforeComUninitialize=sample(15021,258);
 assert.deepEqual(describeFailedBrowserExit(raw),{status:'SAMPLES_INCOMPLETE_OR_INVALID'});
 observation.afterComUninitialize=sample(15023,0);
 const result=describeFailedBrowserExit(raw);
 assert.equal(result.status,'FAILED_WAIT_SAMPLES_RECORDED');
 assert.equal(result.waitElapsedMs,15000);
 assert.deepEqual(result.snapshots.map(row=>row.elapsedSinceFailedWaitMs),[0,1,3]);
 assert.equal(raw.status,'FAIL');
 const root={...raw,checks:15,cases:ROOT_EXIT_CHECK_NAMES.map((name,i)=>({name,passed:i<14}))};
 assert.equal(describeFailedBrowserExit(root),null);
 assert.deepEqual(describeFailedBrowserExit(root,ROOT_EXIT_CHECK_NAMES),result);
 [root.cases[0],root.cases[1]]=[root.cases[1],root.cases[0]];
 assert.equal(describeFailedBrowserExit(root,ROOT_EXIT_CHECK_NAMES),null);
 assert.deepEqual(describeFailedBrowserExit({...raw,browserNaturalExitBeforeJobClose:true}),{status:'SAMPLES_INCOMPLETE_OR_INVALID'});
 observation.afterComUninitialize.handles[0].pid=121;
 assert.deepEqual(describeFailedBrowserExit(raw),{status:'SAMPLES_INCOMPLETE_OR_INVALID'});
 observation.afterComUninitialize.handles[0].pid=120;
 assert.equal(describeFailedBrowserExit({...raw,status:'PASS',browserNaturalExitBeforeJobClose:true}),null);
 observation.waitEndTickMs=15019;
 assert.deepEqual(describeFailedBrowserExit(raw),{status:'SAMPLES_INCOMPLETE_OR_INVALID'});
 observation.waitEndTickMs=15020;
 observation.afterComUninitialize.tickMs=15019;
 assert.deepEqual(describeFailedBrowserExit(raw),{status:'SAMPLES_INCOMPLETE_OR_INVALID'});
});

test('source admission accepts exact pins and reports all drift before launch',()=>{
 const pins=Object.fromEntries(WEBVIEW_INPUTS.map(file=>[file,'a'.repeat(64)]));
 verifyWebViewSourcePins(pins,{readHash:file=>pins[file]});
 const changed=[WEBVIEW_INPUTS[0],WEBVIEW_INPUTS.at(-1)];
 assert.throws(()=>verifyWebViewSourcePins(pins,{readHash:file=>changed.includes(file)?'b'.repeat(64):pins[file]}),
  error=>error.message==='COMPONENT_SOURCE_CHANGED:'+changed.join(','));
 assert.throws(()=>verifyWebViewSourcePins(pins,{readHash:file=>{
  if(file===changed[0])throw Object.assign(new Error('private filesystem detail'),{code:'ENOENT'});
  return file===changed[1]?'b'.repeat(64):pins[file];
 }}),error=>error.message==='COMPONENT_SOURCE_CHANGED:'+changed.join(',')+';UNREADABLE:'+changed[0]);
 assert.throws(()=>verifyWebViewSourcePins({...pins,unexpected:'a'.repeat(64)},
  {readHash:()=>assert.fail('unexpected source set reached disk reads')}),/EXACT_WEBVIEW_COMPONENT_SOURCE_PINS_REQUIRED/);
});

const cases=[
 'real notice is ready before main browser exit testing',
 'both resident close messages hide and preserve the live browser and notice',
 'READY without exit intent preserves owners',
 'real page receives the original permission error without an exit',
 'bad shape and witness-consumed message queue no exit or reply',
 'real page receives the correlated success from the original handler on the root thread',
 'actual page request posts one original exit message with the supplied code',
 'original exit message enters cleanup once without retiring the notice',
 'unsignalled cleanup preserves both browser owners',
 'pending local owner preserves both browser owners',
 'READY releases the real main view and destroys root and notice before return',
 'original root destroy closes the real notice controller exactly once',
 'stale lease is rejected and the closed composition reference is released',
 'all production native event hooks and owners released',
 'own explicit browser exits naturally before owned Job cleanup',
];
const runtime=String.raw`G:\testing\runtime`;
const image=runtime+String.raw`\msedgewebview2.exe`;
function receipts(){
 const desktopName='private-test-desktop', birth='134400334548771392';
 const rootReadyReturn=Object.fromEntries('rootDestroyed noticeDestroyed noticeOwnerReleased carrierEmpty readyTeardownObserved viewReleased controllerReleased compositionReleased cleanupHandleReleased retiredAtReturn quitObserved'.split(' ').map(key=>[key,true]));
 Object.assign(rootReadyReturn,{destroyDeliveries:1,closeViewsCalls:1,recoveryStops:1,unexpectedTrayCalls:0,temporaryNoticeClearCalls:1,temporaryNoticeClearUsedRoot:true,mainCloseHr:1,quitCode:73,latchedExitCode:73});
 return [{status:'PASS',controllerTestDouble:false,startedActualCompositionControllers:1,completedActualCompositionControllers:1,
   remainingNativeHooks:0,remainingNativeOwners:0,checks:15,cases:cases.map(name=>({name,passed:true})),rootReadyReturn,browserNaturalExitBeforeJobClose:true,
   rootBrowserExchange:{queuedExitMessages:1,receivedReplies:[{id:801,error:'permission denied: app.exit'},{id:803,result:true}]},
   actualControllerCloseObservations:[{realController:true,actualCloseCalls:1,actualCloseResult:0,forwardingControllersDestroyed:1}],
   workerOwnership:{pid:100,startFileTimeUtc:birth,inOwnedJob:true,desktopName},
   browserOwnership:[{pid:101,startFileTimeUtc:birth,image,inOwnedJob:true,beforePageMapping:true,exclusiveProfile:true,controllerParentDesktop:desktopName}],browserPid:101,browserObservedImage:image},
  {status:'PASS',workerExitCode:0,privateDesktop:true,desktopSwitched:false,normalYmccStarted:false,privateDesktopClosed:true,workerPid:100,workerStartFileTimeUtc:birth,desktopName,totalProcessesInJob:2,workerAssignedBeforeResume:true,jobBreakawayDisabled:true,jobZeroBeforeClose:true,activeProcessesBeforeJobClose:0,forcedTermination:false},runtime];
}

test('complete synthetic root-exit receipt accepts a successful nonzero HRESULT',()=>{
 assert.deepEqual(verifyRootExitRuntime(...receipts()),{distinctOwnedBrowsers:1,activeProcessesBeforeJobClose:0,workerPid:100});
});

for(const [name,mutate,code] of [
 ['failed raw verdict',r=>{r.status='FAIL';},/EXECUTION_FAILED/],
 ['test-double controller',r=>{r.controllerTestDouble=true;},/ACTUAL_CONTROLLER_REQUIRED/],
 ['extra started controller',r=>{r.startedActualCompositionControllers=2;},/ACTUAL_CONTROLLER_REQUIRED/],
 ['missing controller completion evidence',r=>{delete r.completedActualCompositionControllers;},/ACTUAL_CONTROLLER_REQUIRED/],
 ['failed launcher verdict',(_,l)=>{l.status='FAIL';},/EXECUTION_FAILED/],
 ['nonzero worker exit',(_,l)=>{l.workerExitCode=1;},/EXECUTION_FAILED/],
 ['desktop still open',(_,l)=>{l.privateDesktopClosed=false;},/RESOURCES_REMAIN/],
 ['private desktop missing',(_,l)=>{delete l.privateDesktop;},/PRIVATE_LAUNCH_REQUIRED/],
 ['desktop switched',(_,l)=>{l.desktopSwitched=true;},/PRIVATE_LAUNCH_REQUIRED/],
 ['normal YMCC started',(_,l)=>{l.normalYmccStarted=true;},/PRIVATE_LAUNCH_REQUIRED/],
 ['native hook still owned',r=>{r.remainingNativeHooks=1;},/RESOURCES_REMAIN/],
 ['native owner not returned',r=>{r.remainingNativeOwners=1;},/RESOURCES_REMAIN/],
 ['duplicate case',r=>{r.cases[1]=r.cases[0];},/CASE_MEMBERSHIP/],
 ['checks out of original order',r=>{[r.cases[8],r.cases[10]]=[r.cases[10],r.cases[8]];},/CASE_MEMBERSHIP/],
 ['notice still alive',r=>{r.rootReadyReturn.noticeDestroyed=false;},/SYNC_RETURN/],
 ['root window still alive',r=>{r.rootReadyReturn.rootDestroyed=false;},/SYNC_RETURN/],
 ['cleanup handle not returned',r=>{r.rootReadyReturn.cleanupHandleReleased=false;},/SYNC_RETURN/],
 ['duplicate temporary notice cleanup',r=>{r.rootReadyReturn.temporaryNoticeClearCalls=2;},/SYNC_RETURN/],
 ['temporary notice cleanup uses wrong root',r=>{r.rootReadyReturn.temporaryNoticeClearUsedRoot=false;},/SYNC_RETURN/],
 ['failed HRESULT',r=>{r.rootReadyReturn.mainCloseHr=-2147467259;},/SYNC_RETURN/],
 ['double Close',r=>{r.actualControllerCloseObservations[0].actualCloseCalls=2;},/NOTICE_CONTROLLER_RETURN/],
 ['wrong quit code',r=>{r.rootReadyReturn.quitCode=72;},/ROOT_EXIT_QUIT/],
 ['duplicate exit message',r=>{r.rootBrowserExchange.queuedExitMessages=2;},/ROOT_EXIT_MESSAGE_COUNT/],
 ['success reply belongs to a different request',r=>{r.rootBrowserExchange.receivedReplies[1].id=802;},/ROOT_EXIT_PAGE_REPLIES/],
 ['browser unowned',r=>{r.browserOwnership[0].inOwnedJob=false;},/EARLY_BROWSER_JOB_OWNERSHIP/],
 ['Job accounting omits an observed process',(_,l)=>{l.totalProcessesInJob=1;},/JOB_ACCOUNTING_CANNOT_COVER_OBSERVED_PROCESSES/],
 ['browser PID belongs to the worker',r=>{r.browserOwnership[0].pid=r.workerOwnership.pid;},/INVALID_OR_DUPLICATE_OWNED_BROWSER_PID/],
 ['browser birth predates the worker',r=>{r.browserOwnership[0].startFileTimeUtc=(BigInt(r.workerOwnership.startFileTimeUtc)-1n).toString();},/BROWSER_PREDATES_WORKER/],
 ['browser image lacks a volume',r=>{r.browserObservedImage=r.browserOwnership[0].image=image.slice(2);},/BROWSER_RUNTIME_IMAGE_MISMATCH/],
 ['zero was not observed before Job close',(_,l)=>{l.jobZeroBeforeClose=false;},/OBSERVED_JOB_ZERO_BEFORE_CLOSE_REQUIRED/],
 ['zero belongs to a different worker',(_,l)=>{l.workerStartFileTimeUtc='134400334548771393';},/EXACT_WORKER_BIRTH_REQUIRED/],
 ['forced termination',(_,l)=>{l.forcedTermination=true;},/FORCED_CLOSE/],
 ['resources remain',(_,l)=>{l.activeProcessesBeforeJobClose=1;},/OWNED_JOB_REMAINS_ACTIVE/],
 ['browser exit was not observed before cleanup',r=>{r.browserNaturalExitBeforeJobClose=false;},/NATURAL_BROWSER_EXIT_REQUIRED/],
]) test(`green case summary cannot override ${name}`,()=>{
 const args=receipts(); mutate(...args); assert.throws(()=>verifyRootExitRuntime(...args),code);
});
