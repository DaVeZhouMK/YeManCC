import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
import {build} from 'esbuild';
import {bindFanFixtureTemp,checkedFanFixtureOutput} from './fixtures/fan_bridge_clock_runner.mjs';
const project=path.resolve(import.meta.dirname,'..'),destination=process.argv[2];
if(process.argv.length>6)throw Error('Unexpected Fan startup arguments');
const out=destination===undefined?null:checkedFanFixtureOutput(destination);
bindFanFixtureTemp();
const bundle=await build({stdin:{contents:"export {fs,shell,app,http} from './src/bridge/api';export {setLogSink} from './src/bridge/ipc';export {NativeFanHostLauncher,resolveFanHostConfig,fanStartupIpcForSelfTest} from './src/bridge/fanHost';",resolveDir:project,sourcefile:'fan-startup-ipc-fixture-entry.ts'},bundle:true,metafile:true,write:false,format:'iife',globalName:'FanBoundary',platform:'browser',target:'es2022',define:{'import.meta.env':'{}'},plugins:[{name:'expose-private-startup-facade-only-in-test',setup(b){b.onLoad({filter:/[\\/]src[\\/]bridge[\\/](?:fanHost|api)\.ts$/},args=>{const base=process.argv[3];const source=base?path.join(base,path.basename(args.path)):args.path;let contents=fs.readFileSync(source,'utf8');if(path.basename(args.path)==='fanHost.ts')contents+='\nexport const fanStartupIpcForSelfTest={fs,app,shell,proc};\n';return {contents,loader:'ts',resolveDir:path.dirname(args.path)};});}}]});
const code=bundle.outputFiles[0].text;
const TOKEN='0123456789abcdef'.repeat(4),EXE='C:\\fixture\\fan-host\\YeManFanHost.exe',PID=10571;
const sharedProfileAiOnly=process.argv[4]==='--shared-profile-ai-only';
const sharedProfileOnly=process.argv[4]==='--shared-profile-only'||sharedProfileAiOnly;
if(process.argv[4]!==undefined&&!sharedProfileOnly)throw Error('Unknown exact startup selection');
// Optional actual Native self-query receipt for the same existing profile cases.
// The independent Win32 reference supplies health's expected parent; Native's
// original IPC result supplies the queried parent, including a real rejection.
const nativeSelfPath=process.argv[5];
if(nativeSelfPath&&process.argv[4]!=='--shared-profile-only')throw Error('Native self receipt requires exact shared-profile selection');
const nativeSelf=nativeSelfPath?JSON.parse(fs.readFileSync(nativeSelfPath,'utf8').replace(/^\uFEFF/,'')):null;
if(nativeSelf){assert.equal(nativeSelf.kind,'fan-native-self-identity-v1');assert.equal(nativeSelf.expectedSelf?.valid,true);assert(Number.isSafeInteger(nativeSelf.expectedSelf.pid)&&nativeSelf.expectedSelf.pid>4);assert.equal(nativeSelf.self?.pid,nativeSelf.expectedSelf.pid);assert.equal(typeof nativeSelf.self.valid,'boolean');}
const PARENT=nativeSelf?.expectedSelf??{valid:true,pid:1,path:'C:\\fixture\\YeManCC.exe',processCreated:'133001111111111110'};
function fixture(options={}){
 let now=0,id=0,listener;const timers=new Map(),calls=[],logs=[];let lateDroppedMessage;let drop=options.drop??null;let dropsRemaining=options.dropCount??Infinity,dropSeen=0;let authStatus=options.authStatus??200;let resident=options.resident!==false;
 const timer=(fn,delay)=>{const key=++id;timers.set(key,{fn,at:now+Math.max(0,Number(delay))});return key;};
 const clear=key=>timers.delete(key);
 const content=()=>options.content??TOKEN;
 const win=new EventTarget();win.setTimeout=timer;win.clearTimeout=clear;
 const deliver=(message,result,error)=>listener?.({data:error?{id:message.id,error}:{id:message.id,result}});
 const invoke=message=>{
  const {cmd,args={}}=message;calls.push({cmd,args});if(cmd==='shell.hidden'&&options.launchBeforeDrop)resident=true;if(cmd===drop&&(!options.dropPathSuffix||String(args.path).endsWith(options.dropPathSuffix))&&dropSeen++>=(options.dropAfter??0)&&dropsRemaining>0){dropsRemaining--;lateDroppedMessage=message;if(options.authStatusAfterDrop!==undefined)authStatus=options.authStatusAfterDrop;return;}
  if(cmd==='proc.findExact'&&options.inventoryMisses>0){--options.inventoryMisses;
   const miss=()=>deliver(message,null,'PROCESS_INVENTORY_UNAVAILABLE');
   if(options.inventoryDelay)timer(miss,options.inventoryDelay);else miss();return;}
  if(cmd===options.rejectCommand){deliver(message,null,options.nativeError??'inert native permission failure');return;}
  if(cmd==='app.prepareFormalFanSession'&&args.token!==undefined&&options.rejectPublication){deliver(message,null,'inert-session-publication-denied');return;}
  let result;
  if(cmd==='app.aiFanMockSession')result={schemaVersion:1,enabled:false};
  else if(cmd==='app.prepareFormalFanSession'||cmd==='app.dataDir')result='C:\\fixture-state';
  else if(cmd==='app.pid')result=options.parentPid??PARENT.pid;
  else if(cmd==='fs.exists')result=(String(args.path).toLowerCase().endsWith('yemanfanhost.exe')||String(args.path).endsWith('YeManFanHost.payload.json'))||args.path==='fixture'||(String(args.path).endsWith('YeManFanHost.session')&&content().length>0);
  else if(cmd==='fs.mkdir'||cmd==='fs.writeTextFileAtomic')result=options.atomicFalse?false:true;
  else if(cmd==='fs.readTextFile')result=String(args.path).endsWith('YeManFanHost.payload.json')?(options.manifestContent??JSON.stringify({files:[{path:'YeManFanHost.dll',sha256:'a'.repeat(64)}]})):content();
  else if(cmd==='fs.readTextRange'){const raw=String(args.path).endsWith('YeManFanHost.payload.json')?(options.manifestContent??JSON.stringify({files:[{path:'YeManFanHost.dll',sha256:'a'.repeat(64)}]})):content();result=options.rangeReply??{content:Buffer.from(raw).subarray(0,args.maxBytes).toString('utf8'),offset:0,size:Buffer.byteLength(raw)};}
  else if(cmd==='proc.findExact')result={found:resident,pid:resident?PID:0};
  else if(cmd==='process.terminateExact'&&options.closeRecovery){assert.equal(args.pid,PID);assert.equal(args.processCreated,'133001111111111111');assert.equal(args.path,EXE);resident=false;result={ok:true,matched:true,exited:true};}
  else if(cmd==='process.identity')result=args.pid===PARENT.pid?(nativeSelf?.self??PARENT):{valid:true,pid:PID,path:options.foreign?'C:\\\\foreign\\\\Other.exe':EXE,processCreated:'133001111111111111'};
  else if(cmd==='http.request'&&!resident){deliver(message,null,'connect ECONNREFUSED');return;}
  else if(cmd==='http.request'&&options.closeRecovery&&new URL(args.url).pathname==='/api/state'){
   const state=options.closeRecovery.states.shift()??{};result={status:200,body:JSON.stringify({ok:true,state}),headers:''};
  }
  else if(cmd==='http.request'&&options.closeRecovery&&new URL(args.url).pathname==='/api/close'){
   options.closeRecovery.onClose?.();result={status:200,body:JSON.stringify({ok:true,state:options.closeRecovery.closed}),headers:''};
  }
  else if(cmd==='http.request'){options.onResidentHttp?.(args);result={status:authStatus,body:JSON.stringify({ok:true,host:'YeManFanHost',protocolVersion:2,
    sharedPowerBusiness:options.noProfile?undefined:{profile:'native-f5-deadline-v1',hostPid:PID,hostProcessCreated:'133001111111111111',hostPath:EXE,hostAssemblySha256:'a'.repeat(64),hostAssemblyMvid:'00112233-4455-6677-8899-aabbccddeeff',parentPid:PARENT.pid,parentProcessCreated:PARENT.processCreated,parentPath:PARENT.path,...options.profileOverride},state:{state:'Ready'}}),headers:''};}
  else if(cmd==='shell.run')result={exitCode:0,stdout:' TCP 127.0.0.1:8765 0.0.0.0:0 LISTENING '+PID,stderr:''};
  else if(cmd==='shell.hidden'){resident=true;result={ok:true,pid:PID};}
  else if(cmd==='app.fanActivity'||cmd==='app.fanLifecycleEvidence')result=null;
  else{deliver(message,null,'unexpected command: '+cmd);return;}
  deliver(message,result);
 };
 win.chrome={webview:{postMessage:invoke,addEventListener:(_type,fn)=>{listener=fn;}}};
 const context=vm.createContext({window:win,document:Object.assign(new EventTarget(),{hidden:false,visibilityState:"visible",createElement:()=>({style:{},content:{}}),querySelector:()=>null}),console,Event,EventTarget,CustomEvent:class extends Event{constructor(type,init){super(type);this.detail=init?.detail}},setTimeout:timer,clearTimeout:clear,setInterval:timer,clearInterval:clear,TextEncoder,TextDecoder,URL,crypto:webcrypto,performance:{now:()=>now},structuredClone,queueMicrotask});
 vm.runInContext(code,context,{timeout:5000});const api=context.FanBoundary;api.setLogSink(e=>logs.push(e));
 async function flush(){for(let n=0;n<24;n++)await Promise.resolve();await new Promise(setImmediate);}
 async function advance(ms){const target=now+ms;await flush();for(let n=0;n<100;n++){const next=[...timers.entries()].filter(([,r])=>r.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn();await flush();}now=target;await flush();}
 function observe(promise){const state={status:'pending',value:null,error:null};void promise.then(value=>{state.status='fulfilled';state.value=value;},error=>{state.status='rejected';state.error=String(error)});return state;}
 return {api,calls,logs,timers,advance,flush,observe,deliverLateDenial:code=>{assert(lateDroppedMessage);deliver(lateDroppedMessage,null,code);lateDroppedMessage=undefined;},deliverHeldResult:value=>{assert(lateDroppedMessage);deliver(lateDroppedMessage,value);lateDroppedMessage=undefined;},setDrop:value=>drop=value,setResident:value=>resident=value};
}
const results=[];
async function check(name,run){if((sharedProfileAiOnly&&!name.startsWith('shared-profile-ai:'))||(sharedProfileOnly&&!sharedProfileAiOnly&&!name.startsWith('shared-profile:')))return;try{await run();results.push({name,ok:true});console.log('PASS '+name)}catch(error){results.push({name,ok:false,error:String(error)});console.log('FAIL '+name+': '+error)}}
const completedClose={state:'Stopped',openCalled:false,openEventsCalled:false,hardwareWrites:false,hardwareWritesEnabled:false,
 controlAccepting:false,hcCloseCleanupPending:false,hcVirtualCloseReturned:true,hcDeviceManagerStopCompleted:true};
for(const kind of ['previous-close-settles','previous-close-never-settles','revoked-on-close-reply','current-on-close-reply'])await check('resident close recovery: '+kind,async()=>{
 let current=true;
 const previous=kind.startsWith('previous-close-');
 const closeRecovery=previous?{states:[{...completedClose,hcCloseCleanupPending:true},{},{state:'Stopped',hcVirtualCloseReturned:false},
  ...(kind==='previous-close-settles'?[completedClose]:[])]}:{states:[{state:'FaultLocked'}],closed:completedClose,onClose:()=>{current=kind==='current-on-close-reply';}};
 const f=fixture({closeRecovery}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.sessionToken=TOKEN;
 const p=f.observe(launcher.recoverPreviousHostBeforePayloadMutation(config,()=>{if(!current)throw Error('public suspend superseded old Host recovery');}));
 await f.advance(19000);
 const routes=f.calls.filter(c=>c.cmd==='http.request').map(c=>new URL(c.args.url).pathname);
 assert.equal(routes.filter(r=>r==='/api/close').length,Number(!previous),'no duplicate Close after observing the previous owner');
 assert.equal(routes.filter(r=>r==='/api/shutdown').length,Number(kind==='current-on-close-reply'),
  'only the current request that submitted Close can send shutdown');
 assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)));
 const settles=kind==='previous-close-settles'||kind==='current-on-close-reply';
 assert.equal(p.status,settles?'fulfilled':'rejected',p.error??'resident Close did not settle');
 assert.equal(f.calls.filter(c=>c.cmd==='process.terminateExact').length,Number(settles),'exact retirement requires a complete Close');
 if(kind==='previous-close-settles')assert.equal(routes.filter(r=>r==='/api/state').length,4);
 if(kind==='previous-close-never-settles'){
  assert(routes.filter(r=>r==='/api/state').length>3,'partial receipts never end an in-flight Close wait');
  assert.match(p.error,/HC Close.*资源清理在等待窗口内未完成/);
 }
 assert.equal(f.timers.size,0);
});
for(const boundary of ['before-close','before-shutdown','before-exact-exit'])await check('resident close recovery revalidates sidecar '+boundary,async()=>{
 const options={closeRecovery:{states:[{state:'FaultLocked'}],closed:completedClose}};
 const f=fixture(options), launcher=new f.api.NativeFanHostLauncher(), config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.sessionToken=TOKEN;config.sessionTokenPath='C:\\fixture-state\\YeManFanHost.session';
 if(boundary==='before-close')options.onResidentHttp=args=>{if(new URL(args.url).pathname==='/health')options.content='';};
 if(boundary==='before-shutdown')options.closeRecovery.onClose=()=>{options.content='f'.repeat(64);};
 if(boundary==='before-exact-exit')options.onResidentHttp=args=>{if(new URL(args.url).pathname==='/api/shutdown')options.content='f'.repeat(64);};
 const p=f.observe(launcher.recoverPreviousHostBeforePayloadMutation(config));
 await f.advance(19000);
 assert.equal(p.status,'rejected','retired sidecar still authorized resident recovery');
 assert.match(p.error,/FAN_SESSION_RECOVERY_UNCONFIRMED/);
 const routes=f.calls.filter(c=>c.cmd==='http.request').map(c=>new URL(c.args.url).pathname);
 assert.equal(routes.filter(r=>r==='/api/close').length,Number(boundary!=='before-close'));
 assert.equal(routes.filter(r=>r==='/api/shutdown').length,Number(boundary==='before-exact-exit'));
 assert(!f.calls.some(c=>c.cmd.startsWith('process.terminate')||c.cmd==='shell.hidden'||c.cmd==='app.prepareFormalFanSession'));
 assert.equal(f.timers.size,0);
});
for(const [command,deadline] of [['fs.exists',5000],['app.prepareFormalFanSession',5000]])await check('actual launcher retires missing '+command+' reply and next authenticated resident retry succeeds',async()=>{
 const f=fixture({drop:command,resident:false});const launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 const pending=f.observe(launcher.start(config));await f.flush();assert(f.calls.some(c=>c.cmd===command),'fault injection reached actual launcher');await f.advance(deadline+1);assert.equal(pending.status,'rejected','startup remained pending after its deadline');assert.match(pending.error,/IPC command timed out/);assert.equal(f.timers.size,0);assert(!f.calls.some(c=>c.cmd==='shell.hidden'),'missing prerequisite cannot launch');
 f.setDrop(null);f.setResident(true);const next=f.observe(launcher.start(config));for(let n=0;n<200&&next.status==='pending';n++)await f.flush();assert.equal(next.status,'fulfilled',next.error??'manual retry pending');assert.equal(next.value.adopted,true);assert.equal(next.value.pid,PID);assert(!f.calls.some(c=>c.cmd==='shell.hidden'),'authenticated resident is adopted once without duplicate launch');
});
await check('early file timeout cannot adopt with only a previous credential',async()=>{
 const f=fixture({drop:'fs.exists'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 const p=f.observe(launcher.start(config));await f.advance(5001);assert.equal(p.status,'rejected');assert.match(p.error,/IPC command timed out: fs\.exists/);
 assert(!config.confirmationToken);assert.deepEqual(f.calls.map(c=>c.cmd),['app.aiFanMockSession','fs.exists']);assert.equal(f.timers.size,0);
});
for(const drift of ['changed-before-probe','missing-before-probe','changed-during-probe','path-changed'])await check('lost launch acknowledgement rejects stale credential '+drift,async()=>{
 const options={resident:false,drop:'shell.hidden',launchBeforeDrop:true};
 const f=fixture(options), launcher=new f.api.NativeFanHostLauncher(), config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';
 let deployments=0;launcher.ensureFanHostDeployment=async()=>{deployments++};
 const p=f.observe(launcher.start(config));
 for(let n=0;n<200&&!f.calls.some(c=>c.cmd==='shell.hidden');n++)await f.flush();
 assert.equal(f.calls.filter(c=>c.cmd==='shell.hidden').length,1,'actual launch reached');
 const cut=f.calls.length;
 if(drift==='changed-before-probe')options.content='f'.repeat(64);
 if(drift==='missing-before-probe')options.content='';
 if(drift==='changed-during-probe')options.onResidentHttp=()=>{options.content='f'.repeat(64);};
 if(drift==='path-changed')config.sessionTokenPath='C:\\fixture-other\\YeManFanHost.session';
 await f.advance(15001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 const recovery=f.calls.slice(cut);
 assert.equal(p.status,'rejected','unexpected adoption with stale credential');
 assert.match(p.error,/IPC command timed out: shell\.hidden/);
 assert.equal(config.confirmationToken,'','failed startup exposes no confirmed token');
 assert.equal(deployments,1);
 assert.equal(recovery.some(c=>c.cmd==='http.request'),drift==='changed-during-probe');
 assert(!recovery.some(c=>c.cmd==='shell.hidden'||c.cmd==='app.prepareFormalFanSession'||c.cmd==='fs.writeTextFileAtomic'||c.cmd.startsWith('process.terminate')));
 assert(recovery.filter(c=>c.cmd==='http.request').every(c=>(c.args.method??'GET')==='GET'));
 if(drift==='path-changed')assert(!recovery.some(c=>String(c.args.path).includes('fixture-other')));
 assert.equal(f.timers.size,0);
});
for(const drift of ['replaced','missing','malformed','config-token','config-path'])await check('normal warm adoption rejects changed sidecar '+drift,async()=>{
 const options={};
 const f=fixture(options), launcher=new f.api.NativeFanHostLauncher(), config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';
 const phases=[];let deployments=0;launcher.ensureFanHostDeployment=async()=>{deployments++};
 options.onResidentHttp=()=>{
  if(phases.length)return;
  phases.push('credential-changed-during-authenticated-read');
  if(drift==='replaced')options.content='f'.repeat(64);
  if(drift==='missing')options.content='';
  if(drift==='malformed')options.content='invalid';
  if(drift==='config-token')config.sessionToken='f'.repeat(64);
  if(drift==='config-path')config.sessionTokenPath='C:\\fixture-other\\YeManFanHost.session';
 };
 const p=f.observe(launcher.start(config));
 for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 assert.deepEqual(phases,['credential-changed-during-authenticated-read']);
 assert.equal(p.status,'rejected','normal path confirmed a retired credential');
 assert.match(p.error,/FAN_SESSION_ADOPTION_UNCONFIRMED/);
 assert.equal(config.confirmationToken,'');
 assert.equal(deployments,0);
 assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||c.cmd.startsWith('process.terminate')||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)));
 assert(f.calls.filter(c=>c.cmd==='http.request').every(c=>(c.args.method??'GET')==='GET'));
 assert(!f.calls.some(c=>String(c.args.path).includes('fixture-other')));
 assert.equal(f.timers.size,0);
});
await check('lost launch acknowledgement adopts the one already-created exact-image owner in the same click',async()=>{
 const f=fixture({resident:false,drop:'shell.hidden',launchBeforeDrop:true}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deploymentGateCalls=0;launcher.ensureFanHostDeployment=async()=>{deploymentGateCalls++}; // Only deployment metadata is a declared substitute in this launch-handoff case.
 const p=f.observe(launcher.start(config));for(let n=0;n<200&&!f.calls.some(c=>c.cmd==='shell.hidden');n++)await f.flush();assert.equal(f.calls.filter(c=>c.cmd==='shell.hidden').length,1,'actual launch point reached');await f.advance(15001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();assert.equal(p.status,'fulfilled',p.error??'lost launch result stranded current owner');assert.equal(p.value.adopted,true);assert.equal(deploymentGateCalls,1);assert.equal(f.calls.filter(c=>c.cmd==='shell.hidden').length,1,'never replay unknown launch');assert(!f.calls.some(c=>c.cmd.startsWith('process.terminate')));
});
for(const [dropCount,deadline,expected] of [[1,5000,'fulfilled'],[Infinity,15000,'rejected']])await check('cold launch identity timeout count='+String(dropCount)+' reconciles one current owner without another click or launch',async()=>{
 const f=fixture({resident:false,drop:'process.identity',dropCount,launchBeforeDrop:true}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deploymentGateCalls=0;launcher.ensureFanHostDeployment=async()=>{deploymentGateCalls++}; // Same declared metadata-only substitute as the lost-launch case.
 const p=f.observe(launcher.start(config));for(let n=0;n<200&&!f.calls.some(c=>c.cmd==='process.identity');n++)await f.flush();assert.equal(f.calls.filter(c=>c.cmd==='shell.hidden').length,1);assert(f.calls.some(c=>c.cmd==='process.identity'),'capture fault reached');await f.advance(deadline+1);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();assert.equal(p.status,expected,p.error??'identity observation never settled');assert.equal(deploymentGateCalls,1);assert.equal(f.calls.filter(c=>c.cmd==='shell.hidden').length,1,'identity timeout cannot duplicate launch');assert(!f.calls.some(c=>c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
 if(expected==='fulfilled'){assert.equal(p.value.adopted,true);assert.equal(p.value.pid,PID);assert.equal(p.value.processCreated,'133001111111111111');assert(f.calls.filter(c=>c.cmd==='http.request').every(c=>(c.args.method??'GET')==='GET'),'reconciliation stays read-only');}
 else {assert.match(p.error,/IPC command timed out: process.identity/);assert.equal(f.calls.filter(c=>c.cmd==='process.identity').length,3,'one initial capture and at most the two existing adoption identity reads');}
});
await check('small UTF8 file is complete and uses the bounded native range command once',async()=>{const text='风扇ROG🌬️';const f=fixture({content:text});const p=f.observe(f.api.fanStartupIpcForSelfTest.fs.readTextFile('fixture',4096,{timeoutMs:5000,bounded:true}));await f.flush();assert.equal(p.status,'fulfilled');assert.equal(p.value,text);assert.equal(f.calls.length,1);assert.equal(f.calls[0].cmd,'fs.readTextRange');assert.equal(f.calls[0].args.maxBytes,4096);assert.equal(f.timers.size,0);});
await check('oversized sidecar is rejected instead of transferring the full file or consuming a prefix',async()=>{const f=fixture({content:'x'.repeat(8192)});const p=f.observe(f.api.fanStartupIpcForSelfTest.fs.readTextFile('fixture',4096,{timeoutMs:5000,bounded:true}));await f.flush();assert.equal(p.status,'rejected');assert.match(p.error,/FILE_READ_LIMIT_EXCEEDED/);assert.equal(f.calls.length,1);assert.equal(f.calls[0].cmd,'fs.readTextRange');});
for(const reply of [{content:'x',offset:0,size:2},{content:'x',offset:1,size:1},{content:'x',offset:0,size:-1},{content:7,offset:0,size:1}])await check('incomplete/malformed range receipt cannot become a whole file '+JSON.stringify(reply),async()=>{const f=fixture({rangeReply:reply});const p=f.observe(f.api.fanStartupIpcForSelfTest.fs.readTextFile('fixture',4096,{timeoutMs:5000,bounded:true}));await f.flush();assert.equal(p.status,'rejected');assert.match(p.error,/FILE_READ_RECEIPT_INVALID/);});
for(const [command,run] of [['fs.readTextRange',f=>f.api.fanStartupIpcForSelfTest.fs.readTextFile('fixture',4096,{timeoutMs:5000,bounded:true})],['app.dataDir',f=>f.api.fanStartupIpcForSelfTest.app.dataDir(5000)],['app.pid',f=>f.api.fanStartupIpcForSelfTest.app.pid(5000)]])await check('read-only '+command+' expires without false success or implicit retry',async()=>{const f=fixture({drop:command});const p=f.observe(run(f));await f.advance(5001);assert.equal(p.status,'rejected');assert.match(p.error,/IPC command timed out/);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);});
for(const [command,run] of [['fs.writeTextFileAtomic',f=>f.api.fanStartupIpcForSelfTest.fs.writeTextFileAtomic('fixture',TOKEN,15000)],['shell.hidden',f=>f.api.fanStartupIpcForSelfTest.shell.hidden(EXE,[],15000)]])await check('unknown '+command+' outcome expires once without replaying mutation',async()=>{const f=fixture({drop:command});const p=f.observe(run(f));await f.advance(15001);assert.equal(p.status,'rejected');assert.match(p.error,/IPC command timed out/);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);});
for(const [command,deadline,run] of [['process.identity',5000,f=>f.api.fanStartupIpcForSelfTest.proc.identity(PID)],['process.terminateExact',15000,f=>f.api.fanStartupIpcForSelfTest.proc.terminateExact(PID,'133001111111111111',EXE)],['process.terminateTree',15000,f=>f.api.fanStartupIpcForSelfTest.proc.terminateTree(PID)]])await check('missing '+command+' receipt is bounded, never proof of exit or identity',async()=>{const f=fixture({drop:command}),p=f.observe(run(f));await f.advance(deadline+1);assert.equal(p.status,'rejected');assert.match(p.error,/IPC command timed out/);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);});
// Unlike the historical directory lookup, this receipt admits the current ACL.
await check('Fan prepare timeout with delayed foreign-owner denial cannot adopt through a cached token',async()=>{
 const f=fixture({drop:'app.prepareFormalFanSession'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 const p=f.observe(launcher.start(config));await f.advance(5001);
 const settled=p.status,reason=p.error,count=f.calls.length;
 f.deliverLateDenial('FAN_SESSION_ACL_FOREIGN_OWNER');await f.advance(5001);
 assert.equal(settled,'rejected');assert.match(reason,/IPC command timed out: app\.prepareFormalFanSession/);assert(!config.confirmationToken);
 assert.equal(f.calls.filter(c=>c.cmd==='app.prepareFormalFanSession').length,1);
 assert(!f.calls.some(c=>c.cmd==='http.request'||c.cmd==='proc.findExact'||c.cmd==='process.identity'||c.cmd==='shell.hidden'||c.cmd.startsWith('process.terminate')||/YeManFanHost\.session$/i.test(c.args.path??'')));
 assert.equal(f.calls.length,count);assert.equal(p.status,'rejected');assert.equal(f.timers.size,0);
});
await check('sidecar existence timeout after successful prepare still cannot use the previous credential',async()=>{
 const f=fixture({drop:'fs.exists',dropPathSuffix:'YeManFanHost.session'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 const p=f.observe(launcher.start(config));await f.advance(5001);assert.equal(p.status,'rejected');assert.match(p.error,/IPC command timed out: fs\.exists/);
 assert.equal(f.calls.filter(c=>c.cmd==='app.prepareFormalFanSession').length,1);assert.equal(f.calls.filter(c=>c.cmd==='fs.exists'&&c.args.path?.endsWith('YeManFanHost.session')).length,1);
 assert(!f.calls.some(c=>c.cmd==='http.request'||c.cmd==='shell.hidden'||c.cmd==='proc.findExact'));assert(!config.confirmationToken);assert.equal(f.timers.size,0);
});
for(const token of [undefined,'invalid-session-token'])await check('Fan directory timeout with '+(token?'invalid':'missing')+' credential performs no recovery request',async()=>{
 const f=fixture({drop:'app.prepareFormalFanSession'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=token;const p=f.observe(launcher.start(config));await f.advance(5001);await f.flush();assert.equal(p.status,'rejected');assert(!f.calls.some(c=>c.cmd==='http.request'||c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
});
await check('explicit Fan state-directory error stays rejected without treating it as a lost reply',async()=>{
 const f=fixture({rejectCommand:'app.prepareFormalFanSession',nativeError:'inert-directory-access-denied'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;const p=f.observe(launcher.start(config));await f.flush();assert.equal(p.status,'rejected');assert.match(p.error,/inert-directory-access-denied/);assert(!f.calls.some(c=>c.cmd==='http.request'||c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)));assert.equal(f.timers.size,0);
});
await check('field foreign-owner prepare denial blocks the warm path until explicit retry',async()=>{
 const options={rejectCommand:'app.prepareFormalFanSession',nativeError:'FAN_SESSION_ACL_FOREIGN_OWNER'};
 const f=fixture(options),stages=[],launcher=new f.api.NativeFanHostLauncher(stage=>stages.push(stage));
 const config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deployments=0;launcher.ensureFanHostDeployment=async()=>{deployments++};
 const prepare=c=>c.cmd==='app.prepareFormalFanSession';
 const sessionIo=c=>typeof c.args.path==='string'&&/YeManFanHost\.session$/i.test(c.args.path);
 const writeOrLaunch=c=>c.cmd==='shell.hidden'||c.cmd==='fs.mkdir'||c.cmd==='fs.writeTextFileAtomic'||c.cmd.startsWith('process.terminate')||(prepare(c)&&c.args.token!==undefined);
 const attempt=f.observe(launcher.start(config));await f.flush();
 assert.equal(attempt.status,'rejected');assert.match(attempt.error,/FAN_SESSION_ACL_FOREIGN_OWNER/);
 assert.deepEqual(stages,['launcher-enter','host-executable-found','runtime-manifest-resolved']);
 assert.equal(f.calls.filter(prepare).length,1);assert.equal(f.calls.at(-1).cmd,'app.prepareFormalFanSession');
 assert(!config.confirmationToken);assert(!f.calls.some(c=>sessionIo(c)||writeOrLaunch(c)||c.cmd==='http.request'||c.cmd==='proc.findExact'));assert.equal(deployments,0);
 const deniedCallCount=f.calls.length;await f.advance(5001);await f.flush();
 assert.equal(f.calls.length,deniedCallCount,'explicit ACL denial must not schedule automatic retry');assert.equal(f.timers.size,0);
 // Change only the synthetic reply, then make a separate explicit request.
 delete options.rejectCommand;
 const retry=f.observe(launcher.start(config));for(let n=0;n<220&&retry.status==='pending';n++)await f.flush();
 assert.equal(retry.status,'fulfilled',retry.error??'explicit retry still pending');assert.equal(retry.value.adopted,true);assert.equal(retry.value.pid,PID);
 assert.equal(config.confirmationToken,TOKEN);assert.equal(f.calls.filter(prepare).length,2);
 const retryCalls=f.calls.slice(deniedCallCount);const prepared=retryCalls.findIndex(prepare),read=retryCalls.findIndex(sessionIo),auth=retryCalls.findIndex(c=>c.cmd==='http.request');
 assert(prepared>=0&&read>prepared&&auth>read,'retry must prepare, reread credentials, then check the resident');
 assert(!retryCalls.some(writeOrLaunch));assert(retryCalls.filter(c=>c.cmd==='http.request').every(c=>(c.args.method??'GET')==='GET'));
 assert.equal(deployments,0);assert.equal(f.timers.size,0);
});
await check('unknown AI-mode capability cannot use the real Fan directory timeout rescue',async()=>{
 const f=fixture({drop:'app.aiFanMockSession'}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;const p=f.observe(launcher.start(config));await f.advance(5001);await f.flush();assert.equal(p.status,'rejected');assert(!f.calls.some(c=>c.cmd==='app.prepareFormalFanSession'||c.cmd==='http.request'||c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)));assert.equal(f.timers.size,0);
});
// FAN1286: no-reply process discovery cannot authorize payload mutation or token rotation.
async function reachProcessLookup(f,count=1){for(let n=0;n<200&&f.calls.filter(c=>c.cmd==='proc.findExact').length<count;n++)await f.flush();assert(f.calls.filter(c=>c.cmd==='proc.findExact').length>=count,'fixture did not reach its process-query fault before advancing time');}
for(const scenario of ['temporary','persistent','canceled','resident'])await check('inventory startup bounded observation: '+scenario,async()=>{
 const f=fixture({inventoryMisses:scenario==='persistent'?9:1,authStatus:503,resident:true});
 const launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let retired=false,deploy=0,recovered=0;
 launcher.ensureFanHostDeployment=async()=>{deploy++;throw Error('fixture-deployment-boundary')};
 launcher.recoverPreviousHost=async()=>{recovered++;throw Error('fixture-resident-boundary')};
 const p=f.observe(launcher.start(config,()=>{if(retired)throw Error('fixture-retired')}));
 await reachProcessLookup(f);await f.flush();assert.equal(deploy,0);assert.equal(recovered,0);
 if(scenario==='canceled')retired=true;
 f.setResident(scenario==='resident');
 await f.advance(500);await f.flush();
 const reads=f.calls.filter(c=>c.cmd==='proc.findExact');
 // After an explicit absence the pre-existing second adoption check
 // sees connection refusal and performs its own independent lookup.
 assert.equal(reads.length,scenario==='canceled'?1:scenario==='resident'?2:3);
 if(scenario==='temporary'){
  const order=f.calls.filter(c=>c.cmd==='proc.findExact'||c.cmd==='http.request').map(c=>c.cmd);
  assert.deepEqual(order.slice(-4),['proc.findExact','proc.findExact','http.request','proc.findExact']);
 }
 assert(reads.every(c=>c.args.path===EXE));assert.equal(deploy,Number(scenario==='temporary'));
 assert.equal(recovered,Number(scenario==='resident'));assert.equal(p.status,'rejected');
 if(scenario==='persistent')assert.match(p.error,/PROCESS_INVENTORY_UNAVAILABLE/);
 if(scenario==='canceled')assert.match(p.error,/fixture-retired/);
 assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));
 assert.equal(f.timers.size,0);
});
for(const [scenario,delay,expectedReads] of [['late',2952,2],['late-retired',2952,1],['late-persistent',900,2],['limit',4000,1],['near-limit',3970,1]]){
 await check('inventory late reply: '+scenario,async()=>{
  const f=fixture({inventoryMisses:scenario==='late-persistent'?3:1,inventoryDelay:delay,authStatus:503,resident:true});
  const launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
  config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
  let retired=false,recovered=0,deploy=0;
  launcher.ensureFanHostDeployment=async()=>{deploy++;throw Error('unexpected deployment')};
  launcher.recoverPreviousHost=async()=>{recovered++;throw Error('resident boundary')};
  const p=f.observe(launcher.start(config,()=>{if(retired)throw Error('fixture-retired')}));
  await reachProcessLookup(f);await f.advance(delay);
  if(scenario==='late-retired')retired=true;
  await f.advance(1200);await f.flush();
  const reads=f.calls.filter(c=>c.cmd==='proc.findExact');
  assert.equal(reads.length,expectedReads);assert(reads.every(c=>c.args.path===EXE));
  assert.equal(recovered,Number(scenario==='late'));assert.equal(deploy,0);assert.equal(p.status,'rejected');
  assert.match(p.error,scenario==='late'?/resident boundary/:scenario==='late-retired'?/fixture-retired/:/PROCESS_INVENTORY_UNAVAILABLE/);
  assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));
  assert.equal(f.timers.size,0);
 });
}
await check('unknown exact-process query blocks deployment before any absent-owner inference',async()=>{
 const f=fixture({drop:'proc.findExact',authStatus:503}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++}; // Only observe entry to deployment; never execute installer I/O.
 const p=f.observe(launcher.start(config));await reachProcessLookup(f);await f.advance(5001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 assert.equal(deployment,0,'unknown resident lookup reached payload deployment');assert.equal(p.status,'rejected');assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
});
await check('unknown process query still permits same-click authenticated exact-image reattachment',async()=>{
 const f=fixture({drop:'proc.findExact',authStatus:503,authStatusAfterDrop:200}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken='f'.repeat(64);
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++};const p=f.observe(launcher.start(config));await reachProcessLookup(f);await f.advance(5001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 assert.equal(p.status,'fulfilled',p.error??'lost authenticated resident');assert.equal(p.value.pid,PID);assert.equal(p.value.adopted,true);assert.equal(deployment,0);assert.equal(config.confirmationToken,TOKEN);assert(f.calls.filter(c=>c.cmd==='http.request').every(c=>c.args.headers['X-YeMan-Fan-Session']===TOKEN));assert(f.calls.some(c=>c.cmd==='process.identity'));assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
});
for(const options of [{authStatus:401},{authStatus:503,authStatusAfterDrop:403},{foreign:true,authStatus:503,authStatusAfterDrop:200},{resident:false,authStatus:503}])await check('unknown process query never reattaches an unverified owner '+JSON.stringify(options),async()=>{
 const f=fixture({drop:'proc.findExact',...options}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++};const p=f.observe(launcher.start(config));await reachProcessLookup(f);await f.advance(16001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 assert.equal(deployment,0,'unresolved query reached deployment');assert.equal(p.status,'rejected');assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));if(options.foreign)assert.equal(f.calls.filter(c=>c.cmd==='proc.findExact').length,1,'definite foreign identity must not request another process lookup');assert.equal(f.timers.size,0);
});
for(const scenario of ['persistent','resident','retired','path-changed','late-path','absent'])await check('inventory before credential rotation: '+scenario,async()=>{
 const options={resident:false,content:'',rejectPublication:true};
 const f=fixture(options),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=undefined;
 let deployments=0;
 const reads=()=>f.calls.filter(c=>c.cmd==='proc.findExact');
 const publications=()=>f.calls.filter(c=>c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined);
 launcher.ensureFanHostDeployment=async()=>{deployments++;options.inventoryMisses=scenario==='persistent'?9:1;};
 const p=f.observe(launcher.start(config,()=>{
  if(scenario==='retired'&&reads().length===2)throw Error('rotation-retired');
  if(scenario==='late-path'&&reads().length===3)config.hostExecutable+='-changed';
 }));
 await reachProcessLookup(f,2);await f.advance(59);
 assert.equal(deployments,1);assert.equal(reads().length,2);assert.equal(publications().length,0);
 if(scenario==='resident')f.setResident(true);
 if(scenario==='path-changed')config.hostExecutable+='-changed';
 await f.advance(180);
 const early=['retired','path-changed'].includes(scenario);
 assert.equal(reads().length,early?2:3);
 if(scenario==='persistent')assert.equal(publications().length,0);
 await f.advance(1);await f.flush();
 assert.equal(reads().length,early?2:scenario==='persistent'?4:3);
 assert(reads().every(c=>c.args.path===EXE));assert.equal(deployments,1);
 assert.equal(p.status,'rejected');assert.equal(publications().length,Number(scenario==='absent'));
 if(scenario==='retired')assert.match(p.error,/rotation-retired/);
 if(scenario==='late-path')assert.match(p.error,/FAN_STARTUP_TARGET_CHANGED/);
 if(scenario==='persistent'||scenario==='path-changed')assert.match(p.error,/PROCESS_INVENTORY_UNAVAILABLE/);
 if(scenario==='resident')assert.match(p.error,/pid=10571/);
 assert.equal(config.sessionToken??'','');
 assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||c.cmd.startsWith('process.terminate')));
 assert.equal(f.timers.size,0);
});
await check('unknown second resident query cannot rotate a previously missing credential',async()=>{
 const f=fixture({drop:'proc.findExact',dropAfter:1,resident:false,content:''}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=undefined;
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++};const p=f.observe(launcher.start(config));await reachProcessLookup(f,2);await f.advance(5001);for(let n=0;n<200&&p.status==='pending';n++)await f.flush();
 assert.equal(p.status,'rejected');assert.equal(deployment,1,'first explicit absent reply may enter deployment');assert.equal(f.calls.filter(c=>c.cmd==='proc.findExact').length,2);assert.equal(config.sessionToken??'','','unknown process query minted a new token');assert(!f.calls.some(c=>c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd==='shell.hidden'||c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
});
await check('explicit process-query error stays unknown rather than absent and never deploys',async()=>{
 const f=fixture({rejectCommand:'proc.findExact',nativeError:'inert-process-query-access-denied',authStatus:503}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++};const p=f.observe(launcher.start(config));await reachProcessLookup(f);await f.flush();assert.equal(deployment,0);assert.equal(p.status,'rejected');assert(!f.calls.some(c=>c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic'||(c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||c.cmd.startsWith('process.terminate')));assert.equal(f.timers.size,0);
});
await check('explicit formal credential publication refusal cannot launch or fall back to a generic write',async()=>{
 const f=fixture({rejectPublication:true,resident:false,content:''}),launcher=new f.api.NativeFanHostLauncher();
 const hostDirectory=path.win32.dirname(EXE),config=f.api.resolveFanHostConfig(path.win32.dirname(hostDirectory));
 config.hostExecutable=EXE;config.hostDirectory=hostDirectory;
 let deployment=0;launcher.ensureFanHostDeployment=async()=>{deployment++};
 const p=f.observe(launcher.start(config));await f.advance(16000);
 assert.equal(p.status,'rejected');assert.match(p.error,/inert-session-publication-denied/);assert.equal(deployment,1);
 assert.deepEqual(f.calls.filter(c=>c.cmd==='app.prepareFormalFanSession').map(c=>c.args.token!==undefined),[false,true]);
 assert.equal(config.sessionToken,'');assert(!config.confirmationToken);
 assert(!f.calls.some(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='shell.hidden'||c.cmd.startsWith('process.terminate')||c.cmd==='http.request'));
 assert.equal(f.timers.size,0);
});
await check('atomic false acknowledgement still rejects and is never accepted as a completed write',async()=>{const f=fixture({atomicFalse:true});const p=f.observe(f.api.fanStartupIpcForSelfTest.fs.writeTextFileAtomic('fixture',TOKEN,15000));await f.flush();assert.equal(p.status,'rejected');assert.match(p.error,/原子写入失败/);});
await check('unrelated callers keep the existing default wait and whole-file command',async()=>{const f=fixture({drop:'fs.exists'});const p=f.observe(f.api.fs.exists('fixture'));await f.advance(50001);assert.equal(p.status,'pending');assert.equal(f.timers.size,0);const other=fixture({content:'abc'}),q=other.observe(other.api.fs.readTextFile('fixture',4096));await other.flush();assert.equal(q.status,'fulfilled');assert.equal(other.calls[0].cmd,'fs.readTextFile');});

// The original startup consumer and native port; only this exact new boundary selection.
await check('fan credential IPC reaches transport but not the diagnostic sink',async()=>{
 const f=fixture();
 await f.api.app.prepareFormalFanSession(TOKEN);
 const body=await f.api.fs.readTextFile('C:\\fixture-state\\YeManFanHost.session',4096);
 await f.api.shell.hidden(EXE,['--confirm',TOKEN]);
 await f.api.http.request('http://localhost:8765/api/state',{headers:{'X-YeMan-Fan-Session':TOKEN}});
 assert.equal(body,TOKEN);
 assert.equal(f.calls[0].args.token,TOKEN);
 assert.equal(f.calls[2].args.args[1],TOKEN);
 assert.equal(f.calls[3].args.headers['X-YeMan-Fan-Session'],TOKEN);
 assert.equal(f.logs.length,4);
 assert(f.logs.every(l=>l.args==='[fan session credential redacted]'));
 assert(!JSON.stringify(f.logs).includes(TOKEN));
 const failure=fixture({rejectCommand:'app.prepareFormalFanSession',nativeError:'test '+TOKEN});
 await assert.rejects(failure.api.app.prepareFormalFanSession(TOKEN));
 assert(!JSON.stringify(failure.logs).includes(TOKEN));
});
async function sharedStart(options={},cold=false){
 const f=fixture({...options,resident:cold?false:options.resident}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';config.sessionToken=TOKEN;
 let deployments=0;launcher.ensureFanHostDeployment=async()=>{deployments++};
 const p=f.observe(launcher.start(config));for(let n=0;n<220&&p.status==='pending';n++)await f.flush();
 // A real self-query refusal reaches the launcher's existing exact-child cleanup.
 // Settle its original 4s observation window before checking the startup result.
 if(nativeSelf&&cold&&p.status==='pending')await f.advance(4001);
 return {f,p,deployments};
}
await check('shared-profile: cold launch fixes profile and real PID in original hidden argv',async()=>{
 const {f,p}=await sharedStart({},true);assert.equal(p.status,'fulfilled',p.error??'cold start pending');
 const launches=f.calls.filter(x=>x.cmd==='shell.hidden');assert.equal(launches.length,1);
 const argv=launches[0].args.args;assert(Array.isArray(argv),'original shell args missing');
 assert.equal(argv[argv.indexOf('--parent-pid')+1],String(PARENT.pid));
 assert.equal(argv[argv.indexOf('--shared-power-business-profile')+1],'native-f5-deadline-v1');
 assert(!argv.includes('--parent-process'));assert.equal(f.timers.size,0);
});
for(const drift of ['missing','replaced','path','token'])await check('shared-profile: spawn cannot borrow changed credential '+drift,async()=>{
 const options={resident:false};
 const f=fixture(options), launcher=new f.api.NativeFanHostLauncher(), config=f.api.resolveFanHostConfig('C:\\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';
 let deployments=0, spawnChecks=0;launcher.ensureFanHostDeployment=async()=>{deployments++};
 const p=f.observe(launcher.start(config,async stage=>{
  if(stage!=='spawn')return;
  ++spawnChecks;await Promise.resolve();
  if(drift==='missing')options.content='';
  if(drift==='replaced')options.content='f'.repeat(64);
  if(drift==='token')config.sessionToken='f'.repeat(64);
  if(drift==='path')config.sessionTokenPath='C:\\fixture-other\\YeManFanHost.session';
 }));
 for(let n=0;n<220&&p.status==='pending';n++)await f.flush();
 assert.equal(spawnChecks,1);assert.equal(deployments,1);
 assert(!f.calls.some(x=>x.cmd==='shell.hidden'),'spawn dispatched with retired sidecar');
 assert.equal(p.status,'rejected');assert.match(p.error,/FAN_SESSION_SPAWN_UNCONFIRMED/);
 assert.equal(config.confirmationToken,'');
 assert(!f.calls.some(c=>c.cmd.startsWith('process.terminate')||c.cmd==='fs.writeTextFileAtomic'||
   (c.cmd==='app.prepareFormalFanSession'&&c.args.token!==undefined)||String(c.args.path).includes('fixture-other')));
 assert.equal(f.timers.size,0);
});
for(const fault of ['late-after-timeout','revoked-while-reading','partial-range'])await check('shared-profile: final credential read stays fail-closed '+fault,async()=>{
 const f=fixture({resident:false,dropCount:1}), config=f.api.resolveFanHostConfig('C:\\fixture');
 const launcher=new f.api.NativeFanHostLauncher();launcher.ensureFanHostDeployment=async()=>{};
 config.hostExecutable=EXE;config.hostDirectory='C:\\fixture\\fan-host';
 let current=true, afterGate=-1;
 const p=f.observe(launcher.start(config,stage=>{
  if(!current)throw Error('inert current request revoked during sidecar read');
  if(stage==='spawn'){afterGate=f.calls.length;f.setDrop('fs.readTextRange');}
 }));
 for(let n=0;n<220&&!f.calls.slice(Math.max(0,afterGate)).some(c=>afterGate>=0&&c.cmd==='fs.readTextRange');n++)await f.flush();
 assert(afterGate>=0,'spawn gate not reached');
 const reads=()=>f.calls.slice(afterGate).filter(c=>c.cmd==='fs.readTextRange');
 assert.equal(reads().length,1);assert.equal(reads()[0].args.path,'C:\\fixture-state\\YeManFanHost.session');
 assert.equal(p.status,'pending');assert(!f.calls.some(c=>c.cmd==='shell.hidden'));
 const good={content:TOKEN,offset:0,size:TOKEN.length};
 if(fault==='late-after-timeout'){
  await f.advance(5001);assert.equal(p.status,'rejected');f.deliverHeldResult(good);
 }else{
  if(fault==='revoked-while-reading')current=false;
  f.deliverHeldResult(fault==='partial-range'?{...good,size:TOKEN.length+1}:good);
 }
 await f.flush();
 assert.equal(p.status,'rejected');assert.match(p.error,fault==='revoked-while-reading'?/inert current request revoked/:/FAN_SESSION_SPAWN_UNCONFIRMED/);
 assert.equal(config.confirmationToken,'');assert.equal(reads().length,1,'no automatic recheck');
 assert(!f.calls.slice(afterGate).some(c=>c.cmd==='shell.hidden'||c.cmd==='app.prepareFormalFanSession'||c.cmd==='http.request'||c.cmd.startsWith('process.terminate')));
 assert.equal(f.timers.size,0);
});
await check('shared-profile: final spawn guard runs after preflight and can prevent hidden launch',async()=>{
 const f=fixture({resident:false}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\fixture');
 config.hostExecutable=EXE;config.hostDirectory='C:\fixture\fan-host';config.sessionToken=TOKEN;
 launcher.ensureFanHostDeployment=async()=>{};
 let spawnChecks=0;
 const p=f.observe(launcher.start(config,stage=>{
  if(stage!=='spawn')return;
  spawnChecks++;
  assert(f.calls.some(x=>x.cmd==='app.pid'),'spawn check ran before preparation');
  assert(!f.calls.some(x=>x.cmd==='shell.hidden'),'spawn check ran after the launch');
  throw new Error('inert coordinator revoked the wake');
 }));
 for(let n=0;n<220&&p.status==='pending';n++)await f.flush();
 assert.equal(p.status,'rejected');assert.match(p.error,/inert coordinator revoked the wake/);
 assert.equal(spawnChecks,1);assert(!f.calls.some(x=>x.cmd==='shell.hidden'));assert.equal(f.timers.size,0);
});
await check('shared-profile: valid warm exact package reattaches without deployment or launch',async()=>{
 const {f,p,deployments}=await sharedStart();assert.equal(p.status,'fulfilled',p.error??'warm pending');
 assert.equal(p.value.adopted,true);assert.equal(deployments,0);
 assert(!f.calls.some(x=>x.cmd==='shell.hidden'||x.cmd.startsWith('process.terminate')||x.args.url?.endsWith('/api/close')));
});
for(const [label,options] of [
 ['old Host no profile',{noProfile:true}],
 ['different parent birth',{profileOverride:{parentProcessCreated:'133001111111111109'}}],
 ['different Host birth',{profileOverride:{hostProcessCreated:'133001111111111112'}}],
 ['different loaded package',{profileOverride:{hostAssemblySha256:'b'.repeat(64)}}],
 ['different parent PID',{profileOverride:{parentPid:7}}],
 ['missing package declaration',{manifestContent:'{"files":[]}'}],
])await check('shared-profile: '+label+' rejects without closing old owner',async()=>{
 const {f,p,deployments}=await sharedStart(options);assert.equal(p.status,'rejected');
 assert.match(p.error,/FAN_SHARED_POWER_PAIR_REQUIRED/);assert.equal(deployments,0);
 assert(!f.calls.some(x=>x.cmd==='shell.hidden'||x.cmd.startsWith('process.terminate')||/\/api\/(?:close|shutdown|parent-exit)$/.test(x.args.url??'')));
});
await check('shared-profile: missing Native PID never guesses a named parent or launches',async()=>{
 const {f,p}=await sharedStart({parentPid:0},true);assert.equal(p.status,'rejected');assert.match(p.error,/FAN_SHARED_POWER_PARENT_PID_REQUIRED/);
 assert(!f.calls.some(x=>x.cmd==='shell.hidden'||x.cmd.startsWith('process.terminate')));
});

await check('shared-profile-ai: native mock readiness keeps its existing nonproduction contract',async()=>{
 const f=fixture({noProfile:true}),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
 config.sessionToken=TOKEN;config.aiMockSession={};const p=f.observe(launcher.waitForReady(config));await f.flush();
 assert.equal(p.status,'fulfilled',p.error??'mock readiness stalled');
 assert.equal(f.calls.filter(x=>x.cmd==='http.request').length,1);
 assert(!f.calls.some(x=>x.cmd==='app.pid'||x.cmd==='shell.hidden'||x.cmd==='process.identity'));
});
await check('shared-profile-ai: missing real launch owner cannot borrow mock readiness',async()=>{
 const f=fixture(),launcher=new f.api.NativeFanHostLauncher(),config=f.api.resolveFanHostConfig('C:\\fixture');
 config.sessionToken=TOKEN;const p=f.observe(launcher.waitForReady(config));await f.flush();
 assert.equal(p.status,'rejected');assert.match(p.error,/FAN_SHARED_POWER_PAIR_REQUIRED/);
 assert(!f.calls.some(x=>x.cmd==='shell.hidden'||x.cmd.startsWith('process.terminate')));
});
const hash=file=>createHash('sha256').update(fs.readFileSync(process.argv[3]&&/\/(api|fanHost)\.ts$/.test(file)?path.join(process.argv[3],path.basename(file)):path.join(project,file))).digest('hex');
const virtualInputs=Object.keys(bundle.metafile.inputs).filter(f=>f==='fan-startup-ipc-fixture-entry.ts'||f==='<define:import.meta.env>');
const actualInputs=Object.keys(bundle.metafile.inputs).filter(f=>!virtualInputs.includes(f)).map(f=>({path:f,sha256:hash(f)}));
const report={actualInputs,virtualInputs,nativeSelfIdentityInput:nativeSelfPath?{path:path.resolve(nativeSelfPath),sha256:createHash('sha256').update(fs.readFileSync(nativeSelfPath)).digest('hex'),self:nativeSelf.self,reference:nativeSelf.expectedSelf}:null,ok:results.every(r=>r.ok),checks:results.length,failed:results.filter(r=>!r.ok).length,results,source:{api:hash('src/bridge/api.ts'),fanHost:hash('src/bridge/fanHost.ts'),ipc:hash('src/bridge/ipc.ts')},scope:'Actual bundled API/native launcher/IPC, scratch-only exposure of private Fan facade, virtual timer and selective missing native replies; native port is replaced, except optional self-query facts consumed from a separately compiled original Native handler receipt; that reference is not a live parent/Host composition; the lost-launch case substitutes only deployment metadata; no real file/process/device writes or CPU timing',hardwareCalls:0,cpuBenchmark:false};
if(out){
 fs.mkdirSync(checkedFanFixtureOutput(destination));
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}else{
 for(const result of results)if(!result.ok)console.error(JSON.stringify(result));
}
console.log(JSON.stringify({ok:report.ok,checks:report.checks,failed:report.failed}));if(!report.ok)process.exitCode=1;
