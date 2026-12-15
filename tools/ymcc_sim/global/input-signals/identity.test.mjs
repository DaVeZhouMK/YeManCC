import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import childProcess from 'node:child_process';
import {bootFixtureChildEnvironment,createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {sourceDependenciesResponseArgument,linkerResponseArguments,runObservedInputTool} from './native-identity.mjs';
import {beginInputIdentity,recordInputSetupFailure,finishInputConsumerIdentity,save} from './identity.mjs';
import {openMailbox,ownInputHarness,runInputSignalCase,settleInputRuntime} from './input-signal-consumer.mjs';
import {compileInputProduct} from './product-identity.mjs';
import {INPUT_MODULE,INPUT_REPO,getInputSourceInputs,getInputArtifactInputs,getInputToolDeclaration,captureInputDeclaration,authorizeInputFile,verifyInputDeclaration,parseInputLibraries,fileHash,fileKey} from './inputs.mjs';

const workspace='G:/YeManCC-Work/Testing/YMCC/Workspace';
function scratch(t,parent=workspace) {
  const owned=createFixtureCaseScratch(parent);
  t.after(()=>owned.remove());
  return owned.root;
}
function fixture(t) {
  const repo=scratch(t,process.env.INPUT_IDENTITY_TEST_ROOT??workspace);
  const module=path.join(repo,INPUT_MODULE);fs.mkdirSync(module,{recursive:true});
  const source=path.join(repo,'product.ts'),tool=path.join(repo,'tool.exe');
  fs.writeFileSync(source,'export const x=1;');fs.writeFileSync(tool,'fixture tool bytes; never executable');
  fs.writeFileSync(path.join(module,'source-inputs.json'),JSON.stringify({schemaVersion:1,kind:'controller-signal-reviewed-source-inputs',productSources:['product.ts'],directReads:[]}));
  fs.writeFileSync(path.join(module,'tool-inputs.json'),JSON.stringify({schemaVersion:1,kind:'controller-signal-reviewed-windows-tool-inputs',files:[{path:tool,sha256:fileHash(tool)}]}));
  return {repo,module,source,tool};
}
test('input identity confines output and checks the nested identity parent before reading tools',t=>{
 const f=fixture(t),workDir=scratch(t),redirectTarget=scratch(t);
 const identityParent=path.join(workDir,'input-identity');
 assert.throws(()=>beginInputIdentity(f.repo,'C:/ymcc-test-no-write'),/inside G:/);
 fs.symlinkSync(redirectTarget,identityParent,'junction');
 try {
  assert.throws(()=>beginInputIdentity(f.repo,workDir),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(redirectTarget),[]);
 } finally {
  fs.unlinkSync(identityParent);
 }
 const manifest=path.join(f.module,'tool-inputs.json');
 const tools=JSON.parse(fs.readFileSync(manifest,'utf8'));
 tools.node=process.execPath;
 tools.files.push({path:process.execPath,sha256:fileHash(process.execPath)});
 fs.writeFileSync(manifest,JSON.stringify(tools));
 const first=beginInputIdentity(f.repo,workDir), second=beginInputIdentity(f.repo,workDir);
 assert.equal(path.dirname(first.directory),identityParent);
 assert.notEqual(second.directory,first.directory);
 assert.deepEqual(fs.readdirSync(first.directory),['inputs.before.json']);
});

test('undeclared same-name files cannot inherit an approved compiler input',t=>{
  const f=fixture(t),d=captureInputDeclaration(f.repo),other=path.join(f.repo,'other','product.ts');
  fs.mkdirSync(path.dirname(other));fs.copyFileSync(f.source,other);
  assert.equal(authorizeInputFile(d,f.source,'compiler-read').path,'product.ts');
  assert.throws(()=>authorizeInputFile(d,other,'compiler-read'),/INPUT_UNDECLARED_OR_CHANGED_ACTUAL_INPUT/);
});
test('changed actual bytes and changed before-after source are rejected',t=>{
  const f=fixture(t),d=captureInputDeclaration(f.repo);fs.appendFileSync(f.source,'// changed');
  assert.throws(()=>authorizeInputFile(d,f.source,'compiler-read'),/INPUT_UNDECLARED_OR_CHANGED_ACTUAL_INPUT/);
  assert.throws(()=>verifyInputDeclaration(d),/INPUT_SOURCE_CHANGED_DURING_RUN/);
});
test('a changed pinned tool is rejected before compilation and at completion',t=>{
  const f=fixture(t),d=captureInputDeclaration(f.repo);fs.appendFileSync(f.tool,'changed');
  assert.throws(()=>captureInputDeclaration(f.repo),/INPUT_DECLARED_TOOL_CHANGED/);
  assert.throws(()=>verifyInputDeclaration(d),/INPUT_TOOL_CHANGED_DURING_RUN/);
});
test('manifest source traversal cannot escape the source tree',t=>{
  const f=fixture(t),file=path.join(f.module,'source-inputs.json'),spec=JSON.parse(fs.readFileSync(file));
  spec.directReads=['../outside.ts'];fs.writeFileSync(file,JSON.stringify(spec));
  assert.throws(()=>getInputSourceInputs(f.repo),/INPUT_SOURCE_DECLARATION_PATH/);
});
test('link evidence preserves duplicate search and reference order',()=>{
  const lib='C:/Build Tools/VC/lib/libcmt.lib';
  const rows=parseInputLibraries(Buffer.from('Searching '+lib+':\r\n  Loaded libcmt.lib(startup.obj)\r\nSearching '+lib+':\r\n'),Buffer.alloc(0));
  assert.deepEqual(rows.map(r=>[r.stream,r.line,r.role]),[['stdout',1,'actual-link-library-search'],['stdout',2,'actual-link-library-reference'],['stdout',3,'actual-link-library-search']]);
  assert(rows.every(row=>row.path===path.resolve(lib)));
});
test('unresolved and mismatched linker references fail closed',()=>{
  assert.throws(()=>parseInputLibraries(Buffer.from('Loaded unknown.lib(a.obj)\n'),Buffer.alloc(0)),/INPUT_UNRESOLVED_LINK_LIBRARY_LINE/);
  assert.throws(()=>parseInputLibraries(Buffer.from('Searching C:/VC/lib/a.lib:\n Loaded b.lib(a.obj)\n'),Buffer.alloc(0)),/INPUT_UNRESOLVED_LINK_LIBRARY_LINE/);
});
test('actual required omissions are declared without granting system IO',()=>{
  const inputs=getInputSourceInputs(),tools=getInputArtifactInputs();
  for(const relative of ['src/bridge/monitorNoticeHost.ts','native/msi_frontkey_observation_runtime.h','deps/json/json.hpp','native/main.cpp','tools/ymcc_sim/global/fan-log-regression.mjs'])assert(inputs.includes(relative),relative);
  assert(tools.some(file=>file.endsWith('node.exe')));assert(tools.some(file=>file.endsWith('esbuild.exe')));assert(tools.some(file=>file.endsWith('cl.exe')));assert(tools.some(file=>file.endsWith('link.exe')));
});

test('current Vue browser entry and its static runtime dependencies have pinned actual paths',()=>{
  const declaration=captureInputDeclaration(INPUT_REPO);
  const graph=JSON.parse(fs.readFileSync(path.join(INPUT_REPO,INPUT_MODULE,'node-packages.json')));
  const packages=new Map(graph.packages.map(p=>[p.name,p])),visited=new Set();
  function visit(name) {
    if(visited.has(name))return;visited.add(name);
    const pkg=packages.get(name);assert(pkg,'missing package '+name);
    const file=path.join(pkg.root,pkg.metadata.module);authorizeInputFile(declaration,file,'static-browser-runtime-input');
    const text=fs.readFileSync(file,'utf8');
    for(const item of text.matchAll(/\b(?:from\s*|import\s*)['"](@vue\/[^'"]+)['"]/g))visit(item[1]);
  }
  visit('vue');assert.deepEqual([...visited].sort(),['@vue/reactivity','@vue/runtime-core','@vue/runtime-dom','@vue/shared','vue']);
  verifyInputDeclaration(declaration);
});

test('owned unrefed compiler-service completion survives standalone top-level await',t=>{
  const receiptRoot=process.env.INPUT_IDENTITY_TEST_ROOT===undefined?null:displayOwnerDirectory(process.env.INPUT_IDENTITY_TEST_ROOT);
  const directory=scratch(t,receiptRoot??workspace);
  const serviceModule=new URL('./service-lifecycle.mjs',import.meta.url).href;
  const code=[
    "import {spawn} from 'node:child_process';",
    "import {stopInputCompilerServices} from "+JSON.stringify(serviceModule)+";",
    "const child=spawn(process.execPath,['-e','process.stdin.resume()'],{stdio:['pipe','pipe','pipe'],windowsHide:true});",
    "const terminal=new Promise(resolve=>child.once('close',(exitCode,signal)=>{console.log(JSON.stringify({pid:child.pid,closeObserved:true,exitCode,signal,temp:process.env.TEMP}));resolve();}));",
    "child.unref();child.stdin.unref?.();child.stdout.unref?.();child.stderr.unref?.();",
    "await stopInputCompilerServices([child],()=>{child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();child.kill();},[terminal]);"
  ].join('\n');
  const stdout=execFileSync(process.execPath,['--input-type=module','--eval',code],{
    cwd:directory,env:bootFixtureChildEnvironment(directory),windowsHide:true,encoding:'utf8',timeout:10000,
  });
  const {temp,...record}=JSON.parse(stdout);
  assert.equal(temp,directory);assert(record.pid>0);assert.equal(record.closeObserved,true);
  if(receiptRoot)fs.writeFileSync(path.join(displayOwnerDirectory(receiptRoot),'service-lifecycle-node.json'),JSON.stringify(record)+'\n',{flag:'wx'});
});

test('settling observes one idle promise across repeated polls without advancing virtual time',async()=>{
 for(const failure of [null,Error('IDLE_REJECTED')]){
  let resolve,reject,observations=0,polls=0,calls=0;
  const pending=new Promise((yes,no)=>{resolve=yes;reject=no;});
  const runtime={idle(){calls++;return{then(yes,no){observations++;return pending.then(yes,no);}};}};
  const clock={now:10,async drain(){
   if(++polls===4){if(failure)reject(failure);else resolve();}
  }};
  const done=settleInputRuntime(runtime,clock);
  if(failure)await assert.rejects(done,error=>error===failure);else await done;
  assert.equal(calls,1);
  assert.equal(observations,1);
  assert.equal(polls,4);
  assert.equal(clock.now,10);
 }
});

test('startup failure closes the mailbox even when another cleanup step fails',async t=>{
 const directory=scratch(t),session={directory,nativeExecutions:[]};
 const tool=getInputToolDeclaration();
 const compiled={executable:tool.node,executableSha256:tool.files.find(row=>path.resolve(row.path)===path.resolve(tool.node)).sha256};
 const mailbox=await openMailbox(compiled,session,{args:['-e','process.stdin.resume()']});
 const setup=Error('VM_SETUP_FAILURE'),cleanup=Error('STOP_FAILURE');
 let attempts=0;
 await assert.rejects(ownInputHarness(async()=>{throw setup;},[
  ()=>{throw cleanup;},()=>{attempts++;return mailbox.close();},
 ]),error=>{
  assert.equal(error.message,setup.message);
  assert.equal(error.cause,setup);
  assert.equal(error.cleanupError,cleanup);
  const failure=recordInputSetupFailure(session,error);
  assert.equal(failure.code,setup.message);
  assert.equal(failure.cleanupFailure.code,cleanup.message);
  return true;
 });
 assert.equal(attempts,1);
 assert.equal(session.nativeExecutions.length,1);
 assert.equal(session.nativeExecutions[0].naturalExit,true);
 assert.equal(session.nativeExecutions[0].exitCode,0);
 const close=await ownInputHarness(async close=>close,[()=>{attempts++;}]);
 await Promise.all([close(),close()]);
 assert.equal(attempts,2);
});

test('case teardown failures retain the scenario result and prevent identity approval',async t=>{
 const f=fixture(t),directory=scratch(t);
 const order=[];
 const run=(id,scenarioFailure,teardownFailure)=>runInputSignalCase(id,async()=>({
  violations:[],trace:[],state:{},noticeSurface:{},commands:[],feedback:[],displayFailures:[],
  async close(){order.push(id+':close');if(teardownFailure)throw Error(teardownFailure);},
 }),async()=>{order.push(id+':check');if(scenarioFailure)throw Error(scenarioFailure);});
 const {row:first}=await run('double-failure','BAD_ASSERTION','BAD_CLOSE');
 const {row:second}=await run('close-only',null,'LOG_COLLISION');
 const {row:third}=await run('next-case',null,null);
 assert.deepEqual(order,['double-failure:check','double-failure:close','close-only:check','close-only:close','next-case:check','next-case:close']);
 assert.deepEqual([first.status,first.execution.phase,first.code,first.teardownFailure.code],['FAIL','scenario','BAD_ASSERTION','BAD_CLOSE']);
 assert.deepEqual([second.status,second.execution.phase,second.code],['FAIL','teardown','LOG_COLLISION']);
 assert.equal(third.status,'PASS');
 const session={directory,declaration:captureInputDeclaration(f.repo),product:{identity:{}},native:{identity:{},executableSha256:'abc'},
  nativeExecutions:[{naturalExit:true,exitCode:0,executableSha256:'abc'}]};
 const result=finishInputConsumerIdentity(session,{status:'FAIL',sourceHashes:[],inputConsumerStateFeedback:[first,second,third]});
 assert.equal(result.inputIdentity.status,'FAIL');
 assert.equal(result.failure.primary.code,'BAD_ASSERTION');
 assert.equal(result.failure.secondary[0].code,'INPUT_CASE_TEARDOWN_INCOMPLETE');
 assert.deepEqual(result.inputConsumerStateFeedback,[first,second,third]);
});

test('product entry collision leaves existing bytes and compiler process state untouched',async t=>{
 const f=fixture(t),directory=scratch(t);
 const session={repoRoot:f.repo,directory,declaration:captureInputDeclaration(f.repo)};
 const entry=path.join(directory,'input-signals-entry.ts');
 fs.writeFileSync(entry,'existing entry');
 const originalSpawn=childProcess.spawn,originalBinary=process.env.ESBUILD_BINARY_PATH;
 await assert.rejects(compileInputProduct(session,'export const candidate=1;'),{code:'EEXIST'});
 assert.equal(childProcess.spawn,originalSpawn);
 assert.equal(process.env.ESBUILD_BINARY_PATH,originalBinary);
 assert.equal(fs.readFileSync(entry,'utf8'),'existing entry');
 assert.deepEqual(fs.readdirSync(directory),['input-signals-entry.ts']);
});

test('esbuild syntax failure remains primary when its failure receipt collides',async t=>{
 const directory=scratch(t),tool=getInputToolDeclaration(),toolMap=new Map();
 for(const file of [tool.esbuildModule,tool.esbuildExecutable]){
  const key=fileKey(fs.realpathSync(file)),row=tool.files.find(row=>fileKey(row.path)===key);
  assert(row);
  assert.equal(fileHash(file),row.sha256);
  toolMap.set(key,row);
 }
 const session={repoRoot:INPUT_REPO,directory,declaration:{tool,toolMap,sourceMap:new Map()}};
 const receiptPath=path.join(directory,'product-compiler-failure.json');
 const existing='{"message":"old compiler failure"}\n';
 fs.writeFileSync(receiptPath,existing,{flag:'wx'});
 const originalSpawn=childProcess.spawn,originalBinary=process.env.ESBUILD_BINARY_PATH;
 await assert.rejects(compileInputProduct(session,'export const broken = ;'),error=>{
  assert.match(error.message,/Unexpected ";"/);
  assert.equal(error.cause.message,error.message);
  assert.equal(error.evidenceError.code,'EEXIST');
  const receipt=recordInputSetupFailure(session,error);
  assert.equal(receipt.code,error.message);
  assert.equal(receipt.evidenceFailure.stage,'product-evidence-write');
  assert.equal(receipt.productCompilerFailure,null);
  return true;
 });
 assert.equal(childProcess.spawn,originalSpawn);
 assert.equal(process.env.ESBUILD_BINARY_PATH,originalBinary);
 assert.equal(fs.readFileSync(receiptPath,'utf8'),existing);
 assert.equal(fs.existsSync(path.join(directory,'product.iife.js')),false);
});

test('observed tool output is exclusive and a log collision rejects the caller',async t=>{
 const f=fixture(t),directory=scratch(t);
 const manifest=path.join(f.module,'tool-inputs.json');
 const tools=JSON.parse(fs.readFileSync(manifest,'utf8'));
 tools.files.push({path:process.execPath,sha256:fileHash(process.execPath)});
 fs.writeFileSync(manifest,JSON.stringify(tools));
 const session={directory,declaration:captureInputDeclaration(f.repo)};
 const args=['-e','process.stdout.write("raw stdout");process.stderr.write("raw stderr");'];
 const options={cwd:directory,env:bootFixtureChildEnvironment(directory)};
 const {record}=await runObservedInputTool(session,'ordinary',process.execPath,args,options);
 assert.equal(record.exitCode,0);
 assert.equal(fs.readFileSync(record.stdout.path,'utf8'),'raw stdout');
 assert.equal(fs.readFileSync(record.stderr.path,'utf8'),'raw stderr');
 const existing=path.join(directory,'collision.stdout.log');
 fs.writeFileSync(existing,'existing bytes');
 await assert.rejects(runObservedInputTool(session,'collision',process.execPath,args,options),{code:'EEXIST'});
 assert.equal(fs.readFileSync(existing,'utf8'),'existing bytes');
 assert.equal(fs.existsSync(path.join(directory,'collision.process.json')),false);
 await assert.rejects(runObservedInputTool(session,'collision',process.execPath,['-e','process.exit(7)'],options),error=>{
  assert.equal(error.message,'INPUT_NATIVE_TOOL_FAILED:collision:7');
  assert.equal(error.outcome.exitCode,7);
  assert.equal(error.evidenceError.code,'EEXIST');
  const receipt=recordInputSetupFailure(session,error);
  assert.equal(receipt.code,error.message);
  assert.equal(receipt.toolOutcome.exitCode,7);
  assert.match(receipt.evidenceFailure.code,/EEXIST/);
  return true;
 });
 assert.equal(fs.readFileSync(existing,'utf8'),'existing bytes');
 assert.equal(fs.existsSync(path.join(directory,'collision.process.json')),false);
});

test('input child processes replace inherited off-workspace temp and cache settings',async t=>{
 const f=fixture(t),directory=scratch(t);
 const manifest=path.join(f.module,'tool-inputs.json'),executable=process.execPath,executableSha256=fileHash(executable);
 const tools=JSON.parse(fs.readFileSync(manifest,'utf8'));
 tools.files.push({path:executable,sha256:executableSha256});
 fs.writeFileSync(manifest,JSON.stringify(tools));
 const session={directory,declaration:captureInputDeclaration(f.repo),nativeExecutions:[]};
 const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','NODE_COMPILE_CACHE','NODE_DISABLE_COMPILE_CACHE','NODE_V8_COVERAGE'];
 const env={...process.env,...Object.fromEntries(keys.map(key=>[key.toLowerCase(),'C:/ymcc-outside-never-write']))};
 const args=['-e',`console.log(JSON.stringify([process.cwd(),...${JSON.stringify(keys)}.map(key=>process.env[key]||null)]))`];
 const check=bytes=>assert.deepEqual(JSON.parse(bytes.toString()),[directory,directory,directory,directory,directory,null,'1',null]);
 const {record,stdout}=await runObservedInputTool(session,'env-probe',executable,args,{env});
 assert.equal(record.exitCode,0);
 assert.equal(record.cwd,directory);
 check(stdout);
 const mailbox=await openMailbox({executable,executableSha256},session,{args,env});
 await mailbox.close();
 check(fs.readFileSync(session.nativeExecutions[0].stdout.path));
});

test('mailbox output is exclusive and preserves the child terminal outcome',async t=>{
 const tool=getInputToolDeclaration();
 const compiled={executable:tool.node,executableSha256:tool.files.find(row=>path.resolve(row.path)===path.resolve(tool.node)).sha256};
 for(const [exitCode,collision] of [[0,false],[0,true],[7,true]]) {
  const directory=scratch(t),session={directory,nativeExecutions:[]};
  const stdout=path.join(directory,'mailbox-1.stdout.log'),stderr=path.join(directory,'mailbox-1.stderr.log');
  const receipt=path.join(directory,'mailbox-1.process.json');
  if(collision)fs.writeFileSync(stderr,'original stderr');
  const args=['-e',`process.stdin.resume();process.stdin.on('end',()=>{console.log('stdout');console.error('stderr');process.exitCode=${exitCode};});`];
  const mailbox=await openMailbox(compiled,session,{args,cwd:directory,env:bootFixtureChildEnvironment(directory)});
  if(collision) {
   await assert.rejects(mailbox.close(),error=>{
    assert.equal(error.terminal.exitCode,exitCode);
    assert.equal(error.terminal.naturalExit,true);
    if(exitCode===0)assert.equal(error.code,'EEXIST');
    else {
     assert.match(error.message,/^INPUT_NATIVE_CHILD_IDENTITY_OR_EXIT; exit=7;/);
     assert.equal(error.cause.code,'EEXIST');
    }
    return true;
   });
   assert.equal(fs.readFileSync(stderr,'utf8'),'original stderr');
   assert.equal(fs.existsSync(receipt),false);
   assert.deepEqual(session.nativeExecutions,[]);
  } else {
   await mailbox.close();
   const record=JSON.parse(fs.readFileSync(receipt,'utf8'));
   assert.deepEqual(session.nativeExecutions,[record]);
   assert.equal(record.exitCode,0);
   assert.equal(record.naturalExit,true);
   assert.equal(record.stdout.sha256,fileHash(stdout));
   assert.equal(record.stderr.sha256,fileHash(stderr));
   assert.equal(fs.readFileSync(stderr,'utf8'),'stderr\n');
  }
  assert.equal(fs.readFileSync(stdout,'utf8'),'stdout\n');
 }
});

test('mailbox reply timeout rejects queued calls and prevents approval after exit zero',{timeout:10000},async t=>{
 const f=fixture(t),directory=scratch(t),tool=getInputToolDeclaration();
 const compiled={executable:tool.node,executableSha256:tool.files.find(row=>path.resolve(row.path)===path.resolve(tool.node)).sha256};
 const session={directory,declaration:captureInputDeclaration(f.repo),product:{identity:{}},native:{...compiled,identity:{}},nativeExecutions:[]};
 const mailbox=await openMailbox(compiled,session,{replyTimeoutMs:500,args:['-e','process.stdin.resume();']});
 const code='INPUT_NATIVE_MAILBOX_REPLY_TIMEOUT';
 try {
  const results=await Promise.allSettled([mailbox.call({id:1}),mailbox.call({id:2})]);
  assert.deepEqual(results.map(row=>[row.status,row.reason?.message]),[['rejected',code],['rejected',code]]);
  await assert.rejects(mailbox.call({id:3}),{message:code});
  await assert.rejects(mailbox.close(),{message:code});
  const [record]=session.nativeExecutions;
  assert.equal(record.exitCode,0);
  assert.equal(record.naturalExit,true);
  assert.equal(record.replyTimedOut,true);
  assert.equal(record.closeTimedOut,false);
  const result=finishInputConsumerIdentity(session,{status:'PASS',sourceHashes:[],inputConsumerStateFeedback:[]});
  assert.equal(result.status,'FAIL');
  assert.equal(result.inputIdentity.primaryFailure.code,'INPUT_NATIVE_CHILD_INCOMPLETE');
 } finally {await mailbox.close().catch(()=>{});}
});

test('mailbox close bounds a child that ignores EOF and shares one terminal receipt',{timeout:10000},async t=>{
 const directory=scratch(t),session={directory,nativeExecutions:[]};
 const tool=getInputToolDeclaration();
 const compiled={executable:tool.node,executableSha256:tool.files.find(row=>path.resolve(row.path)===path.resolve(tool.node)).sha256};
 const mailbox=await openMailbox(compiled,session,{closeGraceMs:500,args:['-e',
  `process.stdin.once('data',()=>{setInterval(()=>{},1000);console.log(JSON.stringify({ready:true}));});`,
 ]});
 try {
  assert.deepEqual(await mailbox.call({}),{ready:true});
  const closing=mailbox.close();
  assert.equal(mailbox.close(),closing);
  await assert.rejects(mailbox.call({}),{message:'MEMORY_MAILBOX_CLOSING'});
  await assert.rejects(closing,error=>{
   assert.equal(error.message,'INPUT_NATIVE_MAILBOX_CLOSE_TIMEOUT');
   assert.equal(error.terminal.closeTimedOut,true);
   assert.equal(error.terminal.naturalExit,false);
   assert.equal(error.terminal.outputTruncated,false);
   assert(error.terminal.signal);
   return true;
  });
  const receipt=JSON.parse(fs.readFileSync(path.join(directory,'mailbox-1.process.json'),'utf8'));
  assert.deepEqual(session.nativeExecutions,[receipt]);
  assert.equal(receipt.closeTimedOut,true);
 } finally {await mailbox.close().catch(()=>{});}
});

test('mailbox caps both raw streams and fails closed when output is truncated',{timeout:20000},async t=>{
 const tool=getInputToolDeclaration();
 const compiled={executable:tool.node,executableSha256:tool.files.find(row=>path.resolve(row.path)===path.resolve(tool.node)).sha256};
 const limit=8*1024*1024;
 for(const [stream,extra] of [['stderr',0],['stdout',1],['stderr',1]]) {
  const directory=scratch(t),session={directory,nativeExecutions:[]};
  const script=`process.stdin.once('data',()=>{
    process.${stream}.write(Buffer.alloc(${limit+extra},97),()=>process.exit(0));
  });`;
  const mailbox=await openMailbox(compiled,session,{args:['-e',script],cwd:directory,env:bootFixtureChildEnvironment(directory)});
  const pending=mailbox.call({});
  if(extra) {
   const code='INPUT_NATIVE_MAILBOX_OUTPUT_LIMIT:'+stream;
   // A fast child can exit before its last buffered chunk is observed.
   await assert.rejects(pending,error=>[code,'MEMORY_MAILBOX_CLOSED'].includes(error.message));
   await assert.rejects(mailbox.close(),{message:code});
  } else {
   await assert.rejects(pending,{message:'MEMORY_MAILBOX_CLOSED'});
   await mailbox.close();
  }
  const [record]=session.nativeExecutions;
  assert.equal(record.outputTruncated,Boolean(extra));
  assert.equal(record.outputLimitStream,extra?stream:null);
  assert.equal(fs.statSync(record[stream].path).size,limit);
  assert.equal(fileHash(record[stream].path),record[stream].sha256);
  assert.deepEqual(fs.readFileSync(record[stream].path),Buffer.alloc(limit,97));
 }
});

test('MSVC response option keeps sourceDependencies and its quoted path on one physical line',()=>{
 const argument=sourceDependenciesResponseArgument('D:/input proof/native/source-dependencies.json');
 assert.equal(argument,'/sourceDependencies "D:/input proof/native/source-dependencies.json"');
 assert.equal(argument.split(/\r?\n/).length,1);
 for(const file of ['D:/bad\nname.json','D:/bad"name.json','D:/bad%name.json'])assert.throws(()=>sourceDependenciesResponseArgument(file),/INPUT_UNSAFE_BUILD_PATH/);
});
test('compiler prerequisite failure remains primary with identity error secondary and all cases retained',t=>{
 const f=fixture(t),declaration=captureInputDeclaration(f.repo),directory=path.join(f.repo,'evidence');fs.mkdirSync(directory);
 const processRecord={pid:45436,exitCode:2,error:null,signal:null,killed:false,outputTruncated:false};
 const processFile=path.join(directory,'native-compile.process.json');
 const processBytes=Buffer.from(JSON.stringify(processRecord));
 fs.writeFileSync(processFile,processBytes);
 const productFailure=path.join(directory,'product-compiler-failure.json');
 const productFailureBytes=Buffer.from(JSON.stringify({actualByteReads:'synthetic-graph'.repeat(32000)}));
 fs.writeFileSync(productFailure,productFailureBytes);
 const stderr=path.join(directory,'native-compile.stderr.log'),stdout=path.join(directory,'native-compile.stdout.log');
 const stderrBytes=Buffer.from('cl: error D8004: /sourceDependencies requires an argument');
 const stdoutBytes=Buffer.alloc(256*1024,0xff);
 fs.writeFileSync(stderr,stderrBytes);
 fs.writeFileSync(stdout,stdoutBytes);
 const session={directory,declaration,product:{identity:{status:'PASS'}},native:null,nativeExecutions:[]};
 const primary=recordInputSetupFailure(session,Error('INPUT_NATIVE_COMPILE_FAILED'));
 assert.equal(recordInputSetupFailure(session,Error('LATER_WRAPPER_ERROR')),primary);
 const cases=Array.from({length:26},(_,i)=>({id:'preserved-case-'+i,status:'FAIL',code:'INPUT_NATIVE_COMPILE_FAILED',execution:{phase:'setup',semanticExecuted:false}}));
 const result=finishInputConsumerIdentity(session,{status:'FAIL',summary:{total:26,passed:0,failed:26},sourceHashes:[],inputConsumerStateFeedback:cases});
 assert.equal(result.status,'FAIL');assert.equal(result.code,'INPUT_NATIVE_COMPILE_FAILED');
 assert.deepEqual(result.failure.primary.nativeCompile,{path:processFile,bytes:processBytes.length,sha256:fileHash(processFile),exitCode:2,killed:false,outputTruncated:false});
 assert.deepEqual(result.failure.primary.productCompilerFailure,{path:productFailure,bytes:productFailureBytes.length,sha256:fileHash(productFailure)});
 assert.deepEqual(fs.readFileSync(processFile),processBytes);
 assert.deepEqual(fs.readFileSync(productFailure),productFailureBytes);
 assert.deepEqual(result.failure.primary.compilerStderr,{path:stderr,bytes:stderrBytes.length,sha256:fileHash(stderr)});
 assert.deepEqual(result.failure.primary.compilerStdout,{path:stdout,bytes:stdoutBytes.length,sha256:fileHash(stdout)});
 assert.deepEqual(fs.readFileSync(stderr),stderrBytes);
 assert.deepEqual(fs.readFileSync(stdout),stdoutBytes);
 for(const name of ['setup-failure.json','result.json']){
  const file=path.join(directory,name);
  assert(fs.statSync(file).size<16*1024);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/D8004/);
 }
 assert(result.failure.secondary.some(row=>row.code==='INPUT_COMPILATION_EVIDENCE_MISSING'));
 assert.equal(result.inputIdentity.status,'FAIL');assert.equal(result.inputConsumerStateFeedback,cases);
 assert.deepEqual(result.executionSummary,{prerequisiteBlocked:26,semanticStarted:0});
 assert(result.sourceHashes.some(row=>row.path===path.join(directory,'native-compile.stderr.log')));
});
test('an unreadable compiler receipt does not hide the original setup failure',t=>{
 const directory=scratch(t),file=path.join(directory,'native-compile.process.json');
 const bytes=Buffer.from('{"exitCode":');
 fs.writeFileSync(file,bytes);
 const failure=recordInputSetupFailure({directory},Error('INPUT_NATIVE_COMPILE_FAILED'));
 assert.equal(failure.code,'INPUT_NATIVE_COMPILE_FAILED');
 assert.deepEqual(failure.nativeCompile,{path:file,bytes:bytes.length,sha256:fileHash(file),receiptInvalid:true});
 assert.deepEqual(fs.readFileSync(file),bytes);
});

test('setup failure never reads redirected or shared compiler output',t=>{
 const directory=scratch(t),target=scratch(t);
 const stderr=path.join(directory,'native-compile.stderr.log');
 const stdout=path.join(directory,'native-compile.stdout.log');
 const original=path.join(target,'original.log');
 fs.writeFileSync(original,'not owned by the session');
 fs.symlinkSync(target,stderr,'junction');
 try {
  fs.linkSync(original,stdout);
  const failure=recordInputSetupFailure({directory},Error('INPUT_NATIVE_COMPILE_FAILED'));
  assert.equal(failure.code,'INPUT_NATIVE_COMPILE_FAILED');
  assert.deepEqual(failure.compilerStderr,{path:stderr,unavailable:'INPUT_FAILURE_EVIDENCE_NOT_OWNED_FILE'});
  assert.deepEqual(failure.compilerStdout,{path:stdout,unavailable:'INPUT_FAILURE_EVIDENCE_NOT_OWNED_FILE'});
  assert.equal(fs.readFileSync(original,'utf8'),'not owned by the session');
 } finally {
  if(fs.existsSync(stdout))fs.unlinkSync(stdout);
  fs.unlinkSync(stderr);
 }
});

test('identity failure cannot approve a result whose scenario status was PASS or overwrite an existing receipt',t=>{
 const f=fixture(t),declaration=captureInputDeclaration(f.repo),directory=path.join(f.repo,'evidence');fs.mkdirSync(directory);
 const existing=save(path.join(directory,'result.json'),{status:'PASS',original:true});
 const original=fs.readFileSync(existing);
 assert.throws(()=>save(existing,{status:'FAIL'}),{code:'EEXIST'});
 const session={directory,declaration,product:null,native:null,nativeExecutions:[]};
 const result=finishInputConsumerIdentity(session,{status:'PASS',summary:{total:1,passed:1,failed:0},sourceHashes:[],inputConsumerStateFeedback:[{id:'original',status:'PASS'}]});
 assert.equal(result.status,'FAIL');assert.equal(result.inputIdentity.status,'FAIL');
 assert.equal(result.code,'INPUT_COMPILATION_EVIDENCE_MISSING');
 assert.deepEqual(fs.readFileSync(existing),original);
 const failure=path.join(directory,'identity-failure.json');
 assert.equal(JSON.parse(fs.readFileSync(failure,'utf8')).status,'FAIL');
 assert(result.sourceHashes.some(row=>row.path===failure&&row.sha256===fileHash(failure)));
});

for(const kind of ['junction','hard link','ordinary file'])test(`input evidence finalization checks ${kind}`,t=>{
 const f=fixture(t),declaration=captureInputDeclaration(f.repo),directory=scratch(t),target=scratch(t);
 const entry=path.join(directory,'artifact'),original=path.join(target,'original.log');
 if(kind==='junction')fs.symlinkSync(target,entry,'junction');
 else if(kind==='hard link'){
  fs.writeFileSync(original,'outside this run');
  fs.linkSync(original,entry);
 }else fs.writeFileSync(entry,'owned output');
 try {
  const session={directory,declaration,product:{identity:{}},native:{identity:{},executableSha256:'abc'},nativeExecutions:[{naturalExit:true,exitCode:0,executableSha256:'abc'}]};
  const result=finishInputConsumerIdentity(session,{status:'PASS',sourceHashes:[],inputConsumerStateFeedback:[]});
  const expected=kind==='ordinary file'?'PASS':'FAIL';
  assert.equal(result.status,expected);
  if(kind!=='ordinary file'){
   assert.equal(result.code,kind==='junction'?'INPUT_EVIDENCE_REPARSE':'INPUT_EVIDENCE_NOT_OWNED_FILE');
   assert(!result.sourceHashes.some(row=>row.path===entry));
  }else assert(result.sourceHashes.some(row=>row.path===entry&&row.sha256===fileHash(entry)));
  const resultFile=path.join(directory,'result.json');
  assert.equal(JSON.parse(fs.readFileSync(resultFile,'utf8')).status,expected);
  assert.equal(fs.existsSync(path.join(directory,'identity-failure.json')),false);
  assert(result.sourceHashes.some(row=>row.path===resultFile&&row.sha256===fileHash(resultFile)));
  if(kind==='hard link')assert.equal(fs.readFileSync(original,'utf8'),'outside this run');
  else assert.deepEqual(fs.readdirSync(target),[]);
 } finally {
  if(kind!=='ordinary file')fs.unlinkSync(entry);
 }
});

test('MSVC response linker marker and its options share one physical line',()=>{
 assert.equal(linkerResponseArguments(),'/link /verbose:lib');
 assert.equal(linkerResponseArguments().split(/\r?\n/).length,1);
});
