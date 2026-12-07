// Build-only source authority for one explicitly captured current source batch.
// The token is process-local; neither JSON nor compile receipts grant runtime authority.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
import {verifyCapturedSourceSnapshot,verifyCapturedSourceSnapshotParallel,SNAPSHOT_POLICY} from '../source-snapshot.mjs';
import {captureSnapshotNodeToolGraph} from '../snapshot-node-tools.mjs';
import {readVirtualControllerSource} from '../../../virtual_controller_runtime_source.mjs';
import {LEGACY_MANAGED_CONTRACT,TERMINAL_MANAGED_CONTRACT,TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT,managedCompileContract,validateManagedCompileRows,requireTerminalManagedContract,verifyManagedDecoderCompileEvidence} from './r3-managed-input-contract.mjs';
const active=new WeakMap(),hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex'),sha=bytes=>createHash('sha256').update(bytes).digest('hex'),need=(ok,code)=>{if(!ok)throw Error('CURRENT_COMPILE_BATCH_'+code);};
const key=file=>path.resolve(file).toLowerCase(),same=(a,b)=>typeof a==='string'&&typeof b==='string'&&key(a)===key(b),within=(root,file)=>{const rel=path.relative(path.resolve(root),path.resolve(file));return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));};
const verifierFile=fileURLToPath(new URL('../source-snapshot.mjs',import.meta.url)),expectationsFile=fileURLToPath(new URL('./r3-current105-expectations.json',import.meta.url));
function pinShape(row){need(row&&typeof row.path==='string'&&path.isAbsolute(row.path)&&/^[a-f0-9]{64}$/.test(row.sha256),'EXACT_TOOL_PIN_REQUIRED');need(hash(row.path)===row.sha256,'TOOL_PIN_CHANGED:'+row.path);}
function outputRequired(layout,output){need(typeof output==='string'&&path.isAbsolute(output)&&within(layout.authorizedBuildRoot,output)&&!same(layout.authorizedBuildRoot,output),'OWNED_OUTPUT_REQUIRED');let target=path.resolve(output);while(within(layout.authorizedBuildRoot,target)){if(fs.existsSync(target)){need(!fs.lstatSync(target).isSymbolicLink()&&within(fs.realpathSync(layout.authorizedBuildRoot),fs.realpathSync(target)),'OUTPUT_REDIRECTION');}target=path.dirname(target);}}
function layoutRequired(layout){need(layout?.schemaVersion===1&&layout.sourceAuthority?.mode==='EXPLICIT_CURRENT_CAPTURE_COMPILE_ONLY','EXPLICIT_CURRENT_LAYOUT_REQUIRED');for(const name of ['sourceRoot','primaryRoot','workspaceRoot','authorizedBuildRoot'])need(typeof layout[name]==='string'&&path.isAbsolute(layout[name]),'ABSOLUTE_'+name);need(within(path.join(layout.workspaceRoot,'Build','Validation'),layout.authorizedBuildRoot)&&!same(path.join(layout.workspaceRoot,'Build','Validation'),layout.authorizedBuildRoot),'OWNED_BUILD_ROOT_REQUIRED');need(same(fs.realpathSync(layout.authorizedBuildRoot),layout.authorizedBuildRoot),'BUILD_ROOT_REDIRECTION');for(const name of ['productMainSha256','manifestSha256','nodeBindingSha256','expandedSourceSha256','verifierCodeSha256','expectationsSha256'])need(/^[a-f0-9]{64}$/.test(layout[name]),'EXACT_LAYOUT_DIGEST_'+name);need(hash(verifierFile)===layout.verifierCodeSha256&&hash(expectationsFile)===layout.expectationsSha256,'DECLARED_PREPARATION_IMPLEMENTATION_CHANGED');const expected=JSON.parse(fs.readFileSync(expectationsFile,'utf8'));const contract=managedCompileContract(layout.managedInputContract);if(contract.id===LEGACY_MANAGED_CONTRACT){need(JSON.stringify(layout.expectedManagedSources)===JSON.stringify(expected.managedSources),'ORIGINAL_EXACT21_SOURCE_PROFILE_REQUIRED');}else{requireTerminalManagedContract(contract.id);need(layout.managedContractCodeSha256===hash(fileURLToPath(new URL('./r3-managed-input-contract.mjs',import.meta.url))),'EXPLICIT_TERMINAL_CONTRACT_PIN_REQUIRED');validateManagedCompileRows(layout.expectedManagedSources,contract.id);for(const row of layout.expectedManagedSources)need(hash(path.join(layout.sourceRoot,row.relative))===row.sha256,'TERMINAL22_SOURCE_PIN_CHANGED:'+row.relative);}pinShape(layout.dotnet);}
function sourceAuthority(layout,parallelSource=false){
 layoutRequired(layout);
 const main=path.join(layout.sourceRoot,'native/main.cpp');
 need(hash(main)===layout.productMainSha256,'CAPTURED_MAIN_CHANGED');
 const manifestFile=path.join(layout.sourceRoot,'.ymcc-source-snapshot/manifest.json');
 need(hash(manifestFile)===layout.manifestSha256,'CAPTURED_MANIFEST_CHANGED');
 const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
 need(manifest.status==='PASS'&&manifest.policy?.version===SNAPSHOT_POLICY.version&&manifest.files.length>0,'FULL_CREATION_PASS_V7_REQUIRED');
 const args={manifestFile,repoRoot:layout.primaryRoot,expectedManifestSha256:layout.manifestSha256};
 function verified(proof){
  need(proof.status==='FROZEN_SOURCE_VERIFIED'&&proof.snapshotIntegrityVerified===true&&proof.creationStatus==='PASS'&&proof.sourceApprovalGranted===false&&proof.fileCount===manifest.files.length&&proof.copyVerifiedFiles===manifest.files.length,'FULL_CAPTURE_VERIFICATION_REQUIRED');
  need(sha(readVirtualControllerSource(main).source)===layout.expandedSourceSha256,'EXACT_REVIEWED_EXPANDED_SOURCE_CHANGED');
  return proof;
 }
 return parallelSource?verifyCapturedSourceSnapshotParallel(args).then(verified):verified(verifyCapturedSourceSnapshot(args));
}
function nodeTools(layout){const file=path.join(layout.sourceRoot,'.ymcc-source-snapshot/node-tools-binding.json');need(hash(file)===layout.nodeBindingSha256,'NODE_BINDING_CHANGED');const bound=JSON.parse(fs.readFileSync(file,'utf8'));need(bound.status==='PASS'&&bound.expectedSnapshotManifestSha256===layout.manifestSha256,'NODE_BINDING_SOURCE_DIFFERS');const current=captureSnapshotNodeToolGraph({primaryRepo:bound.sourceRoot});need(current.sha256===bound.graphAfterSha256&&JSON.stringify(current.graph)===JSON.stringify(bound.graph),'NODE_TOOL_GRAPH_CHANGED');for(const alias of bound.aliases)need(same(fs.realpathSync(alias.path),alias.realpath)&&same(alias.realpath,alias.target),'NODE_ALIAS_CHANGED');return {path:file,sha256:hash(file),graphSha256:current.sha256,packages:current.graph.packageCount,files:current.graph.fileCount,packageCodeExecuted:false};}
function writeAuthorityReceipt(directory,phase,value){fs.writeFileSync(path.join(directory,`authority-${phase}.json`),JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
function freshOutput(layout,receiptDirectory){
 outputRequired(layout,receiptDirectory);
 need(!fs.existsSync(receiptDirectory),'FRESH_AUTHORITY_RECEIPTS_REQUIRED');
}
export function beginCurrentCompileBatch({layout,actualToolFiles,receiptDirectory,requireCurrentSource=false,parallelSource=false}){
 layoutRequired(layout);freshOutput(layout,receiptDirectory);
 need(typeof requireCurrentSource==='boolean','INVALID_CURRENT_SOURCE_REQUIREMENT');
 need(typeof parallelSource==='boolean'&&(!parallelSource||(requireCurrentSource&&layout.managedInputContract===TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT)),'PARALLEL_SOURCE_REQUIRES_STRICT_TERMINAL29');
 need(Array.isArray(actualToolFiles)&&actualToolFiles.length>0&&new Set(actualToolFiles.map(key)).size===actualToolFiles.length,'EXACT_UNIQUE_ACTUAL_TOOLS_REQUIRED');
 if(parallelSource){
  // Do not leave mutable caller inputs or an output path reservation across the worker wait.
  layout=structuredClone(layout);actualToolFiles=actualToolFiles.slice();
  return sourceAuthority(layout,true).then(openBatch);
 }
 return openBatch(requireCurrentSource?sourceAuthority(layout):undefined);

 function openBatch(currentProof){
 if(parallelSource){layoutRequired(layout);freshOutput(layout,receiptDirectory);}
 const mode=parallelSource?{sourceVerificationMode:'parallel-primary-and-copy'}:{};
 if(requireCurrentSource&&currentProof.isCurrent!==true){
  fs.mkdirSync(receiptDirectory);
  writeAuthorityReceipt(receiptDirectory,'before',{status:'CURRENT_SOURCE_DRIFT_BEFORE_COMPILE',source:currentProof,fullSourceVerificationCalls:1,sourceApprovalGranted:false,currentConsumerAccepted:false,...mode});
  need(false,'PRIMARY_DRIFT_BEFORE_COMPILE');
 }
 const tools=actualToolFiles.map(file=>{need(path.isAbsolute(file)&&fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink(),'ACTUAL_REGULAR_TOOL_FILE_REQUIRED');return {path:file,sha256:hash(file),bytes:fs.statSync(file).size};});
 const source=currentProof??sourceAuthority(layout),node=nodeTools(layout);
 verifyActualTools(tools);
 const profile=layout.managedInputContract===TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT&&tools.find(row=>same(row.path,path.join(layout.primaryRoot,'tools/input_coordinator_terminal29_source_profile.mjs')));
 const witness=profile&&(()=>{
  need(profile.bytes<=1024*1024,'SOURCE_PROFILE_WITNESS_TOO_LARGE');
  const bytes=fs.readFileSync(profile.path);
  need(bytes.length===profile.bytes&&sha(bytes)===profile.sha256,'ACTUAL_TOOL_CHANGED:'+profile.path);
  return {bytes,record:{original:profile.path,path:path.join(receiptDirectory,'terminal29-source-profile.witness'),sha256:profile.sha256}};
 })();
 fs.mkdirSync(receiptDirectory,{recursive:true});
 if(witness)fs.writeFileSync(witness.record.path,witness.bytes,{flag:'wx'});
 writeAuthorityReceipt(receiptDirectory,'before',{source,nodeTools:node,actualTools:tools,fullSourceVerificationCalls:1,sourceApprovalGranted:false,...(witness?{compileProfileWitness:witness.record}:{}),...mode});
 const token=Object.freeze({kind:'CURRENT_CAPTURE_COMPILE_ONLY_IN_PROCESS_CAPABILITY'});
 active.set(token,{layout:structuredClone(layout),actualTools:tools,receiptDirectory,source,nodeTools:node,requireCurrentSource,parallelSource,fullSourceVerificationCalls:1,memberAdmissions:0,closed:false});
 return token;
 }
}
function verifyActualTools(rows){
 const changed=[];
 for(const row of rows){
  try{if(hash(row.path)!==row.sha256)changed.push(row.path);}
  catch(error){changed.push(row.path+' ('+(error.code??error.name)+')');}
 }
 need(changed.length===0,'ACTUAL_TOOL_CHANGED:'+changed.join('\n'));
}
export function requireCurrentCompileBatch(token,{sourceRoot,output,memberAdmission=false}={}){const state=active.get(token);need(state&&!state.closed,'LIVE_BRANDED_BATCH_REQUIRED');if(sourceRoot)need(same(sourceRoot,state.layout.sourceRoot),'SOURCE_ROOT_DIFFERS');if(output)outputRequired(state.layout,output);verifyActualTools(state.actualTools);if(memberAdmission)state.memberAdmissions++;return structuredClone(state.layout);}
export function verifyCurrentManagedSourceRows(value,sourceRoot,{batchAuthority}={}){const layout=requireCurrentCompileBatch(batchAuthority,{sourceRoot,memberAdmission:true}),rows=value?.inputBindings?.sources;const contract=managedCompileContract(layout.managedInputContract);if(contract.id===LEGACY_MANAGED_CONTRACT)need(rows?.length===21&&new Set(rows.map(r=>r.relative)).size===21,'EXACT21_MANAGED_INPUTS_REQUIRED');else validateManagedCompileRows(rows,contract.id);verifyManagedDecoderCompileEvidence(value,contract.id,layout.authorizedBuildRoot);const mapped=[];for(const row of rows){const expected=layout.expectedManagedSources.find(r=>r.relative===row.relative);need(expected&&row.sha256===expected.sha256&&same(row.path,path.join(sourceRoot,row.relative))&&within(layout.authorizedBuildRoot,row.snapshot),'EXACT_CURRENT_MANAGED_MEMBER_REQUIRED');need(hash(row.path)===row.sha256&&hash(row.snapshot)===row.sha256,'CURRENT_MANAGED_INPUT_CHANGED:'+row.relative);mapped.push({relative:row.relative,currentPath:path.join(sourceRoot,row.relative),actualOriginalPath:row.path,actualSnapshot:row.snapshot,sha256:row.sha256});}return mapped;}
export function finishCurrentCompileBatch(token){
 const state=active.get(token);need(state&&!state.closed,'LIVE_BRANDED_BATCH_REQUIRED');
 try{
  requireCurrentCompileBatch(token);state.fullSourceVerificationCalls++;
  const source=sourceAuthority(state.layout,state.parallelSource);
  if(state.parallelSource)return source.then(proof=>{
   layoutRequired(state.layout);outputRequired(state.layout,state.receiptDirectory);
   return publish(proof);
  });
  return publish(source);
 }finally{state.closed=true;}

 function publish(source){
  const node=nodeTools(state.layout);
  need(node.graphSha256===state.nodeTools.graphSha256,'BATCH_NODE_GRAPH_DRIFT');
  verifyActualTools(state.actualTools);
  const drift=state.requireCurrentSource&&source.isCurrent!==true;
  const result={status:drift?'CURRENT_SOURCE_DRIFT_AFTER_COMPILE':'AUTHORITY_STABLE',source,nodeTools:node,actualTools:state.actualTools,fullSourceVerificationCalls:state.fullSourceVerificationCalls,memberAdmissions:state.memberAdmissions,managedMemberAdmissionFullTreeScans:0,sourceApprovalGranted:false,currentConsumerAccepted:false,scope:'Explicit full current capture compile-only authority; no target execution',...(state.parallelSource?{sourceVerificationMode:'parallel-primary-and-copy'}:{})};
  writeAuthorityReceipt(state.receiptDirectory,'after',result);
  need(!drift,'PRIMARY_DRIFT_AFTER_COMPILE');
  return result;
 }
}
