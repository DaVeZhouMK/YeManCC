import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {hash} from 'node:crypto';

const bookPath='tools/ymcc_sim/global/sleep-native-recovery-consumer/source-continuity.json';
const previousBookHash='d7d5887b495751584ba541bc295fbb4a5489d3c74babdf5a12ec5549ebc8bc16';
const previousSuccessorHash='b89fe83bfb16e3086401582aacb58b6c4234971b627822465b752b2a6401ae56';
const previousExactInputsHash='a2f6ca59d4082b895184c9b977461ead429ca9ec4684d87cc1cab95cbe3566d3';
const previousExecutionInputsHash='442fd31cce959e0c0b381e268965bc9676d8b29d1708c2c82fffbfdcd9c32db8';
const previousCurrentExecutionHash='e8f677f3af55f49d76a3c2b9bbd013a4a315d8d3028f29d74f7ce3b4221e8e98';
const capturedExecutionPredecessorHash='47599fcc742720f152cf96af834ee608cff5979ef737ad1222cdf00d5748f4e5';
const receiptPortPredecessorHash='2f7afd97eabce4656119267da7f40bdfca0dbbc347888f8c1b64f47fbddb6015';
const backlogPredecessorHash='4ed370dfd91db0ad83a3f75076889f42b311356129ff328f0edcde6721886609';
const concurrentInputsPredecessorHash='3944410c453685dc069ce7b28682304da188cc986a9760d0d26b3b9de7058b8e';
const bookHash='14321489ebc09b1f5bbe8a69e79ea38291813b92ccc43c53ccde67d2341eeba3';
const sha=b=>hash('sha256',b);

function parseBook(manifest){
 assert.equal(sha(manifest),bookHash,'SOURCE_CONTINUITY_BOOK_CHANGED');
 const {concurrentCoordinatorInputs,...backlogBook}=JSON.parse(manifest);
 assert(concurrentCoordinatorInputs?.schemaVersion===1&&concurrentCoordinatorInputs.sourceApproval===false&&
  concurrentCoordinatorInputs.previousBookSha256===concurrentInputsPredecessorHash,'SOURCE_CONTINUITY_COORDINATOR_INPUTS_SCHEMA');
 assert.equal(sha(JSON.stringify(backlogBook)+'\n'),concurrentInputsPredecessorHash,'SOURCE_CONTINUITY_PREDECESSOR_COORDINATOR_INPUTS_CHANGED');
 const concurrentInputs=new Map(concurrentCoordinatorInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(concurrentInputs.size,concurrentCoordinatorInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_COORDINATOR_INPUT');
 const concurrentResumeDefinition=concurrentCoordinatorInputs.resumeDefinition;
 const {s4ConfirmationBacklogInputs,...receiptPortBook}=backlogBook;
 assert(s4ConfirmationBacklogInputs?.schemaVersion===1&&s4ConfirmationBacklogInputs.sourceApproval===false&&
  s4ConfirmationBacklogInputs.previousBookSha256===backlogPredecessorHash,'SOURCE_CONTINUITY_BACKLOG_SCHEMA');
 assert.equal(sha(JSON.stringify(receiptPortBook)+'\n'),backlogPredecessorHash,'SOURCE_CONTINUITY_PREDECESSOR_BACKLOG_CHANGED');
 const backlog=new Map(s4ConfirmationBacklogInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(backlog.size,s4ConfirmationBacklogInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_BACKLOG_INPUT');
 const {gamePauseReceiptPortInputs,...capturedBook}=receiptPortBook;
 assert(gamePauseReceiptPortInputs?.schemaVersion===1&&gamePauseReceiptPortInputs.sourceApproval===false&&
  gamePauseReceiptPortInputs.previousBookSha256===receiptPortPredecessorHash,'SOURCE_CONTINUITY_GAME_PAUSE_RECEIPT_PORT_SCHEMA');
 assert.equal(sha(JSON.stringify(capturedBook)+'\n'),receiptPortPredecessorHash,'SOURCE_CONTINUITY_PREDECESSOR_RECEIPT_PORT_CHANGED');
 const receiptPort=new Map(gamePauseReceiptPortInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(receiptPort.size,gamePauseReceiptPortInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_RECEIPT_PORT_INPUT');
 const {capturedExecutionInputs,...observedBook}=capturedBook;
 assert(capturedExecutionInputs?.schemaVersion===1&&capturedExecutionInputs.sourceApproval===false&&
  capturedExecutionInputs.previousBookSha256===capturedExecutionPredecessorHash,'SOURCE_CONTINUITY_CAPTURED_EXECUTION_SCHEMA');
 assert.equal(sha(JSON.stringify(observedBook)+'\n'),capturedExecutionPredecessorHash,'SOURCE_CONTINUITY_PREDECESSOR_OBSERVED_INPUTS_CHANGED');
 const captured=new Map(capturedExecutionInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(captured.size,capturedExecutionInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_CAPTURED_EXECUTION_INPUT');
 const {observedCurrentInputs,...previousCurrentExecution}=observedBook;
 assert(observedCurrentInputs?.schemaVersion===1&&observedCurrentInputs.sourceApproval===false&&
  observedCurrentInputs.previousBookSha256===previousCurrentExecutionHash,'SOURCE_CONTINUITY_OBSERVED_CURRENT_SCHEMA');
 assert.equal(sha(JSON.stringify(previousCurrentExecution)+'\n'),previousCurrentExecutionHash,'SOURCE_CONTINUITY_PREDECESSOR_CURRENT_EXECUTION_CHANGED');
 const observed=new Map(observedCurrentInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(observed.size,observedCurrentInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_OBSERVED_CURRENT_INPUT');
 const {currentExecutionSuccessor,...executionBook}=previousCurrentExecution;
 assert(currentExecutionSuccessor?.schemaVersion===1&&currentExecutionSuccessor.sourceApproval===false&&
  currentExecutionSuccessor.previousBookSha256===previousExecutionInputsHash,'SOURCE_CONTINUITY_CURRENT_EXECUTION_SUCCESSOR_SCHEMA');
 assert.equal(sha(JSON.stringify(executionBook)+'\n'),previousExecutionInputsHash,'SOURCE_CONTINUITY_PREDECESSOR_EXECUTION_INPUTS_CHANGED');
 const currentExecution=new Map(currentExecutionSuccessor.deltas.map(delta=>[delta.path,delta]));
 assert.equal(currentExecution.size,currentExecutionSuccessor.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_CURRENT_EXECUTION_INPUT');
 const {executionCurrentInputs,...exactBook}=executionBook;
 assert(executionCurrentInputs?.schemaVersion===1&&executionCurrentInputs.sourceApproval===false&&
  executionCurrentInputs.previousBookSha256===previousExactInputsHash,'SOURCE_CONTINUITY_EXECUTION_INPUTS_SCHEMA');
 assert.equal(sha(JSON.stringify(exactBook)+'\n'),previousExactInputsHash,'SOURCE_CONTINUITY_PREDECESSOR_EXACT_INPUTS_CHANGED');
 const execution=new Map(executionCurrentInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(execution.size,executionCurrentInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_EXECUTION_INPUT');
 const {exactCurrentInputs,...previous}=exactBook;
 assert(exactCurrentInputs?.schemaVersion===1&&exactCurrentInputs.sourceApproval===false&&
  exactCurrentInputs.previousBookSha256===previousSuccessorHash,'SOURCE_CONTINUITY_EXACT_INPUTS_SCHEMA');
 assert.equal(sha(JSON.stringify(previous)+'\n'),previousSuccessorHash,'SOURCE_CONTINUITY_PREDECESSOR_SUCCESSOR_CHANGED');
 const latest=new Map(exactCurrentInputs.deltas.map(delta=>[delta.path,delta]));
 assert.equal(latest.size,exactCurrentInputs.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_EXACT_INPUT');
 const {currentSourceSuccessor,...book}=previous;
 assert(currentSourceSuccessor?.schemaVersion===1&&currentSourceSuccessor.sourceApproval===false&&
  currentSourceSuccessor.previousBookSha256===previousBookHash,'SOURCE_CONTINUITY_CURRENT_SUCCESSOR_SCHEMA');
 assert.equal(sha(JSON.stringify(book)+'\n'),previousBookHash,'SOURCE_CONTINUITY_PREDECESSOR_BOOK_CHANGED');
 const successor=new Map(currentSourceSuccessor.deltas.map(delta=>[delta.path,delta]));
 assert.equal(successor.size,currentSourceSuccessor.deltas.length,'SOURCE_CONTINUITY_DUPLICATE_CURRENT_SUCCESSOR');
 return {book,concurrentResumeDefinition,stages:[concurrentInputs,backlog,receiptPort,captured,observed,currentExecution,execution,latest,successor]};
}
function reverseSuccessors(name,bytes,stages,reverseReviewedDelta){
 for(const stage of stages){
  const delta=stage.get(name);
  if(delta)bytes=reverseReviewedDelta(bytes,delta);
 }
 return bytes;
}
export function reverseCurrentS4Ingress(name,bytes,reverseReviewedDelta){
 const {book,stages}=parseBook(fs.readFileSync(new URL('./source-continuity.json',import.meta.url)));
 bytes=reverseSuccessors(name,bytes,stages,reverseReviewedDelta);
 for(const stage of [book.s4FanManualIntentDeltas,book.s4ReadyTicketDeltas,book.s4ReadyTicketPriorDeltas,book.s4FanIngressDeltas,book.s4GameWakeDeltas,book.s4IngressDeltas]){
  const delta=stage.find(row=>row.path===name);
  if(delta)bytes=reverseReviewedDelta(bytes,delta);
 }
 return bytes;
}
export function reverseS4IngressDefinition(bytes,reverseReviewedDelta){
 const {book,concurrentResumeDefinition}=parseBook(fs.readFileSync(new URL('./source-continuity.json',import.meta.url)));
 if(sha(bytes)!==concurrentResumeDefinition.beforeSha256)bytes=reverseReviewedDelta(bytes,concurrentResumeDefinition);
 if(book.s4ReadyTicketDefinition)bytes=reverseReviewedDelta(bytes,book.s4ReadyTicketDefinition);
 return reverseReviewedDelta(bytes,book.s4IngressDefinition);
}

export function verifySourceContinuity(repo,kind,spec,review,reverseReviewedDelta,read=name=>fs.readFileSync(path.join(repo,name))){
 const current=new Map(), historical=new Map();
 function load(name){
  if(!current.has(name))current.set(name,sha(read(name)));
  const bytes=read(name);
  assert.equal(sha(bytes),current.get(name),'SOURCE_MOVED_DURING_REVIEW:'+name);
  return bytes;
 }
 const {book,stages}=parseBook(load(bookPath)), row=book.reviews[kind];
 assert(book.schemaVersion===1&&book.sourceApproval===false&&row,'SOURCE_CONTINUITY_SCHEMA');
 assert.equal(sha(load(book.verifier.path)),book.verifier.sha256,'SOURCE_CONTINUITY_VERIFIER_CHANGED');
 const entries=new Map(book.entryDeltas.map(delta=>[delta.path,delta]));
 const deltas=new Map(row.deltas.map(delta=>[delta.path,delta]));
 const ingress=new Map(book.s4IngressDeltas.map(delta=>[delta.path,delta]));
 const gameWake=new Map(book.s4GameWakeDeltas.map(delta=>[delta.path,delta]));
 const fanIngress=new Map(book.s4FanIngressDeltas.map(delta=>[delta.path,delta]));
 const readyTicket=new Map(book.s4ReadyTicketDeltas.map(delta=>[delta.path,delta]));
 const readyPrior=new Map(book.s4ReadyTicketPriorDeltas.map(delta=>[delta.path,delta]));
 const fanManualIntent=new Map(book.s4FanManualIntentDeltas.map(delta=>[delta.path,delta]));
 assert.equal(ingress.size,book.s4IngressDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_INGRESS');
 assert.equal(gameWake.size,book.s4GameWakeDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_S4_GAME_WAKE');
 assert.equal(fanIngress.size,book.s4FanIngressDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_S4_FAN_INGRESS');
 assert.equal(readyTicket.size,book.s4ReadyTicketDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_S4_READY_TICKET');
 assert.equal(readyPrior.size,book.s4ReadyTicketPriorDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_S4_READY_PRIOR');
 assert.equal(fanManualIntent.size,book.s4FanManualIntentDeltas.length,'SOURCE_CONTINUITY_DUPLICATE_S4_FAN_MANUAL_INTENT');
 const predecessor=name=>{
  let bytes=reverseSuccessors(name,load(name),stages,reverseReviewedDelta);
  for(const stage of [fanManualIntent,readyTicket,readyPrior,fanIngress,gameWake,ingress]){const delta=stage.get(name);if(delta)bytes=reverseReviewedDelta(bytes,delta);}
  return bytes;
 };
 const declared=new Set(kind==='native'?spec.sources:[...spec.productSources,...spec.sharedLeaves]);
 // Bind current compile inputs even when an original review did not read them.
 const reviewedPaths=new Set([...declared,...row.contracts.map(pin=>pin.path),...entries.keys()]);
 let currentReverseDeltas=0;
 for(const name of new Set(stages.flatMap(stage=>[...stage.keys()])))if(reviewedPaths.has(name)){
  reverseSuccessors(name,load(name),stages,reverseReviewedDelta);
  currentReverseDeltas++;
 }
 assert.equal(entries.size,book.entryDeltas.length);
 assert.equal(deltas.size,row.deltas.length);
 for(const entry of entries.values())reverseReviewedDelta(predecessor(entry.path),entry);
 const rebases=new Map(book.currentRebases.map(delta=>[delta.path,delta]));
 assert.equal(rebases.size,book.currentRebases.length,'SOURCE_CONTINUITY_DUPLICATE_REBASE');
 for(const pin of row.contracts){
  const now=predecessor(pin.path), entry=entries.get(pin.path), delta=deltas.get(pin.path);
  assert(!historical.has(pin.path),'SOURCE_CONTINUITY_DUPLICATE:'+pin.path);
  assert(!delta||(declared.has(pin.path)&&!entry),'SOURCE_CONTINUITY_UNDECLARED_DELTA:'+pin.path);
  const rebase=rebases.get(pin.path);
  assert(!rebase||(declared.has(pin.path)&&!entry),'SOURCE_CONTINUITY_UNDECLARED_REBASE:'+pin.path);
  const basis=entry?reverseReviewedDelta(now,entry):rebase?reverseReviewedDelta(now,rebase):now;
  assert.equal(sha(basis),pin.sha256,'SOURCE_CONTINUITY_INPUT_CHANGED:'+pin.path);
  historical.set(pin.path,delta?reverseReviewedDelta(basis,delta):basis);
 }
 function projected(name){
  assert(historical.has(name),'SOURCE_CONTINUITY_UNREVIEWED_INPUT:'+name);
  return Buffer.from(historical.get(name));
 }
 const priorSpec=JSON.parse(projected(row.specPath));
 assert.deepEqual(priorSpec,spec,'SOURCE_CONTINUITY_CURRENT_SPEC_CHANGED');
 const receipt=review(priorSpec,projected);
 assert.deepEqual(receipt,row.historicalReceipt,'SOURCE_CONTINUITY_PREDECESSOR_RECEIPT_CHANGED');
 return {
  receipt:{...receipt,continuity:{manifest:bookPath,sha256:bookHash,kind,exactReverseDeltas:row.deltas.length,currentReverseDeltas,reviewedReads:row.contracts.length,compiledHistoricalBytes:false,sourceApproval:false}},
  historicalHash:name=>sha(projected(name)),
  verifyCaptured(name,captured){if(current.has(name))assert.equal(sha(captured),current.get(name),'SOURCE_CONTINUITY_CAPTURE_CHANGED:'+name);},
 };
}
