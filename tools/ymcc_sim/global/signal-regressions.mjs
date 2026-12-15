/** Fixed entry for real-product fan/input signal regression suites. */
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { SIGNAL_CONSUMERS } from './signal-replay.mjs';
import { sourcePath } from './runner.mjs';
import { preparePerformanceEvidence } from '../../fixtures/performance_entry_evidence.mjs';
import { freshFanEvidenceDir } from './fan-api-log-consumer/evidence-dir.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const storageKind='fan-regression-local-refs-v1';
const sharedFields=['sourceHashes','executedProductModules','sourceChanges','remainingGaps','boundary'];
function identity(report){
  const bytes=JSON.stringify(report);
  return {kind:storageKind,bytes:Buffer.byteLength(bytes),sha256:createHash('sha256').update(bytes).digest('hex')};
}

// Only known slots can refer to an earlier value. Never follow a supplied
// pointer, resolve a path, or combine records from two different scenarios.
function projectFanReport(report,expand){
  if(report.kind!=='fan-signal-regressions'||report.schemaVersion!==1||
     !Array.isArray(report.cases)||report.cases.length!==report.inputConsumerStateFeedback?.length)
    throw Error('FAN_REGRESSION_SHAPE_INVALID');
  const feedback=report.inputConsumerStateFeedback.slice();
  const cases=report.cases.map((item,i)=>{
    if(item.id!==feedback[i].id||!Array.isArray(item.replay?.evidence))throw Error('FAN_REGRESSION_CASE_INVALID');
    const replay={...item.replay};
    const pointer='/cases/'+i+'/replay/evidence';
    function slot(value,target,expected,shared=false){
      if(expand){
        if(!value||!Object.hasOwn(value,'$ref'))return value;
        if(Object.keys(value).length!==1||value.$ref!==expected||!target)throw Error('FAN_REGRESSION_REFERENCE_INVALID');
        return target;
      }
      return target&&typeof target==='object'&&(value===target||(shared&&JSON.stringify(value)===JSON.stringify(target)))
        ? {$ref:expected}:value;
    }
    replay.inputConsumerStateFeedback=slot(replay.inputConsumerStateFeedback,replay.evidence,pointer);
    feedback[i]={...feedback[i],evidence:slot(feedback[i].evidence,replay.evidence,pointer)};
    for(const field of sharedFields){
      if(Object.hasOwn(replay,field))replay[field]=slot(replay[field],report[field],'/'+field,true);
    }
    return {...item,replay};
  });
  return {...report,cases,inputConsumerStateFeedback:feedback};
}
export function compactFanReport(report){
  if(Object.hasOwn(report,'storage'))throw Error('FAN_REGRESSION_ALREADY_COMPACT');
  return {...projectFanReport(report,false),storage:identity(report)};
}
export function expandFanReport(value){
  if(!Object.hasOwn(value,'storage')){
    const isRef=field=>field&&Object.hasOwn(field,'$ref');
    if(value.cases?.some(({replay})=>isRef(replay?.inputConsumerStateFeedback)||sharedFields.some(k=>isRef(replay?.[k])))||
       value.inputConsumerStateFeedback?.some(row=>isRef(row.evidence)))throw Error('FAN_REGRESSION_STORAGE_MISSING');
    return value;
  }
  const {storage,...report}=value;
  if(storage?.kind!==storageKind)throw Error('FAN_REGRESSION_STORAGE_INVALID');
  const expanded=projectFanReport(report,true);
  const actual=identity(expanded);
  if(actual.bytes!==storage.bytes||actual.sha256!==storage.sha256)throw Error('FAN_REGRESSION_CONTENT_CHANGED');
  return expanded;
}
export async function runSignalRegressions({domain,repoRoot=root,workDir}={}) {
  if (!Object.hasOwn(SIGNAL_CONSUMERS,domain)) throw Error('INVALID_SIGNAL_DOMAIN');
  const spec=SIGNAL_CONSUMERS[domain],name={fan:'runFanSignalRegressions',input:'runInputSignalRegressions',performance:'runGpuLogRegressions'}[domain];
  const fn=(await import(pathToFileURL(sourcePath(repoRoot,spec.file)).href))[name];
  if(typeof fn!=='function') throw Error('SIGNAL_REGRESSION_NOT_CONNECTED');
  const result=await fn({repoRoot,workDir});
  const cases=result?.cases??result?.inputConsumerStateFeedback;
  if(!result||!['PASS','FAIL','BLOCKED','INCOMPLETE','BLOCKED_COMPATIBILITY_DIFFERENCE'].includes(result.status)||!Array.isArray(cases)||!cases.length)throw Error('REGRESSION_RECEIPT_INVALID');
  return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  let save;
  try{
    let domain,output;
    for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i],value=process.argv[i+1];if(!value)throw Error('ARGUMENT_MISSING');if(key==='--domain'&&domain===undefined)domain=value;else if(key==='--output'&&output===undefined)output=value;else throw Error('ARGUMENT_UNKNOWN_OR_DUPLICATE');}
    if(!Object.hasOwn(SIGNAL_CONSUMERS,domain))throw Error('INVALID_SIGNAL_DOMAIN');
    if(!output&&domain!=='fan')throw Error('OUTPUT_MISSING');
    let workDir;
    const compact=domain==='fan'&&Boolean(process.env.YMCC_SIM_MANAGED_RUN);
    if(output){
      if(/[\\/]$/.test(output))throw Error('INVALID_OUTPUT_PATH');
      const parent=path.dirname(output);
      const selected=preparePerformanceEvidence(parent,path.basename(output),{allowExisting:true,compact});
      if(!fs.existsSync(parent))throw Error('OUTPUT_PARENT_REQUIRED');
      // Fan and GPU return their complete regression receipts in memory.
      if(domain==='input')workDir=freshFanEvidenceDir(path.resolve(parent,'work'));
      save=selected;
    }
    const result=await runSignalRegressions({domain,workDir});
    const publish=save;save=undefined;
    if(publish&&compact){
      const packed=compactFanReport(result);
      publish(packed);
      const recorded=fs.readFileSync(output,'utf8');
      if(recorded!==JSON.stringify(packed)+'\n')throw Error('FAN_REGRESSION_IDENTITY_CHANGED');
      expandFanReport(JSON.parse(recorded));
    }else publish?.(result);
    console.log(`SIGNAL_REGRESSIONS ${domain} ${result.status}; cases=${(result.cases??result.inputConsumerStateFeedback).length}`);process.exitCode=result.status==='PASS'?0:result.status==='FAIL'?2:10;
  }catch(error){
    const code=/^[A-Z_]{1,80}$/.test(error.message)?error.message:'SIGNAL_REGRESSION_EXECUTION_FAILED';
    try{save?.({status:'BLOCKED',code});}catch{console.error('SIGNAL_REGRESSIONS RECEIPT_NOT_WRITTEN');}
    console.error(`SIGNAL_REGRESSIONS BLOCKED ${code}`);process.exitCode=10;
  }
}
