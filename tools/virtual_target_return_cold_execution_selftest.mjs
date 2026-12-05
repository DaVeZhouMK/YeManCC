import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),knownContextRed=args.length===5&&args[4]==='--expect-context-red';
const sharedLateWriterCase='settlement/all-personas-late-writer';
const cases=['guard/visibility-unknown','win5/ps-edge-session-end-stale','win5/ps-edge-cold-off-physical-return',sharedLateWriterCase];
const selected=args.length===6&&args[4]==='--case'&&cases.includes(args[5])?args[5]:null;
const selectedPsControl=args.length===5&&args[4]==='--selected-ps-fallback-control';
const witnessRetryControl=args.length===5&&args[4]==='--ps-witness-no-retry-control';
const controlSelection=selectedPsControl||witnessRetryControl||(args.length===5&&args[4]==='--cold-off-controls');
const readback=selected===cases[0],physicalFallback=selected===cases[2],sharedLateWriter=selected===sharedLateWriterCase;
const sessionEnd=!knownContextRed&&!readback&&!physicalFallback&&!sharedLateWriter&&!controlSelection;
assert((args.length===4||knownContextRed||selected||controlSelection)&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),'Use --out ABS_FRESH_PRIVATE --toolchain ABS_CAPTURED [--expect-context-red | --cold-off-controls | --selected-ps-fallback-control | --ps-witness-no-retry-control | --case '+cases.join(' | ')+']');
const out=path.resolve(args[1]),toolchain=path.resolve(args[3]),inside=(file,root)=>{const rel=path.relative(root,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};assert(!fs.existsSync(out)&&out!==path.parse(out).root&&!inside(out,repo)&&!inside(out,toolchain),'Fresh private output outside production/toolchain required');fs.mkdirSync(out,{recursive:true});
const read=f=>fs.readFileSync(f,'utf8'),json=f=>JSON.parse(read(f).replace(/^\uFEFF/,'')),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),hash=f=>sha(fs.readFileSync(f)),save=(f,j)=>fs.writeFileSync(f,JSON.stringify(j,null,2)+'\n');
const relative=['native/virtual_target_return_cold_execution.h','native/virtual_target_return_record.h','native/virtual_target_return_store.h','native/virtual_target_return_session.h','deps/json/json.hpp','tools/fixtures/virtual_target_return_cold_execution/fixture.cpp','tools/virtual_target_return_cold_execution_selftest.mjs','tools/fixtures/virtual_target_return_cold_execution/README.md'];
relative.push('native/win5_ps_return_pnp_timeline.h','native/win5_ps_return_driver_watch.h','native/win5_ps_return_reclaim_pnp.h',
    'native/win5_ps_return_owner_observation.h','native/win5_ps_return_reclaim_claim.h','native/win5_ps_legacy_install_history.h',
    'native/win5_ps_legacy_setupapi_reader.h');
const readbackSource='native/virtual_target_return_cold_runtime.h';
const extractorSource='tools/fixtures/legion_motion_consumer/extract_main.mjs';
const receiptSource='native/virtual_target_return_runtime.h';
const receiptChain=physicalFallback||(!selected&&!knownContextRed&&!controlSelection);
if(receiptChain)relative.push(receiptSource,extractorSource,'native/ps_endpoint_ownership.h',
 'tools/lib/hc_controller_motion_fixture.mjs','tools/fixtures/virtual_target_return_cold_execution/ps-create-context.inc');
if(readback)relative.push(readbackSource,extractorSource,'tools/lib/hc_controller_motion_fixture.mjs');
if(sessionEnd)relative.push('native/main.cpp');
const sources=relative.map(relative=>{const file=path.join(repo,relative),snapshot=path.join(out,'inputs',relative);fs.mkdirSync(path.dirname(snapshot),{recursive:true});fs.copyFileSync(file,snapshot);assert.equal(hash(file),hash(snapshot));return {relative,path:file,snapshot,sha256:hash(snapshot)};});save(path.join(out,'SOURCES.json'),{sources});
const capture=json(path.join(toolchain,'build-environment.json')),tm=json(path.join(toolchain,'toolchain-manifest.json')),env={...capture.environment};for(const k of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_)$/i.test(k))delete env[k];env.INCLUDE=tm.roots.filter(r=>r.category==='INCLUDE').map(r=>r.frozen).join(';');env.LIB=tm.roots.filter(r=>r.category==='LIB').map(r=>r.frozen).join(';');env.LIBPATH=env.LIB;env.TEMP=path.join(out,'temp');env.TMP=env.TEMP;fs.mkdirSync(env.TEMP);
const cl=capture.tools['cl.exe'].paths[0],link=capture.tools['link.exe'].paths[0],dump=capture.tools['dumpbin.exe'].paths[0],tools=[cl,link,dump].map(file=>{const t=tm.tools.find(t=>path.resolve(t.original).toLowerCase()===path.resolve(file).toLowerCase());assert(t&&hash(file)===t.sha256,'Captured tool identity '+file);return {path:file,sha256:t.sha256};}),byTool=new Map(tm.files.map(f=>[path.resolve(f.frozen).toLowerCase(),f]));
const variants=[{name:'Release',flags:['/O2']},{name:'Checked',flags:['/Od','/RTC1']},
 {name:'negative-proof-guard',flags:['/O2'],before:'if(!env.nativeDead(origin.parent))',after:'if(!env.nativeDead(origin.parent)&&false)',requiredCase:'guard/native-alive'},
 {name:'negative-foreign-sweep',flags:['/O2'],before:'// still have taken effect; only the later readback settles.\n                    (void)env.unhide(path.instanceId);',after:'// still have taken effect; only the later readback settles.\n                    (void)env.unhide(path.instanceId); (void)env.unhide("HID\\\\VID_7777&PID_7777\\\\FOREIGN-B");',requiredCase:'owned/exact-A-foreign-B'},
 {name:'negative-early-consume',flags:['/O2'],before:'if(containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);\n                }\n                reason=guard(group.origin);',after:'if(false&&containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);\n                }\n                reason=guard(group.origin);',requiredCase:'settlement/still-hidden-retains-duty'},
 {name:'negative-cold-off-clears-ps',flags:['/O2'],before:'return defer(Reason::PhysicalReturnedTargetStillPresent);',after:'(void)env.consumeOrigin(ps.origin); return defer(Reason::PhysicalReturnedTargetStillPresent);',requiredCase:cases[2]}];
const noSelectedPs={name:'negative-off-only-selected-ps',flags:['/O2'],before:'return exactWin5 && persona=="dualsense-edge";',after:'return exactWin5 && persona=="dualsense-edge" && false;',requiredCase:cases[2]};
const witnessRetryAssertion='retry after the real sharing conflict persists exactly the captured source without changing the ledger';
const noWitnessRetry={name:'negative-ps-witness-no-retry',flags:['/O2'],file:'virtual_target_return_session.h',before:'if(!detail::samePin(*match->acceptedPsPin,pin))return PsWitnessSave::Rejected;',after:'return PsWitnessSave::Rejected;',requiredCase:cases[2]};
const results=[];
try{for(const variant of selected?variants.slice(0,1):selectedPsControl?[noSelectedPs]:witnessRetryControl?[noWitnessRetry]:controlSelection?variants.slice(3):variants){
 const dir=path.join(out,variant.name);fs.mkdirSync(dir);fs.mkdirSync(path.join(dir,'files'));const generated=[];
  for(const input of sources.filter(x=>/\.(h|hpp|cpp|inc)$/.test(x.relative)&&![readbackSource,receiptSource,'native/main.cpp'].includes(x.relative))){const file=path.join(dir,path.basename(input.relative));fs.copyFileSync(input.snapshot,file);generated.push({path:file,sha256:hash(file),original:input.relative});}
 if(readback){const {extract}=await import(pathToFileURL(sources.find(row=>row.relative===extractorSource).snapshot));const source=sources.find(row=>row.relative===readbackSource),body=extract(read(source.snapshot),'inputHostTargetReturnColdHidden').code;const file=path.join(dir,'cold-readback.inc');fs.writeFileSync(file,body+'\n',{flag:'wx'});generated.push({path:file,sha256:hash(file),original:source.relative,symbol:'inputHostTargetReturnColdHidden',extractedSha256:sha(body)});}
  if(receiptChain){
   const {extract}=await import(pathToFileURL(sources.find(row=>row.relative===extractorSource).snapshot));
   const text=read(sources.find(row=>row.relative===receiptSource).snapshot);
   const map=(names,kind)=>names.map(name=>extract(text,name,kind));
   const emit=(name,pieces,compiled=pieces.map(row=>row.code).join('\n'))=>{
    const file=path.join(dir,name);fs.writeFileSync(file,compiled+'\n',{flag:'wx'});
    generated.push({path:file,sha256:hash(file),original:receiptSource,symbol:name,parts:pieces.map(({symbol,sha256})=>({symbol,sha256}))});
   };
   emit('ps-create-state.inc',map(['Target','Physical','State'],'struct'));
   emit('ps-create-reservation.inc',map(['sameFlow','open','contains','flushProven','newKey']));
   const entries=map(['inputHostTargetReturnBeforeCreateLocked','inputHostTargetReturnAcceptPsLocked']);
   const leaf='duty::psPnpTimeline::ProductionReader port;',bound='auto port=fixturePsCreateReader();';
   assert.equal(entries[1].code.split(leaf).length,2,'One PnP observation port');
   const compiled=entries[1].code.replace(leaf,bound);
   assert.equal(compiled.replace(bound,leaf),entries[1].code);
   emit('ps-create-entry.inc',entries,entries[0].code+'\n'+compiled);
  }
 if(sessionEnd){
  const source=sources.find(row=>row.relative==='native/main.cpp');
  const matches=[...read(source.snapshot).matchAll(/^    case WM_QUERYENDSESSION:\r?\n[\s\S]*?^    case WM_ENDSESSION:\r?\n[\s\S]*?(?=^    case WM_NCDESTROY:)/gm)];
  assert.equal(matches.length,1,'Exactly one primary window session-end dispatch slice');
  const body=matches[0][0],file=path.join(dir,'session-end.inc');fs.writeFileSync(file,body,{flag:'wx'});
  generated.push({path:file,sha256:hash(file),original:source.relative,symbol:'WM_QUERYENDSESSION/WM_ENDSESSION',extractedSha256:sha(body)});
 }
 if(variant.before){const file=path.join(dir,variant.file??'virtual_target_return_cold_execution.h'),text=read(file);assert.equal(text.split(variant.before).length,2,'One precise semantic mutation anchor');fs.writeFileSync(file,text.replace(variant.before,variant.after));generated.find(x=>x.path===file).sha256=hash(file);}
 save(path.join(dir,'GENERATED.json'),{files:generated,mutation:variant.before?variant:null});
  const exe=path.join(dir,'ColdExecutionFixture.exe'),command=['/nologo','/std:c++20','/EHsc','/W4','/utf-8','/MT',...variant.flags,...(readback?['/DYMCC_FIXTURE_CLI_READBACK']:[]),...(sessionEnd?['/DYMCC_FIXTURE_SESSION_END']:[]),...(receiptChain?['/DYMCC_FIXTURE_PS_CREATE_RECEIPT']:[]),'/sourceDependencies','dependencies.json','fixture.cpp','/Fe:ColdExecutionFixture.exe','/Fo:fixture.obj','/link','/VERBOSE:LIB'];
 const built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:16*1024*1024});fs.writeFileSync(path.join(dir,'build.log'),(built.stdout??'')+(built.stderr??''));save(path.join(dir,'COMMAND.json'),{executable:cl,arguments:command,exit:built.status,error:built.error?.message});assert.equal(built.status,0,'Actual compilation failed: '+path.join(dir,'build.log'));
 const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f])),deps=json(path.join(dir,'dependencies.json'));
 const actualInputs=[deps.Data.Source,...deps.Data.Includes].map(file=>{const k=path.resolve(file).toLowerCase(),bound=byGenerated.get(k)??byTool.get(k);assert(bound&&hash(file)===bound.sha256,'Unbound compiler input '+file);return {path:file,sha256:bound.sha256,scope:byGenerated.has(k)?'actual frozen source':'captured toolchain'};});
 for(const piece of generated.filter(row=>row.symbol))assert(actualInputs.some(row=>path.resolve(row.path).toLowerCase()===path.resolve(piece.path).toLowerCase()&&row.sha256===piece.sha256),'compiler must observe actual source projection '+piece.symbol);
 const libraries=[...new Set([...((built.stdout??'')+'\n'+(built.stderr??'')).matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()))].map(file=>{const bound=byTool.get(path.resolve(file).toLowerCase());assert(bound&&hash(file)===bound.sha256,'Unbound actual linker library '+file);return {path:file,sha256:bound.sha256};});assert(libraries.length);
 const imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});fs.writeFileSync(path.join(dir,'imports.log'),(imports.stdout??'')+(imports.stderr??''));assert.equal(imports.status,0);const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))];assert.deepEqual(dlls,['kernel32.dll']);const forbidden=[...imports.stdout.matchAll(/\b(CreateProcess[AW]|OpenProcess|GetProcessTimes|DeviceIoControl|SetupDi\w*|CM_\w*|ShellExecute\w*|SHGetKnownFolderPath|RegOpen\w*)\b/g)].map(m=>m[1]);assert.deepEqual(forbidden,[]);save(path.join(dir,'COMPILE-CLOSURE.json'),{inputs:actualInputs,libraries,tools,binarySha256:hash(exe),staticImportedDlls:dlls,forbiddenImportedFunctions:forbidden,unbound:[],scope:'Real Session private file IO only; no device/process/driver/installed app operation. Static imports only, not dynamic module trace.'});
 const executedCase=selected??(variant.requiredCase===cases[2]||controlSelection?variant.requiredCase:null);
 const terminal=path.join(dir,'RESULT.json'),ran=spawnSync(exe,[path.join(dir,'files'),terminal,...(executedCase?[executedCase]:[])],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:8*1024*1024});fs.writeFileSync(path.join(dir,'run.log'),(ran.stdout??'')+(ran.stderr??''));assert(ran.status===0||ran.status===1,'Crash/timeout is not semantic proof');const report=json(terminal);assert(!report.failures.some(f=>f.assertion.startsWith('fixture-exception:')),'Exceptions never count as proof or semantic detection');
 if(executedCase){assert.deepEqual(report.cases.map(row=>row.name),[executedCase]);assert.equal(report.caseCount,1);}
  if(receiptChain&&!variant.before){
   const receipts=report.cases.find(row=>row.name===cases[2])?.productionCreateReceiptToColdOff;
   assert.equal(receipts?.length,9,'Keep raw create/OFF scenario observations in the original receipt');
  }
 if(variant.before){assert.equal(ran.status,1);assert(report.failures.some(f=>f.case===variant.requiredCase),'Original required semantic scenario catches mutant');if(selectedPsControl)assert(report.failures.some(f=>f.assertion==='selected PS cold failure returns physical input without a player OFF request'));}
 else if(knownContextRed){assert.equal(ran.status,1,'Known original context window must be reproduced');assert(report.failures.length&&report.failures.every(f=>f.case.startsWith('context/expire-after-')&&(f.assertion==='no driver or persistent write after context expiry'||f.assertion==='expiry after any IO forbids later unhide or Session consumption')),'Unexpected production source failure: '+JSON.stringify(report.failures));}
 else {assert.equal(ran.status,0,'Actual source business failures '+JSON.stringify(report.failures));assert(report.pass);}
 if(witnessRetryControl)assert.deepEqual(report.failures,[{assertion:witnessRetryAssertion,case:variant.requiredCase}]);
 const row={variant:variant.name,expectedSemanticFailure:!!variant.before,expectedKnownSourceContextFailure:!variant.before&&knownContextRed,positivePass:!variant.before?report.pass:undefined,caseCount:report.caseCount,assertions:report.assertions,failures:report.failures.length,failedCases:[...new Set(report.failures.map(f=>f.case))],compilerInputs:actualInputs.length,linkLibraries:libraries.length,binarySha256:hash(exe),result:terminal,resultSha256:hash(terminal)};results.push(row);console.log(JSON.stringify(row));
 }
 const sourceDrift=sources.filter(x=>hash(x.path)!==x.sha256);save(path.join(out,'SOURCE-CURRENT.json'),{sourceDrift,freezeOnlyKnownRed:knownContextRed});if(!knownContextRed)assert.equal(sourceDrift.length,0,'Tested source changed; preserve evidence and repeat on final source');
 save(path.join(out,'RESULT.json'),{task:130,status:selectedPsControl?'ACTUAL_SELECTED_PS_FALLBACK_MUTANT_CAUGHT':witnessRetryControl?'ACTUAL_PS_WITNESS_NO_RETRY_MUTANT_CAUGHT':controlSelection?'ACTUAL_SELECTED_COLD_OFF_MUTANTS_CAUGHT':readback?'ACTUAL_SELECTED_COLD_READBACK_CASE_PASSED':physicalFallback?'ACTUAL_SELECTED_WIN5_PS_COLD_OFF_CASE_PASSED':sharedLateWriter?'ACTUAL_SELECTED_ALL_PERSONAS_LATE_WRITER_PASSED':selected?'ACTUAL_SELECTED_WIN5_PS_SESSION_RETURN_CASE_PASSED':knownContextRed?'KNOWN_SOURCE_CONTEXT_RED_AND_MUTANTS_CAPTURED':'ACTUAL_COLD_EXECUTION_REGRESSION_PASSED',selection:selectedPsControl?'selected-ps-fallback-control':witnessRetryControl?'ps-witness-no-retry-control':controlSelection?'cold-off-controls':selected,evidenceComplete:true,positivePass:controlSelection?null:!knownContextRed,knownSourceContextFailure:knownContextRed,results,sources,sourceDrift,toolchain:{path:toolchain,manifestSha256:hash(path.join(toolchain,'toolchain-manifest.json')),tools},actualColdConsumer:true,actualSessionAndStore:true,realPrivateFileIo:true,recordCliWriterProtocol128:true,mainOrColdEnvironmentIncluded:false,actualMainSessionEndSlice:sessionEnd,productEdits:0,ordinaryCliOrHostRuns:0,deviceCalls:0,installedAppDataAccessed:false});
}catch(error){save(path.join(out,'FAILED.json'),{task:130,pass:false,error:error.stack,results,sources,productEdits:0});throw error;}
