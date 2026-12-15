import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {captureInputDeclaration,authorizeInputFile,verifyInputDeclaration,fileHash,fileKey,need} from './inputs.mjs';
export const saveInputBytes=(file,bytes)=>{
 const parent=displayOwnerDirectory(path.dirname(file));
 fs.mkdirSync(parent,{recursive:true});
 const target=path.join(displayOwnerDirectory(parent),path.basename(file));
 fs.writeFileSync(target,bytes,{flag:'wx'});
 return target;
};
export const save=(file,value)=>saveInputBytes(file,JSON.stringify(value,null,2)+'\n');
export function beginInputIdentity(repoRoot,workDir){
 workDir=displayOwnerDirectory(workDir);
 const parent=displayOwnerDirectory(path.join(workDir,'input-identity'));
 const declaration=captureInputDeclaration(repoRoot);
 need(fileKey(process.execPath)===fileKey(declaration.tool.node),'INPUT_ACTUAL_NODE_NOT_DECLARED');
 const actualNode={...authorizeInputFile(declaration,process.execPath,'actual-node-process'),version:process.version,pid:process.pid,argv:process.argv};
 fs.mkdirSync(displayOwnerDirectory(parent),{recursive:true});
 const directory=displayOwnerDirectory(path.join(parent,crypto.randomUUID()));
 fs.mkdirSync(directory);
 const before=save(path.join(directory,'inputs.before.json'),{schemaVersion:1,actualNode,sources:declaration.sources,tools:declaration.tool.files,declarationIsNotObservedGraph:true,osLoadedModuleGraphObserved:false});
 return{repoRoot,workDir,directory,declaration,actualNode,before,nativeExecutions:[],generatedFiles:[],product:null,native:null};
}
export function inputObservedFile(session,file,role){return authorizeInputFile(session.declaration,file,role);}
function isOwnedEvidenceFile(file,entry){
 return entry.isFile()&&!entry.isSymbolicLink()&&entry.nlink===1&&!path.relative(file,fs.realpathSync.native(file));
}
export function generatedFile(file){
 const full=path.resolve(file);
 need(isOwnedEvidenceFile(full,fs.lstatSync(full)),'INPUT_EVIDENCE_NOT_OWNED_FILE');
 return{path:full,sha256:fileHash(full)};
}
function evidenceFiles(root){const files=[];function walk(dir){for(const row of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,row.name);need(!row.isSymbolicLink(),'INPUT_EVIDENCE_REPARSE');if(row.isDirectory())walk(file);else{need(row.isFile(),'INPUT_EVIDENCE_NOT_REGULAR');files.push(generatedFile(file));}}}walk(displayOwnerDirectory(root));return files;}
export function finishInputIdentity(session){
 if(session.finished)return session.finished;
 const integrity=verifyInputDeclaration(session.declaration);
 need(session.product&&session.native,'INPUT_COMPILATION_EVIDENCE_MISSING');
 need(session.nativeExecutions.length>0&&session.nativeExecutions.every(r=>!r.outputTruncated&&!r.closeTimedOut&&!r.replyTimedOut&&r.naturalExit&&r.exitCode===0&&r.executableSha256===session.native.executableSha256),'INPUT_NATIVE_CHILD_INCOMPLETE');
 const snapshot={schemaVersion:1,status:'PASS',meaning:'Pinned declaration and separately observed compiler/native records; not a complete OS loaded-module graph',integrity,actualNode:session.actualNode,declaredInputs:{sources:session.declaration.sources,tools:session.declaration.tool.files,declarationIsNotObservedGraph:true},product:session.product.identity,native:session.native.identity,nativeExecutions:session.nativeExecutions,osLoadedModuleGraphObserved:false};
 const artifacts=evidenceFiles(session.directory);
 artifacts.push(generatedFile(save(path.join(session.directory,'result.json'),snapshot)));
 session.finished={...snapshot,evidenceRoot:session.directory,sourceHashes:[...session.declaration.sources,...artifacts],toolArtifacts:session.declaration.tool.files};
 return session.finished;
}

function inputError(error,stage) {return {stage,code:error?.message??String(error),name:error?.name??'Error',stack:error?.stack??null};}
function inputFailureReference(directory,name,processSummary=false) {
 const file=path.join(directory,name);
 let bytes;
 try {
  const entry=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!entry)return null;
  if(!isOwnedEvidenceFile(file,entry)) {
   return {path:file,unavailable:'INPUT_FAILURE_EVIDENCE_NOT_OWNED_FILE'};
  }
  bytes=fs.readFileSync(file);
 } catch {
  return {path:file,unavailable:'INPUT_FAILURE_EVIDENCE_UNREADABLE'};
 }
 const reference={path:file,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 if(!processSummary)return reference;
 try {
  const record=JSON.parse(bytes.toString('utf8'));
  if(!record||typeof record!=='object'||Array.isArray(record))throw Error('Invalid process record');
  return {...reference,exitCode:Number.isInteger(record.exitCode)?record.exitCode:null,
   killed:typeof record.killed==='boolean'?record.killed:null,
   outputTruncated:typeof record.outputTruncated==='boolean'?record.outputTruncated:null};
 } catch {
  return {...reference,receiptInvalid:true};
 }
}
export function recordInputSetupFailure(session,error) {
 if(session.setupFailure)return session.setupFailure;
 const directory=displayOwnerDirectory(session.directory);
 const nativeCompile=inputFailureReference(directory,'native-compile.process.json',true);
 const stage=nativeCompile?'native-compile-or-input-validation':session.product?'native-setup':'product-compilation';
 const failure={...inputError(error,stage),semanticExecution:false,nativeCompile,
  ...(error?.cleanupError?{cleanupFailure:inputError(error.cleanupError,'setup-teardown')}:{}),
  ...(error?.outcome?{toolOutcome:error.outcome}:{}),
  ...(error?.evidenceError?{evidenceFailure:inputError(error.evidenceError,error.outcome?'tool-evidence-write':'product-evidence-write')}:{}),
  compilerStderr:inputFailureReference(directory,'native-compile.stderr.log'),
  compilerStdout:inputFailureReference(directory,'native-compile.stdout.log'),
  productCompilerFailure:error?.evidenceError&&!error.outcome?null:inputFailureReference(directory,'product-compiler-failure.json')};
 save(path.join(directory,'setup-failure.json'),failure);session.setupFailure=failure;return failure;
}
export function finishInputConsumerIdentity(session,result) {
 let identity;
 try{
  need(!result.inputConsumerStateFeedback?.some(row=>row.teardownFailure),'INPUT_CASE_TEARDOWN_INCOMPLETE');
  identity=finishInputIdentity(session);
 }
 catch(error){
  const secondary=[inputError(error,'identity-finalization')];
  // Setup failures precede any missing-compilation-evidence error. Case errors
  // retain their original objects and raw compiler records remain hash-bound.
  const firstCase=result.inputConsumerStateFeedback?.find(row=>row.status==='FAIL');
  const primary=session.setupFailure??(firstCase?{stage:firstCase.execution?.phase??'scenario',code:firstCase.code,caseId:firstCase.id,semanticExecution:firstCase.execution?.semanticExecuted??null}:inputError(error,'identity-finalization'));
  let integrity;
  try{integrity=verifyInputDeclaration(session.declaration);}catch(drift){integrity={status:'FAIL',...inputError(drift,'input-integrity')};secondary.push(inputError(drift,'input-integrity'));}
  let artifacts=[];
  try{artifacts=evidenceFiles(session.directory);}catch(evidenceError){secondary.push(inputError(evidenceError,'evidence-inventory'));}
  const failed={schemaVersion:1,status:'FAIL',primaryFailure:primary,secondaryFailures:secondary,integrity,
   actualNode:session.actualNode,declaredInputs:{sources:session.declaration.sources,tools:session.declaration.tool.files,declarationIsNotObservedGraph:true},
   product:session.product?.identity??null,native:session.native?.identity??null,nativeExecutions:session.nativeExecutions,
   osLoadedModuleGraphObserved:false,semanticSuccessInferred:false};
  const resultFile=path.join(session.directory,'result.json');
  const failureFile=fs.lstatSync(resultFile,{throwIfNoEntry:false})?path.join(session.directory,'identity-failure.json'):resultFile;
  artifacts.push(generatedFile(save(failureFile,failed)));
  identity={...failed,evidenceRoot:session.directory,sourceHashes:[...session.declaration.sources,...artifacts],toolArtifacts:session.declaration.tool.files};
 }
 const outcome=identity.status==='PASS'?result:{...result,status:'FAIL',verdict:'INPUT_EXECUTION_OR_EVIDENCE_FAILURE',code:identity.primaryFailure.code,
  failure:{primary:identity.primaryFailure,secondary:identity.secondaryFailures},
  executionSummary:{prerequisiteBlocked:result.inputConsumerStateFeedback.filter(row=>row.execution?.phase==='setup').length,
   semanticStarted:result.inputConsumerStateFeedback.filter(row=>row.execution?.semanticExecuted===true||row.status==='PASS').length}};
 return {...outcome,inputIdentity:identity,sourceHashes:[...new Map([...result.sourceHashes,...identity.sourceHashes].map(row=>[row.path,row])).values()],toolArtifacts:identity.toolArtifacts};
}
