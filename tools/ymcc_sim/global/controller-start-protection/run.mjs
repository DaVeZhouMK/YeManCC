import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{fileURLToPath}from'node:url';import{INPUTS,REPO,artifacts}from'./adapter.mjs';import{runProcess}from'../runner.mjs';
import {startupStageBudget} from './startup-observer.mjs';
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),need=(v,m)=>{if(!v)throw Error(m);};
const negativeNames=['premature-fallback','no-settle','no-maximum','stale-completion','skip-verification-window','opposite-verified-terminal'];
export function hasStartProtectionNegatives(results,configuration){
 const rows=results.filter(x=>x.configuration===configuration&&x.expectedNegative===true&&x.passed===true&&x.exitCode===1&&Number.isSafeInteger(x.failed)&&x.failed>0);
 return rows.length===negativeNames.length&&negativeNames.every(name=>rows.some(row=>row.name===name));
}
const walk=root=>fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>{need(!e.isSymbolicLink(),'OUTPUT_LINK');const p=path.join(root,e.name);return e.isDirectory()?walk(p):[p];});
export function startProtectionTimeout(inherited,now=Date.now()){
 return inherited===undefined?150000:startupStageBudget(150000,inherited,now);
}
function claimEvidence(root){
 fs.mkdirSync(path.dirname(root),{recursive:true});
 try{fs.mkdirSync(root);}
 catch(error){if(error.code==='EEXIST')throw Error('FRESH_EVIDENCE',{cause:error});throw error;}
}
export async function execute(root){const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,remaining=()=>startProtectionTimeout(inherited);remaining();root=path.resolve(root);claimEvidence(root);const sources=INPUTS.map(p=>({path:p,sha256:hash(path.join(REPO,p))})),tools=artifacts().map(p=>({path:p,sha256:hash(p)}));const now=Date.now(),timeoutMs=startProtectionTimeout(inherited,now);const p=await runProcess(process.execPath,[path.join(REPO,'tools/virtual_start_protection_selftest.mjs'),'--out',path.join(root,'original')],{cwd:REPO,timeoutMs,env:{...process.env,YMCC_SIM_CASE_DEADLINE_EPOCH_MS:String(now+timeoutMs)},boundTimedOutOutput:true});fs.writeFileSync(path.join(root,'stdout.log'),p.stdout);fs.writeFileSync(path.join(root,'stderr.log'),p.stderr);need(p.exitCode===0&&!p.timedOut&&!p.launchError&&!p.signal&&!p.outputTruncated,'ORIGINAL_PROCESS_FAILED');const r=JSON.parse(fs.readFileSync(path.join(root,'original/RESULT.json')));need(r.status==='PASS'&&!r.changed.length&&r.results.length===14,'ORIGINAL_REPORT_FAILED');for(const c of ['Release','Checked']){const positive=r.results.find(x=>x.configuration===c&&x.name==='positive');need(positive?.checks===81&&positive.failed===0&&positive.exitCode===0,'POSITIVE_ASSERTIONS_MISSING');need(hasStartProtectionNegatives(r.results,c),'SEMANTIC_NEGATIVES_MISSING');}
need(r.lateNeptune?.length===2&&['Release','Checked'].every(c=>r.lateNeptune.some(row=>row.configuration===c&&row.checks===17&&row.passed===true)),'LATE_NEPTUNE_EVIDENCE_MISSING');
need(r.startupObserver?.length===8&&r.startupObserver.every(x=>x.passed),'STARTUP_OBSERVER_EVIDENCE_MISSING');
need(r.compilerSetup?.initializations===1&&r.compilerSetup.compilerInvocations===r.results.length+r.startupObserver.length&&r.compilerSetup.artifactReuse===0&&tools.some(x=>path.resolve(x.path).toLowerCase()===r.compilerSetup.compiler.toLowerCase()&&x.sha256===r.compilerSetup.compilerSha256),'COMPILER_SETUP_EVIDENCE_MISSING');
need(sources.every(x=>hash(path.join(REPO,x.path))===x.sha256)&&tools.every(x=>hash(x.path)===x.sha256),'INPUT_CHANGED');const result={schemaVersion:1,status:'PASS',passed:true,sourceHashes:[...sources,...walk(root).map(p=>({path:p,sha256:hash(p)}))],toolchain:tools,original:r,scope:'Actual current production class; complete IPC, SDK and physical acceptance remain separately evidenced.'};publishStartProtectionReceipt(root,result,inherited);return result;}
export function publishStartProtectionReceipt(root,result,inherited,now=Date.now()){
 startProtectionTimeout(inherited,now);
 fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{need(process.argv.length===4&&process.argv[2]==='--evidence-dir','EVIDENCE_REQUIRED');const r=await execute(process.argv[3]);console.log(JSON.stringify({status:r.status,configurations:2,assertionsPerConfiguration:81,semanticNegativesPerConfiguration:6}));}catch(e){console.error(e.stack??e.message);process.exitCode=1;}}
