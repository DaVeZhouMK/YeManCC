/** Fixed entry for real-product fan/input signal regression suites. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { SIGNAL_CONSUMERS } from './signal-replay.mjs';
import { sourcePath } from './runner.mjs';
import { preparePerformanceEvidence } from '../../fixtures/performance_entry_evidence.mjs';
import { freshFanEvidenceDir } from './fan-api-log-consumer/evidence-dir.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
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
    if(output){
      if(/[\\/]$/.test(output))throw Error('INVALID_OUTPUT_PATH');
      const parent=path.dirname(output);
      const selected=preparePerformanceEvidence(parent,path.basename(output),{allowExisting:true});
      if(!fs.existsSync(parent))throw Error('OUTPUT_PARENT_REQUIRED');
      if(domain!=='fan')workDir=freshFanEvidenceDir(path.resolve(parent,'work'));
      save=selected;
    }
    const result=await runSignalRegressions({domain,workDir});
    const publish=save;save=undefined;publish?.(result);
    console.log(`SIGNAL_REGRESSIONS ${domain} ${result.status}; cases=${(result.cases??result.inputConsumerStateFeedback).length}`);process.exitCode=result.status==='PASS'?0:result.status==='FAIL'?2:10;
  }catch(error){
    const code=/^[A-Z_]{1,80}$/.test(error.message)?error.message:'SIGNAL_REGRESSION_EXECUTION_FAILED';
    try{save?.({status:'BLOCKED',code});}catch{console.error('SIGNAL_REGRESSIONS RECEIPT_NOT_WRITTEN');}
    console.error(`SIGNAL_REGRESSIONS BLOCKED ${code}`);process.exitCode=10;
  }
}
