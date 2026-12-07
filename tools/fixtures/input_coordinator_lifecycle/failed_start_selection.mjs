import {createHash} from 'node:crypto';
import reviewed from '../../ymcc_sim/global/controller-coordinator-pipe/r3-terminal26-switch-expectations.json' with {type:'json'};

export const failedStartCase='actual-classified-failed-start-off-on-recovery';
// Includes setup and the queued lifecycle ownership assertion.
const originalAssertionCount=22;
const originalAssertions=reviewed.cases.find(row=>row.name===failedStartCase).grammar.map(label=>reviewed.labels[label]);
const expectedStages=['failed-start-candidate','failed-start-at9999','failed-start-at10000-before-reserve','failed-start-fallback-spent','failed-start-healthy-final'];
const elapsedMs=[0,9999,10000,10000,10000];
const remainingMs=[30000,20001,20000,20000,0];
const releasedFields=['hostHandle','prepared','quarantined','active','creationPossible','journalActive','routeArmed','readPaused','personaHandoffActive','startBlocked','transportFault'];
const sha=text=>createHash('sha256').update(text).digest('hex');

// Project only the generated fixture. The real scenario body and all other
// consumers' frozen source bytes stay unchanged.
export function selectFailedStartFixture(text){
 const nl=text.includes('\r\n')?'\r\n':'\n';
 const first=` cases.push_back({{"name","${failedStartCase}"}});`;
 const last=' cases.back()["events"]=fixtureEvents;cases.back()["cleanup"]=cleanup();fixtureFrameFirstAck=false;';
 const next=' for(const bool naturalOrder:{false,true}){';
 const endAnchor=last+nl+next;
 const begin=text.indexOf(first), end=text.indexOf(endAnchor,begin);
 if(begin<0||text.split(first).length!==2||end<begin||text.indexOf(endAnchor)!==end||text.indexOf(endAnchor,end+1)!==-1)
  throw Error('FAILED_START_ORIGINAL_CASE_ANCHORS');
 const body=text.slice(begin,end+last.length);
 const launch=' if(cliBoundaryOnly!=4){'+nl+' {'+nl+' cases.push_back({{"name","central-switch-lifecycle-version-and-single-fallback-clock"}});';
 const block=[' const auto runSelectedFailedStart=[&](){',' fixtureFrameFirstAck=false;',body,' };',
  ' if(cliBoundaryOnly==5){runSelectedFailedStart();return;}',launch].join(nl);
 const edits=[
  ['static void switchRecoveryCases(int cliBoundaryOnly=0){','static void switchRecoveryCases(int cliBoundaryOnly=5){'],
  ['if(cliBoundaryOnly && cliBoundaryOnly!=4){','if(cliBoundaryOnly && cliBoundaryOnly!=4 && cliBoundaryOnly!=5){'],
  [body+nl+next,' runSelectedFailedStart();'+nl+next],
  [launch,block],
 ];
 function replaceUnique(input,before,after){
  if(input.split(before).length!==2)throw Error('FAILED_START_GENERATED_SELECTION_ANCHOR');
  return input.replace(before,()=>after);
 }
 const result=edits.reduce((value,[before,after])=>replaceUnique(value,before,after),text);
 const inverse=[...edits].reverse().reduce((value,[before,after])=>replaceUnique(value,after,before),result);
 if(inverse!==text||result.split(body).length!==2)throw Error('FAILED_START_ORIGINAL_BODY_CHANGED');
 return {text:result,receipt:{symbol:'switchRecoveryCases',selectedCase:failedStartCase,originalCaseSha256:sha(body),
  beforeSha256:sha(text),afterSha256:sha(result),assertionsModified:false,sourceCaptureModified:false}};
}

export function inspectFailedStartSelection(results){
 const runs=Array.isArray(results)?results:[];
 const [run]=runs,raw=run?.result,rows=Array.isArray(raw?.cases)?raw.cases:[];
 const actualCases=rows.map(row=>row?.name), [row]=rows;
 const timeline=Array.isArray(row?.timeline)?row.timeline:[], stages=timeline.map(step=>step?.stage);
 const requestId=timeline[0]?.requestId;
 const initialStops=timeline[0]?.stopCount,initialCreates=timeline[0]?.createCount;
 const dispatchMatched=Number.isSafeInteger(initialStops)&&initialStops>=0&&
  Number.isSafeInteger(initialCreates)&&initialCreates>0&&timeline.length===expectedStages.length&&
  timeline.every((step,i)=>step?.stopCount===initialStops+(i>=3?1:0)&&step.createCount===initialCreates+(i>=3?1:0));
 const timingMatched=Number.isSafeInteger(requestId)&&requestId>0&&timeline.length===expectedStages.length&&
  expectedStages.every((stage,i)=>{
   const step=timeline[i],charged=i>=3,attempts=charged?1:0;
   return step?.stage===stage&&step.requestId===requestId&&step.elapsedMs===elapsedMs[i]&&step.remainingMs===remainingMs[i]&&
    step.phase===(i===4?'success':'verifying')&&step.fallbackAttempts===attempts&&step.episodeAttempts===attempts&&step.spent===charged;
  });
 const releaseMatched=releasedFields.every(key=>row?.cleanup?.[key]===false)&&row.cleanup.epoch===0&&row.cleanup.runId==='';
 const exact=runs.length===1&&run?.mode==='switch-recovery'&&actualCases.length===1&&actualCases[0]===failedStartCase;
 const trace=Array.isArray(raw?.assertionTrace)?raw.assertionTrace:[];
 const passed=exact&&run.exitCode===0&&!run.error&&!run.signal&&!run.timedOut&&raw.status==='PASS'&&raw.forbiddenIo===0&&Array.isArray(raw.failures)&&raw.failures.length===0&&
  raw.checks===originalAssertionCount&&originalAssertions.length===raw.checks&&trace.length===raw.checks&&
  trace.every((check,index)=>check?.case===failedStartCase&&check.checkIndex===index+1&&check.passed===true&&check.assertion===originalAssertions[index])&&
  timingMatched&&releaseMatched&&dispatchMatched;
 return {status:passed?'PASS':'FAIL',selectedCase:failedStartCase,expectedCases:[failedStartCase],actualCases,exact,semanticPassed:passed,
  checks:raw?.checks??null,stages,timingMatched,releaseMatched,dispatchMatched,terminalCleanup:row?.cleanup??null};
}
