import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import{fileURLToPath}from'node:url';
const tool=fileURLToPath(import.meta.url),repo=path.resolve(path.dirname(tool),'..');
const options=new Map();for(let i=2;i<process.argv.length;i++){const key=process.argv[i];assert(['--root','--out','--before','--source','--pipe-only','--recreate-only'].includes(key)&&!options.has(key),'unknown or repeated option: '+key);if(key==='--pipe-only'||key==='--recreate-only'){options.set(key,true);continue;}const value=process.argv[++i];assert(value&&!value.startsWith('--'),'missing value: '+key);options.set(key,value);}const option=(name,fallback)=>options.get(name)??fallback;const pipeOnly=options.has('--pipe-only');assert(!pipeOnly||(!options.has('--before')&&!options.has('--source')),'pipe-only does not read lifecycle snapshots');
const recreateOnly=options.has('--recreate-only');assert(!recreateOnly||(!pipeOnly&&!options.has('--before')&&!options.has('--root')&&!options.has('--source')),'recreate-only uses current production source');
const base=path.resolve(option('--root',path.join(repo,'../../../Build/Validation/VirtualInput-BugPriority-R103-20261016/failed-exit-integration')));
import {withMotionOutput,calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const workspace=path.resolve(repo,'../../..');
const requested=options.get('--out');
function readInput(file){
 const rel=path.relative(workspace,file);
 assert(rel&&!path.isAbsolute(rel)&&!rel.startsWith('..'+path.sep)&&rel!=='..','Input outside YMCC workspace');
 const stat=fs.lstatSync(file);
 assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=32*1024*1024&&path.relative(file,fs.realpathSync.native(file))==='','Invalid fixture input: '+file);
 return {file,data:fs.readFileSync(file)};
}
const before=path.resolve(option('--before',path.join(base,'before/native/main.cpp'))),now=path.resolve(option('--source',path.join(repo,'native/main.cpp')));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');const recreateTemplate=path.join(repo,'tools/fixtures/inputhost_failed_exit_lifecycle/recreate.cpp.in');const inputs=(recreateOnly?[now,tool,recreateTemplate,path.join(repo,'deps/json/json.hpp')]:pipeOnly?[tool]:[before,now,tool,path.join(repo,'tools/fixtures/inputhost_failed_exit_lifecycle/namespace.cpp.in'),path.join(repo,'deps/json/json.hpp')]).map(readInput);
if(!recreateOnly){
const pipeFixture=path.join(repo,'tools/fixtures/inputhost_failed_exit_lifecycle/pipe-retire.cpp');
const pipeHeader=path.join(repo,'native/input_host_pipe_transport.h');
inputs.push(...[pipeFixture,pipeHeader].map(readInput));
}
const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',{boundInheritedPath:true});
await withMotionOutput(workspace,requested,async out=>{
 if(/[%"!&|<>^\r\n]/.test(out))throw Error('Invalid compiler output path');
if(recreateOnly){
 const source=inputs[0].data.toString('utf8');
 const anchors=[...source.matchAll(/^static bool inputHostRecreatePreparedTarget\(bool\* ownedNegativeReceipt = nullptr,/gm)];
 assert.equal(anchors.length,1,'unique current Recreate definition required');
 const body=/^\}/gm;body.lastIndex=anchors[0].index;const end=body.exec(source);assert(end,'current Recreate closing brace required');
 const fragment=source.slice(anchors[0].index,end.index+1);
 const issues=[...source.matchAll(/^struct InputHostRecreateWrite \{[\s\S]*?^\};/gm)];
 assert.equal(issues.length,1,'unique current issue guard required');
 const issue=issues[0][0];
 fs.writeFileSync(path.join(out,'issue.inc'),issue,{flag:'wx'});
 fs.writeFileSync(path.join(out,'recreate.inc'),fragment,{flag:'wx'});
 fs.writeFileSync(path.join(out,'recreate.cpp'),inputs[2].data,{flag:'wx'});
 fs.writeFileSync(path.join(out,'json.hpp'),inputs[3].data,{flag:'wx'});
 const batch=path.join(out,'recreate.cmd');
 fs.writeFileSync(batch,preamble+'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /O2 /DNDEBUG recreate.cpp /Ferecreate.exe\r\nexit /b %errorlevel%\r\n',{flag:'wx'});
 const build=spawnSync('cmd.exe',['/d','/c','recreate.cmd'],{cwd:out,encoding:'utf8',windowsHide:true,timeout:60000});
 fs.writeFileSync(path.join(out,'recreate-build.log'),(build.stdout??'')+(build.stderr??''),{flag:'wx'});
 if(build.status!==0||build.error)console.error(build.error??(build.stdout+build.stderr));
 const run=build.status===0&&!build.error?spawnSync(path.join(out,'recreate.exe'),[],{cwd:out,encoding:'utf8',windowsHide:true,timeout:10000}):null;
 if(run)fs.writeFileSync(path.join(out,'recreate-run.log'),(run.stdout??'')+(run.stderr??''),{flag:'wx'});
 const expected=['RECREATE-failure-retains-accepted-ownership','RECREATE-failure-does-not-invent-ownership','RECREATE-success-prepares-and-neutralizes','RECREATE-neutral-failure-keeps-ownership','RECREATE-accepted-target-with-unproven-pin-must-not-send-neutral','RECREATE-revoked-neutral-retains-accepted-target-without-write',
  'RECREATE-no-write-desktop-takeover','RECREATE-no-write-stale-power','RECREATE-no-write-refused-claim','RECREATE-no-write-throwing-claim','RECREATE-no-write-already-issued','RECREATE-issue-only-once'];
 const observed=run?.stdout?.trim().split(/\r?\n/)??[];
 const unchanged=inputs.every(x=>sha(fs.readFileSync(x.file))===sha(x.data));
 const stagedUnchanged=[['recreate.cpp',inputs[2].data],['json.hpp',inputs[3].data],['recreate.inc',fragment],['issue.inc',issue]].every(([f,data])=>sha(fs.readFileSync(path.join(out,f)))===sha(data));
 const pass=unchanged&&stagedUnchanged&&run?.status===0&&!run.error&&JSON.stringify(observed)===JSON.stringify(expected.map(x=>'PASS '+x));
 const result={selection:'recreate-only',pass,fullLifecyclePassed:false,sourceUnchanged:unchanged,stagedUnchanged,inputs:inputs.map(x=>({file:x.file,sha256:sha(x.data)})),fragmentSha256:sha(fragment),issueSha256:sha(issue),buildExit:build.status,runExit:run?.status??null,observed,scope:'Release; actual current Recreate function; inert Host receipts and platform effects; no pipe, product or device execution'};
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(result));if(!pass)process.exitCode=1;return;
}
const mask=s=>s.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '));
const sourceRoots=new Map(inputs.slice(0,2).map(x=>[x.file,x.data.toString('utf8')]));
const bindings=[];
function range(source,from,to,label,file){assert(from>=0&&to>from,label);const code=source.slice(from,to);bindings.push({label,file,line:sourceRoots.get(file).slice(0,sourceRoots.get(file).indexOf(source)+from).split('\n').length,code,sha256:sha(code)});return {code,start:from,end:to};}
function block(source,pattern,label,file){const m=pattern.exec(mask(source));assert(m,label);const open=source.indexOf('{',m.index);let d=1,end=open+1,masked=mask(source);for(;d&&end<source.length;end++){if(masked[end]==='{')d++;if(masked[end]==='}')d--;}assert.equal(d,0,label);return range(source,m.index,end,label,file);}
function statement(source,marker,label,file){const at=source.indexOf(marker);assert(at>=0,label);return range(source,at,source.indexOf(';',at)+1,label,file);}
function chain(source,pattern,label,file){const first=block(source,pattern,label+'-first',file);let end=first.end;const masked=mask(source);for(;;){const tail=/^\s*else\s*(?:if\s*\([\s\S]*?\)\s*)?\{/.exec(masked.slice(end));if(!tail)break;const next=block(source.slice(end),/^\s*else\s*(?:if\s*\([\s\S]*?\)\s*)?\{/,label+'-tail-part',file);end+=next.end;}return range(source,first.start,end,label,file);}
function extract(input){const {file,data}=input,source=data.toString('utf8');const clear=block(source,/static void inputHostClearLocked\(\)\s*\{/,'clear-full',file);const start=block(source,/static bool inputHostStart\(\)\s*\{/,'start-full-binding',file);const stop=block(source,/static void inputHostStopLocked\(const char\* reason\)\s*\{/,'stop-full-binding',file);const recreate=block(source,/static bool inputHostRecreatePreparedTarget\(\)\s*\{/,'recreate-full',file);const transition=block(source,/static bool inputHostPersonaTransitionPending\(\)\s*\{/,'existing-transition-predicate',file);
 const old=block(start.code,/if \(g_inputHostProcess\)\s*\{/,'start-old-process',file);const tupleAt=start.code.indexOf('g_inputHostRunId = inputHostNewId();',old.end);assert(tupleAt>old.end);const post=range(start.code,old.end,tupleAt,'start-post-old-before-new-tuple',file);const tupleEnd=start.code.indexOf('g_inputHostSequence = 0;',tupleAt);assert(tupleEnd>tupleAt);const tuple=range(start.code,tupleAt,tupleEnd,'start-new-tuple',file);
 const q=block(start.code,/if \(g_inputHostReleaseQuarantined\)\s*\{/,'start-existing-quarantine-gate',file);const startAssign=statement(start.code,'g_inputHostProcess = pi.hProcess;','start-process-commit',file);
 const declNames=['const bool hadProcess =','const bool hadPreparedTarget =','const bool msiSdPinnedOwnership =','const bool targetMayExist =','const bool msiSdReleaseRequired ='];const declarations=declNames.map((m,i)=>statement(stop.code,m,'stop-ownership-'+i,file).code).join('\n');
 const transport=['const bool startupUnacknowledged =','const bool transportUsable =','const bool transportIdentityReady ='].map((m,i)=>statement(stop.code,m,'stop-transport-'+i,file).code).join('\n');
 const release=statement(stop.code,'const bool releaseProven =','release-proof-unchanged',file);const coreAt=stop.code.indexOf('bool localReleaseAck = false;');assert(coreAt>=0);const core=range(stop.code,coreAt,release.start,'actual-ordered-commands-through-process-wait',file);
 const visibility=chain(stop.code,/if \(msiSdReleaseRequired && !releaseProven\)\s*\{/,'actual-visibility-branch-chain',file);
 const hold=block(source,/static bool hidHideHoldPhysicalTransaction\(const char\* reason\)\s*\{/,'hold-full',file);
 const policies=['static bool inputHostStopRestoresVisibilityWithoutProof','static bool inputHostStopHoldsPhysicalVisibility'].map((m,i)=>block(source,new RegExp(m.replaceAll('(','\\(')+'\\(const char\\* reason\\)\\s*\\{'),'policy-'+i,file).code).join('\n');
 const writer=statement(source,'const bool hostFrameReady = g_inputHostProcess && g_inputHostPrepared','actual-writer-ready',file);
 const quarantineProbe=block(source,/static void inputHostReconcileQuarantine\(\)\s*\{/,'quarantine-existing-bus-probe',file);
 const quarantineClear=block(source,/static void inputHostReconcileQuarantineOnLifecycleThread\(\)\s*\{/,'quarantine-existing-lifecycle-clear',file);
 const settingRearm=block(source,/if \(virtualTargetChanged && targetEnabled\)\s*\{/,'existing-explicit-setting-rearm',file);
 const autoMatch=/static bool inputHostQuarantineAutoRecoveryRequired\([^)]*\)\s*\{/.exec(mask(source));
 const autoHelper=autoMatch?block(source,/static bool inputHostQuarantineAutoRecoveryRequired\([^)]*\)\s*\{/,'quarantine-auto-recovery-predicate',file).code:'static bool inputHostQuarantineAutoRecoveryRequired(){return false;}';

 const parts={QUARANTINE_AUTO:autoHelper,QUARANTINE_PROBE:quarantineProbe.code,QUARANTINE_CLEAR:quarantineClear.code,EXPLICIT_REARM:settingRearm.code,AUTO_HELPER_PRESENT:autoMatch?"true":"false",POLICIES:policies,HOLD:hold.code,CLEAR:clear.code,TRANSITION:transition.code,RECREATE:recreate.code,STOP_DECLS:declarations,STOP_TRANSPORT_DECLS:transport,STOP_ORDERED_AND_WAIT:core.code,STOP_RELEASE:release.code,STOP_VISIBILITY:visibility.code,START_QUARANTINE:q.code,START_OLD_PROCESS:old.code,START_POST_OLD:post.code,START_TUPLE:tuple.code,START_ASSIGN:startAssign.code,WRITER_READY:writer.code};
 return {file,sha256:sha(data),autoRecoveryHelperPresent:Boolean(autoMatch),parts,features:{retainLiveOrQuarantine:/if\s*\(g_inputHostProcess\s*!=\s*nullptr\s*\|\|\s*g_inputHostReleaseQuarantined\)/.test(clear.code),retireBeforeWait:core.code.indexOf('if (!shutdownAck)')>=0&&core.code.indexOf('if (!shutdownAck)')<core.code.indexOf('ymStartHostExitWait('),postOldProcessGate:/if\s*\(g_inputHostProcess\)/.test(post.code),recreateRetainsPrior:/if\s*\(recreated\)\s*g_inputHostPrepared\s*=\s*true;/.test(recreate.code),orphanWaitUpdatesExit:/hostExitConfirmed\s*=\s*terminatedWait\s*==\s*WAIT_OBJECT_0;/.test(core.code)}};
}
fs.mkdirSync(path.join(out,'source/native'),{recursive:true});
fs.writeFileSync(path.join(out,'source/native/input_host_pipe_transport.h'),inputs.at(-1).data);
fs.writeFileSync(path.join(out,'pipe-fixture.cpp'),inputs.at(-2).data);
const profiles=[];let current=null;
if(!pipeOnly){
const baseline=extract(inputs[0]);current=extract(inputs[1]);
const fixtureTemplate=inputs[3].data.toString('utf8');function render(which,name){let cpp=fixtureTemplate.replace(/@@([A-Z_]+)@@/g,(_,label)=>{assert(label in which.parts,label);return which.parts[label];});assert(!cpp.includes('@@'));return 'namespace '+name+' {\n'+cpp+'\n}\n';}
const cpp='#include <atomic>\n#include <string>\n#include <vector>\n#include <algorithm>\n#include <mutex>\n#include <iostream>\n#include "json.hpp"\nusing json=nlohmann::json;\n'+render(baseline,'Before')+render(current,'Current')+'int main(){auto old=Before::runSuite(),cur=Current::runSuite();json result={{"before",old},{"current",cur},{"realHostOrSdkExecuted",false}};std::cout<<result.dump()<<"\\n";return old.at("failures").get<unsigned>()>0?0:2;}\n';
fs.writeFileSync(path.join(out,'fixture.cpp'),cpp);fs.writeFileSync(path.join(out,'source-bindings.json'),JSON.stringify({baseline:{file:baseline.file,sha256:baseline.sha256},current:{file:current.file,sha256:current.sha256},bindings},null,2)+'\n');fs.writeFileSync(path.join(out,'source-features.json'),JSON.stringify({baseline:baseline.features,current:current.features},null,2)+'\n');
fs.mkdirSync(path.join(out,'source'),{recursive:true});fs.writeFileSync(path.join(out,'source/main.cpp'),inputs[1].data);
for(const mode of ['Release','Checked']){const cmd=path.join(out,mode+'.cmd');fs.writeFileSync(cmd,preamble+'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX '+(mode==='Release'?'/MT /O2 /DNDEBUG':'/MTd /Od /D_DEBUG')+' /I"'+path.join(repo,'deps/json')+'" "'+path.join(out,'fixture.cpp')+'" /Fo"'+path.join(out,mode+'.obj')+'" /Fe"'+path.join(out,mode+'.exe')+'"\r\nexit /b %errorlevel%\r\n');const b=spawnSync('cmd.exe',['/d','/c',cmd],{cwd:out,encoding:'utf8',windowsHide:true,timeout:60000});fs.writeFileSync(path.join(out,mode+'-build.log'),(b.stdout??'')+(b.stderr??''));if(b.status!==0)throw Error(mode+' compile failed; see '+path.join(out,mode+'-build.log'));const r=spawnSync(path.join(out,mode+'.exe'),[],{cwd:out,encoding:'utf8',windowsHide:true,timeout:10000});fs.writeFileSync(path.join(out,mode+'-run.log'),(r.stdout??'')+(r.stderr??''));let result;try{result=JSON.parse(r.stdout.trim());}catch{throw Error(mode+' invalid fixture result');}profiles.push({mode,exit:r.status,result});}
}
const pipeProfiles=[];
for(const mode of ['Release','Checked']) {
 const batch=path.join(out,'pipe-'+mode+'.cmd');
 fs.writeFileSync(batch,preamble+'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX '+(mode==='Release'?'/MT /O2 /DNDEBUG':'/MTd /Od /D_DEBUG')+' "'+path.join(out,'pipe-fixture.cpp')+'" /Fo"'+path.join(out,'pipe-'+mode+'.obj')+'" /Fe"'+path.join(out,'pipe-'+mode+'.exe')+'"\r\nexit /b %errorlevel%\r\n');
 const built=spawnSync('cmd.exe',['/d','/c',batch],{cwd:out,encoding:'utf8',windowsHide:true,timeout:60000});
 fs.writeFileSync(path.join(out,'pipe-'+mode+'-build.log'),(built.stdout??'')+(built.stderr??''));
 if(built.status!==0)throw Error('pipe '+mode+' build failed: '+(built.error??(built.stdout+built.stderr)));
 const run=spawnSync(path.join(out,'pipe-'+mode+'.exe'),[],{cwd:out,encoding:'utf8',windowsHide:true,timeout:10000});
 fs.writeFileSync(path.join(out,'pipe-'+mode+'-run.log'),(run.stdout??'')+(run.stderr??''));
 pipeProfiles.push({mode,exit:run.status,result:JSON.parse(run.stdout.trim())});
}
const stable=inputs.every(x=>sha(fs.readFileSync(x.file))===sha(x.data));const pass=stable&&(pipeOnly||(Object.values(current.features).every(Boolean)&&profiles.every(x=>x.exit===0&&x.result.current.failures===0)))&&pipeProfiles.every(x=>x.exit===0&&x.result.failures===0&&x.result.cases===16&&x.result.blockedBeforeDisconnect===16&&x.result.eofOrDisconnectAfterOwnedClose===16&&x.result.commandsRejectedAfterClose===16);
const result={at:new Date().toISOString(),pass,selection:pipeOnly?'pipe-only':'full',lifecycleExecuted:!pipeOnly,fullLifecyclePassed:!pipeOnly&&pass,sourceStable:stable,sourceFeatures:current?.features??null,autoRecoveryHelperPresent:current?.autoRecoveryHelperPresent??null,profiles,pipeProfiles,inputs:inputs.map(x=>({file:x.file,sha256:sha(x.data)})),scope:pipeOnly?'Original isolated local named-pipe retirement only; lifecycle fragments NOT_RUN.':'Actual extracted Clear/Recreate/transition functions; exact Stop ordered-command/wait/visibility and Start old-process/post-Stop/new-tuple/process-assignment fragments. EOF and cleanup, liveness, requests, endpoint facts and creation are deterministic inert stubs. Not full native lifecycle, real Host/SDK/device/field self-recovery.',productionChangedByTool:false};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({pass,selection:pipeOnly?'pipe-only':'full',lifecycleExecuted:!pipeOnly,fullLifecyclePassed:!pipeOnly&&pass,sourceStable:stable,sourceFeatures:current?.features??null,autoRecoveryHelperPresent:current?.autoRecoveryHelperPresent??null,pipeProfiles,profiles:profiles.map(x=>({mode:x.mode,beforeFailures:x.result.before.rows.filter(r=>!r.pass).map(r=>r.name),currentFailures:x.result.current.rows.filter(r=>!r.pass)}))},null,2));if(!pass)process.exitCode=1;
});
