// Executes the actual shipped queue/TSX and source mutations. No Steam or hardware IO.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';
import {calibrationFixtureChildEnvironment,makeFreshCalibrationFixtureOutput,reclaimOwnedFixtureScratch} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
export function sliderStabilityTests(root,out){
 fs.mkdirSync(out,{recursive:true});const runs=[],childEnv=calibrationFixtureChildEnvironment(out);
 const run=(name,script,extra={},expected=null)=>{
  const started=performance.now(),client=script==='decky_sidebar_client_selftest.mjs';
  let consumer=path.join(root,'tools',script),mutationConsumer=null;
  if(expected){const original=fs.readFileSync(consumer,'utf8'),signature=client?'async function check(name,action) {':'async function check(name,fn){';assert.equal(original.split(signature).length-1,1,name+' original check boundary must be unique');assert(original.includes(expected),name+' original negative assertion missing');let selected=original.replace(signature,signature+'if(name!=='+JSON.stringify(expected)+')return;');for(const helper of ['decky_task_paths.mjs','decky_game_memory_store.mjs'])selected=selected.replaceAll("'./fixtures/"+helper+"'",JSON.stringify(pathToFileURL(path.join(root,'tools/fixtures',helper)).href));selected=selected.replace("const root = path.resolve(import.meta.dirname, '..');",'const root = '+JSON.stringify(root)+';');const file=path.join(out,name+'.consumer.mjs');fs.writeFileSync(file,selected,{flag:'wx'});mutationConsumer={path:file,sha256:crypto.createHash('sha256').update(selected).digest('hex'),originalPath:consumer,originalSha256:crypto.createHash('sha256').update(original).digest('hex'),selectedCase:expected,selection:'exact original assertion; original action and timing unchanged'};consumer=file;}
  const result=spawnSync(process.execPath,[consumer,...(client?['--stdout']:[])],{cwd:root,encoding:'utf8',windowsHide:true,timeout:20000,env:{...childEnv,YMCC_DECKY_ARTIFACT_ROOT:path.join(out,name),...extra}});
  const text=(result.stdout||'')+(result.stderr||''),processReceipt={name,script,mutationConsumer,elapsedMs:performance.now()-started,timeoutMs:20000,exitCode:result.status,signal:result.signal,error:result.error?{name:result.error.name,code:result.error.code,message:result.error.message}:null,negative:!!expected,expectedFailure:expected};
  fs.writeFileSync(path.join(out,name+'.log'),text,{flag:'wx'});fs.writeFileSync(path.join(out,name+'.process.json'),JSON.stringify(processReceipt,null,2)+'\n',{flag:'wx'});
  if(expected)assert(result.status===1&&text.includes(expected),name+' must fail at its specific product regression: '+text);else assert.equal(result.status,0,name+': '+text);
  const receipt=client?JSON.parse(result.stdout):null;
  if(client&&expected)assert(receipt.failed===1&&receipt.results.length===1&&receipt.results[0].name===expected&&receipt.results[0].status==='failed',name+' structured failure must match the selected assertion');
  runs.push({...processReceipt,passed:true,failure:expected});return receipt;
 };

 const inputs=[['queue-drop-draft','decky-plugin/src/performanceIntentQueue.ts','const intent=this.pending??this.applying;','const intent=this.pending;','YMCC_PERFORMANCE_QUEUE_SOURCE_OVERRIDE','decky_performance_intent_selftest.mjs','displayed TDP stays at the chosen value throughout a delayed native reply'],['queue-confirm-too-early','decky-plugin/src/performanceIntentQueue.ts','if(!this.deps.confirmOnSnapshot){','if(true){','YMCC_PERFORMANCE_QUEUE_SOURCE_OVERRIDE','decky_performance_intent_selftest.mjs','success receipt before readback keeps the chosen TDP until the fresh snapshot confirms it'],['layout-add-status-row','decky-plugin/src/index.tsx','      {/* 锁帧 */}',null,'YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','TDP editing and applying preserve the actual product row count and optimistic value'],["reply-notice-add-row","decky-plugin/src/index.tsx","<PanelSectionRow><div role=\"status\" className=\"ymcc-decky-notice\" style={{minHeight:24,boxSizing:'border-box'}}>{!snapshot?.ready&&snapshot?.notice?snapshot.notice:state.notice&&state.notice!==snapshot?.notice?state.notice:'\\u00a0'}</div></PanelSectionRow>","{!!state.notice&&state.notice!==snapshot?.notice&&<PanelSectionRow><div role=\"status\" className=\"ymcc-decky-notice\">{state.notice}</div></PanelSectionRow>}","YMCC_SLIDER_SOURCE_OVERRIDE","decky_sidebar_slider_drag_selftest.mjs","actual MirrorClient reply notice and later snapshot never insert or remove product rows"],['toggle-remount','decky-plugin/src/PerformanceControls.tsx','key={c.key} controlled={true}','key={c.key+view.sourceRevision+blocked}','YMCC_PERFORMANCE_CONTROL_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','unrelated TDP saves keep native toggle identity and use Steam controlled values']];

 inputs.push(
  ['reentry-old-change','decky-plugin/src/index.tsx','if(ownsPerformanceInteraction()&&!disabled&&snapshot)','if(!disabled&&snapshot)','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','a late slider change from the previous Big Picture page cannot enqueue an edit after reentry'],
  ['power-old-release','decky-plugin/src/index.tsx','if(!ownsSliderSource())return;if(ownsPerformanceInteraction())performanceChoice.end();','if(ownsPerformanceInteraction())performanceChoice.end();','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','background intent: old power release cannot end current TDP drag'],
  ['reentry-old-release','decky-plugin/src/index.tsx','if(ownsPerformanceInteraction())performanceChoice.end();','performanceChoice.end();','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','a previous page release cannot end the new page held TDP gesture'],
  ['unmount-keeps-authority','decky-plugin/src/index.tsx','performancePage.current.visible=false; performancePage.current={visible:false,focusClaimed:true}; if (menu.current?.timer) clearTimeout(menu.current.timer); menu.current = null; intents.detach();','if (menu.current?.timer) clearTimeout(menu.current.timer); menu.current = null;','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','unmounted Content callbacks cannot edit the replacement Content in the same loaded plugin'],
  ['reentry-old-begin','decky-plugin/src/index.tsx','if(ownsPerformanceInteraction())performanceChoice.begin();','performanceChoice.begin();','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','a previous page begin cannot cancel the replacement page released TDP deadline']
 );
 inputs.push(
  ['inactive-page-revokes-visibility','decky-plugin/src/mirrorClient.ts','\n    visible=this.visibleOwners.size>0;','\n    visible=!!visible;','YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','mounting an inactive QAM page cannot clear the active page authenticated snapshot'],
  ['pages-share-intent-queue','decky-plugin/src/index.tsx','if(!intentsRef.current)intentsRef.current=createContentIntents();','if(!intentsRef.current)intentsRef.current=(window.__YMCC_FIXTURE_SHARED_INTENTS__??=createContentIntents());','YMCC_SLIDER_SOURCE_OVERRIDE','decky_sidebar_slider_drag_selftest.mjs','hiding a different QAM page cannot cancel the active page held TDP gesture']
 );
 inputs.push(
  ['transport-unsent','decky-plugin/src/mirrorClient.ts','if(this.pending!==ownedPending||!ownsTransport()||!this.bindingStillPublished()){','if(!this.bindingStillPublished()){','YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','decky_sidebar_client_selftest.mjs','a busy observer rebind cannot forward an old write into the replacement broker'],
  ['transport-old-send-failure','decky-plugin/src/mirrorClient.ts',/catch \{(\r?\n[ \t]*)if\(this\.pending!==ownedPending\|\|!ownsTransport\(\)\)return;[ \t]*\r?\n[ \t]*(this\.disconnect\('发送失败，结果未确认)/g,'catch {$1$2','YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','decky_sidebar_client_selftest.mjs','an old send throwing after rebind cannot close the new healthy broker'],
  ['transport-timeout-new-run','decky-plugin/src/mirrorClient.ts',"if(ownsTransport()&&this.snapshotWanted()&&this.pending===null)this.requestSnapshot(transport,snap.runId,'operation-timeout');","if(this.socket)this.requestSnapshot(this.socket,snap.runId,'operation-timeout');",'YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','decky_sidebar_client_selftest.mjs','a timeout observer rebind cannot send the old run snapshot request through a new broker'],
  ['transport-timeout-hidden','decky-plugin/src/mirrorClient.ts','ownsTransport()&&this.snapshotWanted()&&this.pending===null','ownsTransport()&&this.pending===null','YMCC_MIRROR_CLIENT_SOURCE_OVERRIDE','decky_sidebar_client_selftest.mjs','a timeout observer hiding the last page cannot restart paused passive snapshot demand']
 );
 // Validate every mutation before starting any original producer.
 const prepared=inputs.map(([name,relative,from,to,key,script,failure])=>{let source=fs.readFileSync(path.join(root,relative),'utf8');if(name==='layout-add-status-row'){const marker="status={performancePending?.phase==='confirming'?'等待状态确认…':performancePending?.phase==='applying'?'正在应用…':performancePending?'松开后 2 秒应用':''}";assert.equal(source.split(marker).length-1,1,name+' mutation anchor must be unique');const line=source.split('\n').find(l=>l.includes(marker));assert(line);source=source.replace(line,line+'\n      {!!performancePending&&<PanelSectionRow><div role="status">松开后 2 秒应用当前调整</div></PanelSectionRow>}');}else{const count=typeof from==='string'?source.split(from).length-1:[...source.matchAll(from)].length;assert.equal(count,1,name+' mutation anchor must be unique');source=source.replace(from,to);}
 if(name.startsWith('reentry-old-')){
  // A fresh panel receipt also blocks retired callbacks after reentry.
  // Remove both guards for this callback only. Keep the same-page power
  // regression above independent of the page guard.
  const unguarded='if(!ownsSliderSource())return;'+to;
  assert.equal(source.split(unguarded).length,2,name+' combined ownership check must be unique');
  source=source.replace(unguarded,to);
 }
 if(name==='transport-unsent'){
  // The terminal send checks also fence the retired mock transport.
  // Keep the publication check between them intact.
  const finalFence=/if\(this\.pending!==ownedPending\|\|!ownsTransport\(\)\)return;(\r?\n[ \t]*if\(!this\.bindingStillPublished\(\)\)\{\r?\n[ \t]*if\(this\.pending===ownedPending&&ownsTransport\(\)\)this\.rejectUnsentBinding\(unsent\);\r?\n[ \t]*return;\r?\n[ \t]*\}\r?\n[ \t]*)if\(!this\.canSend\(transport,unsent\)\)return;/g;
  assert.equal([...source.matchAll(finalFence)].length,1,name+' final send checks must be unique');
  source=source.replace(finalFence,'$1');
  const afterSendCheck=/if\(this\.pending!==ownedPending\|\|!ownsTransport\(\)\)return;(?=\r?\n[ \t]*if\(!sameWriteView\(ownedPending,this\.state\.snapshot\)\))/g;
  assert.equal([...source.matchAll(afterSendCheck)].length,1,name+' ownership before the game check must be unique');
  source=source.replace(afterSendCheck,'');
 }
 if(name==='transport-timeout-new-run'||name==='transport-timeout-hidden'){
  // Keep the probe, publication and socket checks for every source.
  const admission='if(this.binding?.runId!==runId||!this.bindingStillPublished()||!this.canSend(socket))return;';
  const finalFence='if(demandEpoch!==this.snapshotDemandEpoch||this.probe!==probe||!this.snapshotWanted()||this.binding?.runId!==runId||!this.canSend(socket))return;';
  assert.equal(source.split(finalFence).length,2,name+' final snapshot fence must be unique');
  if(name==='transport-timeout-new-run'){
   assert.equal(source.split(admission).length,2,name+' snapshot admission fence must be unique');
   const staleRun='this.binding?.runId!==runId';
   const exceptTimeout="(source!=='operation-timeout'&&"+staleRun+")";
   source=source.replace(admission,admission.replace(staleRun,exceptTimeout));
   source=source.replace(finalFence,finalFence.replace(staleRun,exceptTimeout));
  }else{
   const beforeSteam='if(demandEpoch!==this.snapshotDemandEpoch||this.probe!==probe||!this.snapshotWanted())return;';
   assert.equal(source.split(beforeSteam).length,2,name+' pre-observation fence must be unique');
   const afterBinding='this.probe!==probe||!this.snapshotWanted())return;';
   for(const fence of [beforeSteam,finalFence,afterBinding]){
    assert.equal(source.split(fence).length,2,name+' timeout demand guard must be unique');
    source=source.replace(fence,fence.replace('!this.snapshotWanted()',"(source!=='operation-timeout'&&!this.snapshotWanted())"));
   }
  }
 }
 if(name==='transport-timeout-hidden'){
  const restore=/(reject\(new Error\('操作结果未确认'\)\);\r?\n[ \t]*if\(expired\.tdp\)this\.noteTdp\(expired\.tdp,'reply-timeout'\);\r?\n[ \t]*if\(ownsTransport\(\)\)\{\r?\n[ \t]*this\.resumeDeferredOpening\(transportEpoch\);\r?\n)[ \t]*if\(ownsTransport\(\)\)this\.syncSnapshotDemand\(true\);\r?\n/g;
  assert.equal([...source.matchAll(restore)].length,1,name+' passive restoration must follow timeout rejection and TDP diagnostic');
  source=source.replace(restore,'$1');
 }return{name,relative,key,script,failure,source};});
 run('queue-current','decky_performance_intent_selftest.mjs');run('tsx-current','decky_sidebar_slider_drag_selftest.mjs');const clientResult=run('client-current','decky_sidebar_client_selftest.mjs');
 for(const{name,relative,key,script,failure,source}of prepared){const file=path.join(out,name+path.extname(relative));fs.writeFileSync(file,source,{flag:'wx'});run(name,script,{[key]:file},failure);}
 const queueResult=JSON.parse(fs.readFileSync(path.join(out,'queue-current/validation/PERFORMANCE-INTENT-QUEUE.json'),'utf8')),tsxResult=JSON.parse(fs.readFileSync(path.join(out,'tsx-current/validation/SLIDER-DRAG-REGRESSION.json'),'utf8'));
 const report={passed:true,runs,cases:{queue:queueResult.cases,tsx:tsxResult.cases,client:clientResult.cases,negative:inputs.length},sameModuleQamReentry:true,multiPageOwnership:true,actualProductionSources:true,sourceHashes:Object.fromEntries(['decky-plugin/src/performanceIntentQueue.ts','decky-plugin/src/PerformanceControls.tsx','decky-plugin/src/index.tsx','tools/decky_performance_intent_selftest.mjs','tools/decky_sidebar_slider_drag_selftest.mjs','tools/decky_sidebar_client_selftest.mjs','tools/fixtures/decky_game_memory_store.mjs','tools/fixtures/decky_task_paths.mjs','tools/decky_slider_stability_selftest.mjs','decky-plugin/src/mirrorClient.ts','decky-plugin/src/steamRunningContext.ts'].map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')])),realSteamActions:0,hardwareWrites:0};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const root=path.resolve(import.meta.dirname,'..'),requested=process.argv[2]||process.env.YMCC_DECKY_ARTIFACT_ROOT;
 if(requested)console.log(JSON.stringify(sliderStabilityTests(root,path.resolve(requested))));
 else{
  const out=makeFreshCalibrationFixtureOutput(root,path.join(root,'.decky-slider-stability-scratch'));
  const identity=fs.lstatSync(out,{bigint:true});
  let report,reclaimed;
  try{report=sliderStabilityTests(root,out);}
  finally{
   reclaimed=reclaimOwnedFixtureScratch(root,out,identity,'Decky slider stability scratch slot');
   if(!report)console.error(JSON.stringify({artifactMode:'ephemeral',reclaimed}));
  }
  console.log(JSON.stringify({...report,artifactMode:'ephemeral',reclaimed}));
 }
}
