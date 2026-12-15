import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {createMemoryHost} from './ymcc_sim/global/monitor-notice-lifecycle/memory-boundary.mjs';

const root=path.resolve(import.meta.dirname,'..');
const [option,out,...extra]=process.argv.slice(2);
const receiptOnly=option==='--receipt-only'&&out===undefined;
assert(receiptOnly||(option==='--out'&&out&&path.isAbsolute(out)&&!extra.length&&!fs.existsSync(out)),
 'Use --receipt-only or --out with an absolute, new directory');
if(!receiptOnly)fs.mkdirSync(out,{recursive:true});
const require=createRequire(path.join(root,'package.json'));
const {outputFiles,metafile}=await require('esbuild').build({
 stdin:{resolveDir:root,loader:'ts',contents:`
  export {startMonitorNoticeHost} from './src/bridge/monitorNoticeHost';
  export {SHORTCUT_FEEDBACK_EVENT} from './src/bridge/shortcutActionFeedback';
  export {setLogSink} from './src/bridge/ipc';
  export {acceptMouseModeState} from './src/bridge/mouseModeState';
  export {getSharedPowerLifecycleDiagnostics,getSharedPowerLifecycle} from './src/bridge/powerLifecycleState';
  export {CONTROLLER_SHORTCUT_ACTIONS,NATIVE_DEFAULT_SHORTCUTS} from './src/bridge/controllerShortcutRules';`},
 absWorkingDir:root,bundle:true,write:false,platform:'browser',format:'iife',globalName:'NoticeLifecycleActual',target:'es2022',metafile:true,
});
const h=createMemoryHost(outputFiles[0].text);
const frames=id=>h.trace.filter(e=>e.type==='native.request'&&e.cmd==='monitorNotice.frame'&&(!id||e.args.frame.feedback.id===id));
const actionIds=[...new Set([
 ...h.api.NATIVE_DEFAULT_SHORTCUTS.map(row=>row.actionId),
 ...h.api.CONTROLLER_SHORTCUT_ACTIONS.filter(row=>row.available||row.id==='radial.summon').map(row=>row.id.startsWith('keyboard.')?'keyboard.sequence':row.id),
])].sort();
assert(actionIds.includes('keyboard.sequence')&&actionIds.includes('mouse.toggle')&&actionIds.includes('window.summon'));
const checks=[],localNoticeChecks=[];
try {
 await h.ready();
 const mouseFrames=()=>frames().filter(e=>e.args.frame.feedback.actionId==='monitor.mouseMode');
 const mode={ok:true,mode:'auto',provider:'ymcc',stateKnown:true,controlAllowed:true,pending:false};
 let scope=[1,0,1];
 const observe=async (state,sequence,noticePowerScope=scope)=>{h.api.acceptMouseModeState({...mode,...state,sequence,noticePowerScope});await h.clock.flush();};
 await observe({on:true,scene:'desktop'},1);
 assert.equal(mouseFrames().length,0,'startup mouse state is silent');
 await observe({on:false,scene:'external'},2);
 assert.equal(mouseFrames().length,1);
 const mouse=mouseFrames()[0].args.frame.feedback;
 assert.equal(mouse.title,'手柄模式');assert.equal(mouse.value.text,'gamepad');
 assert.equal(mouse.expiresAtUnixMs-mouse.occurredAtUnixMs,2500);
 await observe({on:false,scene:'external'},3);
 assert.equal(mouseFrames().length,1,'repeated state never sends or renews the notification');
 await h.clock.advance(2501);
 assert.equal(h.host.inspect().state.current,null);
 await observe({on:false,scene:'ymcc'},4);await observe({on:true,scene:'desktop'},5);
 assert.equal(mouseFrames().length,1,'YMCC visit and restore stay silent');
 await observe({on:false,scene:'external'},6);
 await h.clock.advance(2501);
 await observe({on:true,scene:'desktop'},7);
 assert.equal(mouseFrames().length,3);assert.equal(mouseFrames().at(-1).args.frame.feedback.title,'鼠标模式');
 await h.clock.advance(2501);
 h.publishPowerSnapshot({phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:3,publicationRevision:3,
  hardwareWritesAllowed:true,known:true,inputReady:true,notificationPending:false});await h.clock.flush();
 const retired=scope;scope=[1,1,3];
 await observe({on:false,scene:'external'},8,retired);
 assert.equal(mouseFrames().length,3,'late event in the same generation but from a retired suspend serial must be silent');
 await observe({on:true,scene:'desktop'},9);
 assert.equal(mouseFrames().length,3,'first current observation establishes a quiet baseline');
 await observe({on:false,scene:'external'},10,[1,1,2]);
 await observe({on:false,scene:'external'},11,null);
 assert.equal(mouseFrames().length,3,'retired notification sequence or absent scope cannot present');
 await observe({on:false,scene:'external'},12);
 assert.equal(mouseFrames().length,4,'late or unscoped events cannot hide the next current transition');
 await h.clock.advance(2501);
 for(const actionId of actionIds)for(const state of ['applied','pending','failed']){
  const value=h.feedback({actionId,state,value:undefined,...(actionId==='power.tdpAdjust'?{powerPublicationRevision:3}:{})});await h.clock.flush();
  const posts=frames(value.id);assert.equal(posts.length,1,`${actionId}/${state}`);
  assert.equal(posts[0].args.frame.feedback.actionId,actionId);
  assert.equal(posts[0].args.frame.feedback.state,state);
  h.emit(h.api.SHORTCUT_FEEDBACK_EVENT,value);await h.clock.flush();
  assert.equal(frames(value.id).length,1,`${actionId}/${state} duplicate`);
  checks.push({actionId,state,posted:1});
 }
 const local={...h.preferences,ymcc:{...h.preferences.ymcc,dragLocked:true}};
 h.host.update(local);await h.clock.flush();
 const notice=h.host.inspect().state.current;
 assert.equal(notice?.actionId,'monitor.dragLock');
 assert.equal(frames(notice.id).length,1);
 const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:3,publicationRevision:4,
  hardwareWritesAllowed:true,known:true,inputReady:true,notificationPending:false};
 h.publishPowerSnapshot(ready);await h.clock.flush();
 h.theme();await h.clock.flush();
 const previousFrames=frames(notice.id).length;
 assert(previousFrames>1,'metadata-only advance preserves a current local notice redraw');
 h.publishPowerSnapshot({...ready,publicationRevision:5,observedNotificationSequence:4});await h.clock.flush();
 h.theme();await h.clock.flush();
 assert.equal(frames(notice.id).length,previousFrames,'old local notice cannot redraw with a newer notification scope');
 assert.equal(h.host.inspect().state.current,null,'retired local notice cannot occupy the new scope');
 h.host.update({...local,ymcc:{...local.ymcc,dragLocked:false}});await h.clock.flush();
 const replacement=h.host.inspect().state.current;
 assert.equal(replacement?.actionId,'monitor.dragLock');
 assert.equal(frames(replacement.id).length,1,'new local event still presents in the new scope');
 localNoticeChecks.push('first current presentation','metadata redraw','notification retirement and no redraw','successor presentation');
 const currentPower={...ready,publicationRevision:5,observedNotificationSequence:4};
 h.publishPowerSnapshot({...currentPower,notificationPending:true});
 h.setPowerReadSnapshot(currentPower);
 await h.clock.flush();
 assert.equal(h.api.getSharedPowerLifecycle()?.publicationAdmissionReused,true,'production coordinator must readmit the same Native stamp');
 await h.ready();
 for(const [actionId,fields] of [['power.tdpAdjust',{powerPublicationRevision:5}],['window.summon',{}]]){
  const stale=h.feedback({actionId,...fields});await h.clock.flush();
  assert.equal(frames(stale.id).length,0,'receipt on a reused stamp cannot show '+actionId);
 }
 h.publishPowerSnapshot({...currentPower,publicationRevision:6});await h.clock.flush();
 const fresh=h.feedback({actionId:'power.tdpAdjust',powerPublicationRevision:6});await h.clock.flush();
 assert.equal(frames(fresh.id).length,1,'a fresh stamp can present a current receipt');
 localNoticeChecks.push('reject ambiguous native receipts on same-stamp readmission','fresh native receipt after readmission');
 const before=frames().length;
 h.host.update({...h.preferences,popupEnabled:false});await h.clock.flush();
 h.feedback({actionId:'window.summon'});await h.clock.flush();
 await observe({on:true,scene:'desktop'},13);
 assert.equal(frames().length,before,'disabled popup setting must be respected');
}finally{
 h.stop();await h.lateReplies();await h.clock.advance(12000);
 if(!receiptOnly)fs.writeFileSync(path.join(out,'trace.json'),JSON.stringify(h.trace,null,2));
}
const remaining=h.snapshot().remainingOwnedResources;
assert(Object.values(remaining).every(count=>count===0),'notice host must release resources');
const files=[...Object.keys(metafile.inputs),path.relative(root,import.meta.filename),'tools/ymcc_sim/global/monitor-notice-lifecycle/memory-boundary.mjs'];
const sourceHashes=Object.fromEntries(files.filter(file=>fs.existsSync(path.resolve(root,file))).map(file=>[file,createHash('sha256').update(fs.readFileSync(path.resolve(root,file))).digest('hex')]));
const report={pass:true,actionIds,checks,localNoticeChecks,remaining,sourceHashes,scope:'Production notice host, native frame arguments and editor action catalog; emulated WebView/native window boundary, no physical input'};
if(receiptOnly)console.log(JSON.stringify(report));
else{
 fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(report,null,2));
 console.log(`Notice host: ${checks.length} outcome cases across ${actionIds.length} shortcut actions passed`);
}
