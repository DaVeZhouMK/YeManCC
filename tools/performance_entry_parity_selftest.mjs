// Actual Vue commit, shipped Decky controls/actions and the original scheduler share one memory hardware boundary.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createPerformanceMemoryFixture,evaluatePerformanceModule as evaluate,models,frames} from './fixtures/performance_memory_fixture.mjs';
import {preparePerformanceEvidence} from './fixtures/performance_entry_evidence.mjs';
const index=process.argv.indexOf('--out-dir');
const output=index>=0?process.argv[index+1]:undefined;
assert(index<0||output&&!output.startsWith('--'),'--out-dir requires a directory within the workspace');
if(process.argv.includes('--power-schemes-only')) {
 const {verifyPowerSchemes}=await import('./fixtures/performance_power_schemes/verify.mjs');
 const report=await verifyPowerSchemes({output,wakeOnly:process.argv.includes('--wake-only')});
 console.log(JSON.stringify(report,null,2));
 process.exit(report.pass?0:1);
}
const writeEvidence=preparePerformanceEvidence(index>=0?output:process.argv[2]?.startsWith('--')?undefined:process.argv[2],
 'performance-entry-parity.json',{allowExisting:true});
const require=createRequire(path.resolve('package.json')),ts=require('typescript');
const clone=x=>structuredClone(x),read=file=>fs.readFileSync(file,'utf8');
const mirrorModel=evaluate(read('decky-plugin/src/performanceModel.ts'));
const actions=evaluate(read('src/bridge/deckyPerformanceActions.ts'),{'../../decky-plugin/src/performanceModel':mirrorModel,'./performanceControls':models});
const lockModule=()=>evaluate(read('src/bridge/quickActionLock.ts'));
const React={Fragment:'fragment',createElement:(type,props,...children)=>({type,props:{...props,children}}),useState:v=>[v,()=>{}],useEffect(){}};
const DFL={Focusable:'focusable',PanelSectionRow:'row',SliderField:'slider',ToggleField:'toggle'};
const controls=evaluate(read('decky-plugin/src/PerformanceControls.tsx'),{'./performanceModel':mirrorModel,'./AnchoredDropdown':{AnchoredDropdown:'dropdown'}},{SP_REACT:React,DFL},'tsx');
function descendants(node){if(!node)return[];if(Array.isArray(node))return node.flatMap(descendants);if(typeof node!=='object')return[];return[node,...descendants(node.props?.children)]}
function vueEditor(f,scope) {
 const script=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(read('src/components/ContinuousPerformancePanel.vue'))[1];
 const ast=ts.createSourceFile('panel.ts',script,ts.ScriptTarget.Latest,true);
 const methods=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['merge','change','commit','flushRefresh','finishSave','sameEditContext','commitChoice','tdpCeiling','saveFrame'].includes(n.name?.text)).map(n=>n.getText(ast)).join('\n');
 let lastNotice='';
 async function run(invoke){
  const snapshot={value:await f.schedule.getContinuousPerformanceSnapshot(scope)},note={value:''};
  const module=evaluate('let pending=null,draftRevision=0,writingScheme,readEpoch=0,refreshPending=false;const alive=true,epoch=0,contextInvalidated=false,editingInput=null;\n'+methods+'\nexport {commit,tdpCeiling,saveFrame};',{}, {
   props:{readonlyPreview:false},usesNativePerformancePower:()=>false,snapshot,powerScheme:{get value(){return snapshot.value?.powerScheme??'yeman'}},cpuManaged:{get value(){return snapshot.value.bank.mode!=='manual'||snapshot.value.powerScheme==='yeman'}},draft:{value:clone(snapshot.value.bank)},saving:{value:false},removalBusy:{value:false},note,
   savingChoice:{value:false},frames:{value:clone(snapshot.value.frameRates)},frame:{value:clone(snapshot.value.frameRates[snapshot.value.side])},
   frameRateSetting:frames.frameRateSetting,patchContinuousBank:models.patchContinuousBank,continuousPerformanceSaveNotice:models.continuousPerformanceSaveNotice,updateContinuousPerformanceControls:f.schedule.updateContinuousPerformanceControls,
   ceilingOptions:{value:[{value:30}]},emit(){},load:async()=>{},
  });
  await invoke(module);lastNotice=note.value;assert(note.value.startsWith(snapshot.value.frameRateSaved === false && !snapshot.value.tdpWriteReceipt ? '帧率设置未变' : '设置已保存'),'actual notice must distinguish a settings change from resubmission');return snapshot.value;
 }
 return {get notice(){return lastNotice;},commit:patch=>run(module=>module.commit(patch)),
  saveFrame:value=>run(module=>module.saveFrame(value)),chooseTdpCeiling:(value,accepted)=>run(module=>module.tdpCeiling(value,accepted))};
}
function deckyEditor(f,beforeUpdate,sharedLock) {
 let live=true,phase='ready';const lock=sharedLock??lockModule();
 const current=()=>live&&phase==='ready';
 const power={known:true,generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:0};
 const performancePowerPermit={operationKey:f.sharedPowerOperationKey({...power,phase:'ready',hardwareWritesAllowed:true}),wire:{powerScope:[1,0,0],powerPublicationRevision:0},current:()=>phase==='ready'};
 const gateway=actions.createPerformanceMirrorActions({allowed:()=>live,read:()=>f.schedule.getContinuousPerformanceSnapshot(),update:(identity,patch,admit,permit)=>{
  beforeUpdate?.();
  return f.schedule.updateContinuousPerformanceControls(identity,patch,admit,undefined,{scope:permit.wire.powerScope,publication:permit.wire.powerPublicationRevision,key:permit.operationKey,current:permit.current});
 },power:async()=>({...power,phase,hardwareWritesAllowed:current()}),acquire:lock.tryAcquireQuickAction});
 const context=s=>({generation:1,performancePowerPermit,controlAdmission:{performance:actions.performanceMirrorSource(s)},checkpoint:()=>{if(!live)throw Error('stale-session')}});
 async function send(patch,snapshot){const s=snapshot??await f.schedule.getContinuousPerformanceSnapshot();return gateway.execute({patch},context(s))}
 return {send,disconnect:()=>{live=false},resuming:()=>{phase='resuming'},async activate(key,value){
  const s=await f.schedule.getContinuousPerformanceSnapshot(),view=actions.performanceMirrorView(s,'parity');let dispatched;
  const tree=controls.PerformanceControls({view,disabled:false,draft:{},change:(field,next)=>{dispatched=send({[field]:next},s)}});
  const nodes=descendants(tree);
  if(key==='mode'){
   const button=nodes.find(n=>n.props?.role==='button'&&n.props.children.flat(Infinity).includes(value==='auto'?'自动模式':'手动模式'));
   assert(button,'actual Decky mode button');button.props.onActivate();
  } else {
   const control=view.controls.find(c=>c.key===key);assert(control);const slider=nodes.find(n=>n.type==='slider'&&n.props.min===control.min&&n.props.max===control.max&&n.props.value===control.value&&descendants(n.props.label).some(v=>v.props?.children?.includes(control.label)));
   assert(slider,'actual Decky slider '+key);slider.props.onChange(value);
  }
  assert(dispatched,'control dispatched to original owner');return dispatched;
 }};
}
const cases=[];
const filterAt=process.argv.indexOf('--filter'),filter=filterAt<0?null:process.argv[filterAt+1],notRun=[];
assert(filterAt<0||filter,'--filter requires a case-name substring');
async function check(name,run){if(filter&&!name.includes(filter)||process.argv.includes('--profile-actions-only')&&!name.startsWith('Decky全局')&&!name.startsWith('主线入口约定')){notRun.push(name);return;}try{await run();cases.push({name,pass:true})}catch(e){cases.push({name,pass:false,error:e.stack})}}
for(const scope of ['global','dedicated','effective'])for(const access of ['ensure','read-only'])for(const reset of [true,false]){
 await check('settings generation receipt: last FPS read '+[scope,access,reset?'reset':'current'].join(' '),async()=>{
  const ports={generation:1};let hits=0;
  ports.frameRateService=({repository})=>{
   const read=async()=>{
    const pair=frames.frameRatePair((await repository.readSettingsSection('rtss')).frameRates);
    hits++;if(reset)ports.generation++;
    return pair;
   };
   return {...frames,loadGlobalFrameRates:read,ensureGlobalFrameRates:read};
  };
  const f=createPerformanceMemoryFixture({dedicated:scope!=='global',gameActive:true,ports});
  const result=await f.schedule.getContinuousPerformanceSnapshot(scope,undefined,undefined,access)
   .then(value=>({value}),error=>({error}));
  assert.equal(hits,1);
  if(reset)assert.ok(result.error,'returned mixed-generation controls and FPS');
  else {assert.ifError(result.error);assert.equal(result.value.identity.generation,1);}
 });
}
for(const dedicated of [false,true])for(const [kind,port,patch] of [
 ['smt-off','onCorePolicyCall',{hyperThreadMode:'off'}],
 ['smt-clear','onCorePolicyCall',{hyperThreadMode:'on'}],
 ['scheme','onSelectedScheme',{powerScheme:'bal'}],
 ['tdp','onTdpAccepted',{tdp:16}],
 ['cpu','afterCpuWrite',{tdp:16}]
])for(const reset of [false,true])await check('settings generation receipt: '+[dedicated?'dedicated':'global',kind,reset?'reset':'current'].join(' '),async()=>{
 const ports={generation:1}, f=createPerformanceMemoryFixture({dedicated,gameActive:true,ports});
 const scope=dedicated?'dedicated':'global';
 const before=await f.schedule.getContinuousPerformanceSnapshot(scope);
 let hits=0;
 ports[port]=()=>{hits++;if(reset)ports.generation++;};
 const result=await f.schedule.updateContinuousPerformanceControls(before.identity,patch).then(value=>({value}),error=>({error}));
 assert.equal(hits,1,'must reach the selected terminal exactly once');
 if(reset){
  assert.ok(result.error,'old command acknowledged generation '+result.value?.identity.generation);
  assert.equal(result.value,undefined);
  const fresh=await f.schedule.getContinuousPerformanceSnapshot(scope);
  assert.equal(fresh.identity.generation,2,'a new read must remain usable');
 }else{
  assert.ifError(result.error);
  assert.equal(result.value.identity.generation,1);
 }
});
await check('TDP consistency: actual Vue failed30W save distinguishes durable target from unconfirmed write',async()=>{
 const ports={beforeTdpWrite:()=>{throw Error('fixture offline')}},f=createPerformanceMemoryFixture({mode:'auto',ports}),editor=vueEditor(f,'global');
 const saved=await editor.commit({tdp:30});assert.equal(saved.bank.tdp,30);assert.equal(saved.tdpWriteReceipt.ok,false);
 assert.match(editor.notice,/本次 TDP 写入未确认/);assert.doesNotMatch(editor.notice,/已生效|已确认写入/);
 assert.equal(f.settings.performanceSchedule.controls.ac.tdp,30);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,0);
 ports.beforeTdpWrite=undefined;assert.equal(await f.reconcileResidentTdp(),true);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1)?.watts,30);
});
await check('TDP RAPL: actual Vue and Decky expose the refusal, preserve the saved target and accept a correction',async()=>{
 const reason='Intel RAPL 无法表示 127W 的 PL1/PL2 组合，本次未写入。可改选 126W 或更低后立即重试。';
 for(const entry of ['vue','decky']){
  const f=createPerformanceMemoryFixture({mode:'manual',ports:{beforeTdpWrite:(_side,watts,opts)=>{
   if(watts===127){opts.onRaplRejection?.(reason);throw Error(reason);}
  }}});
  f.settings.performanceSchedule.controls.ac.tdpCeiling=150;
  const vue=vueEditor(f,'global'),decky=deckyEditor(f);
  if(entry==='vue'){
   const refused=await vue.commit({tdp:127});assert.equal(refused.bank.tdp,127);assert.equal(refused.tdpWriteReceipt.ok,false);
   assert.equal(refused.tdpWriteReceipt.noWriteReason,reason);assert.match(vue.notice,/设置已保存.*本次未写入.*126W/);
   const corrected=await vue.commit({tdp:126});assert.equal(corrected.tdpWriteReceipt.accepted,126);assert.equal(corrected.tdpWriteReceipt.noWriteReason,undefined);
  }else{
   const refused=await decky.send({tdp:127});assert.equal(refused.saved,true);assert.equal(refused.applied,false);
   assert.match(refused.notice,/已保存.*本次未写入.*126W/);
   const corrected=await decky.send({tdp:126});assert.equal(corrected.applied,true);assert.match(corrected.notice,/已确认写入 126 W/);
  }
  assert.equal(f.settings.performanceSchedule.controls.ac.tdp,126);
  assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp').map(w=>w.watts),[126]);
  assert(f.hardwareWrites.some(w=>w.kind==='cpu' || w.kind==='core'),'CPU stays independent after TDP refusal');
 }
});
await check('Production slider queues dispatch after saving, with the edited bank and owner',async()=>{
 for(const dedicated of [false,true]){
  const calls=[];const f=createPerformanceMemoryFixture({dedicated,ports:{frameRateService:({repository,loadGameCustomConfig})=>({
   ...frames, ensureGlobalFrameRates:async()=>(await repository.readSettingsSection('rtss')).frameRates,
   async applyIndependentFrameRates(current,wake,edit){
    assert.equal(current(),true);assert.equal(wake,false);
    assert.deepEqual(clone(edit),{side:'ac',dedicated,fps:85});calls.push('queued');
    const saved=dedicated?(await loadGameCustomConfig()).rtss['game.exe'].acFps:(await repository.readSettingsSection('rtss')).frameRates.ac.fps;
    assert.equal(saved,85,'dispatch cannot begin before the new setting is saved');
    calls.push('receipt');return dedicated;
   },publishFrameRatesChanged(){calls.push('publish');},
  })}});
  const editor=vueEditor(f,'effective');
  const result=await editor.saveFrame(85);
  assert.equal(result.frameRates.ac.fps,85);assert.equal(result.frameRateApplied,dedicated);
  assert.deepEqual(calls,['queued','publish','receipt']);
  if(!dedicated)assert.match(editor.notice,/已保存.*RTSS 帧率下发未确认/);
  else assert.match(editor.notice,/已向 RTSS 下发/);
  calls.length=0;
  const retry=await editor.saveFrame(85);
  assert.equal(retry.frameRateApplied,dedicated);assert.equal(retry.frameRateSaved,false);
  assert.deepEqual(calls,['queued','receipt'],'same-value retry dispatches without a settings publication');
 }
});
await check('Production merged TDP and frame edits show both independent receipts',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto'}),editor=vueEditor(f,'global');
 let reject=true;
 f.frameRateService.applyIndependentFrameRates=async(current,_wake,edit)=>{
  assert.equal(current(),true);assert.equal(edit.fps,85);
  if(reject)throw Error('fixture RTSS offline');
  return true;
 };
 const frameRate=frames.frameRateSetting({...f.settings.rtss.frameRates.ac,fps:85});
 const first=await editor.commit({tdp:30,frameRate});
 assert.equal(first.tdpWriteReceipt.accepted,30);assert.equal(first.frameRates.ac.fps,85);
 assert.equal(first.frameRateSaved,true);assert.equal(first.frameRateApplied,false);
 assert.match(editor.notice,/本次 TDP 写入回执 30 W/);
 assert.match(editor.notice,/RTSS 下发失败.*fixture RTSS offline/);
 reject=false;
 const next=await editor.commit({tdp:29,frameRate});
 assert.equal(next.tdpWriteReceipt.accepted,29);assert.equal(next.frameRateSaved,false);assert.equal(next.frameRateApplied,true);
 assert.match(editor.notice,/本次 TDP 写入回执 29 W/);
 assert.match(editor.notice,/帧率设置未变.*已向 RTSS 下发帧率/);
 assert.doesNotMatch(editor.notice,/fixture RTSS offline/);
});
await check('Production slider cannot borrow a new RTSS publication after saving',async()=>{
 let dispatches=0;
 const f=createPerformanceMemoryFixture({ports:{
  beforeSettingsCommit(next){
   if(next.rtss.frameRates.ac.fps===80){
    const original=f.readRuntimePower();
    f.publishRuntimePower({publicationRevision:original.publicationRevision+1});
   }
  },
  frameRateService:({repository})=>({...frames,
   ensureGlobalFrameRates:()=>repository.readSettingsSection('rtss').then(value=>value.frameRates),
   async applyIndependentFrameRates(){dispatches++;return true;},publishFrameRatesChanged(){},
  }),
 }});
 const stop=f.observePower();
 try {
  await new Promise(resolve=>setImmediate(resolve));
  const editor=vueEditor(f,'effective');const result=await editor.saveFrame(80);
  assert.equal(f.settings.rtss.frameRates.ac.fps,80);
  assert.equal(result.frameRateSaved,true);assert.equal(result.frameRateApplied,false);
  assert.equal(dispatches,0);assert.match(editor.notice,/已保存.*RTSS 帧率下发未确认/);
 } finally {stop();}
});
await check('TDP consistency: invalid CPU in exported automatic bank is visibly paused while TDP30 remains independent',()=>{
 const controls=models.normalizeContinuousControls(undefined);controls.ac.tdp=30;controls.ac.tdpCeiling=30;controls.ac.cpuValid=false;
 const snapshot={bank:controls.ac,side:'ac',actualSide:'ac',configured:true};
 const notice=models.continuousPerformanceDataNotice(snapshot,{mode:'ac',watts:30});
 assert.match(notice,/TDP 目标 30 W/);assert.match(notice,/写入回执 30 W/);assert.match(notice,/CPU 参数未确认/);assert.match(notice,/浮动暂停/);
 for(const runtime of [null,{mode:'dc',watts:30},{mode:'ac',watts:NaN},{mode:'ac',watts:0}])assert.match(models.continuousPerformanceDataNotice(snapshot,runtime),/写入未确认/);
 assert.match(models.continuousPerformanceDataNotice(snapshot,{mode:'ac',watts:55}),/写入回执 55 W/,'old55 receipt must never be displayed as current30 proof');
 controls.ac.tdpValid=false;const fallback=models.continuousPerformanceDataNotice(snapshot,{mode:'ac',watts:30});assert.match(fallback,/TDP 源数据异常/);assert.match(fallback,/界面目标 30 W 慢速校对/);assert.match(fallback,/自动浮动暂停/);
});
await check('TDP consistency: same-side pending, inactive-bank saves and range-limited ACK never claim chosen watts applied',()=>{
 const bank=models.defaultContinuousBank('dc');const snapshot={bank,side:'dc',actualSide:'ac',configured:true};
 assert.match(models.continuousPerformanceDataNotice(snapshot,{mode:'ac',watts:55}),/当前供电为 AC/);
 assert.doesNotMatch(models.continuousPerformanceDataNotice(snapshot,{mode:'ac',watts:55}),/写入回执 30 W/);
 assert.match(models.continuousPerformanceSaveNotice({tdpWriteReceipt:{ok:true,proof:'write-ack',requested:30,accepted:22}}),/本次 TDP 写入回执 22 W/);
 for(const proof of [{ok:false,proof:'unconfirmed',requested:30,accepted:null},{ok:true,proof:'unconfirmed',requested:30,accepted:30},{ok:true,proof:'write-ack',requested:30,accepted:NaN}])assert.match(models.continuousPerformanceSaveNotice({tdpWriteReceipt:proof}),/本次 TDP 写入未确认/);
 assert.equal(models.continuousPerformanceDataNotice({...snapshot,configured:false},null),'TDP 尚未配置，当前显示参考参数');
});
await check('TDP dropdown actual Vue expression and commit save and dispatch30 from invalid bank',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto'}),s=f.settings.performanceSchedule.controls.ac;
 s.tdpValid=false;s.cpuValid=false;const editor=vueEditor(f,'global');
 assert.match(read('src/components/ContinuousPerformancePanel.vue'),/<Dropdown :model-value="draft\.tdpCeiling"[^>]*:commit="tdpCeiling"/,'actual maximum TDP dropdown binding');
 let confirmed=0;
 const result=await editor.chooseTdpCeiling(30,()=>{confirmed++;assert.equal(f.settings.performanceSchedule.controls.ac.tdp,30);});
 assert.equal(confirmed,1);assert.equal(result.bank.tdp,30);assert.equal(result.bank.tdpCeiling,30);assert.notEqual(result.bank.tdpValid,false);
 assert.deepEqual(f.hardwareWrites.filter(w=>w.kind==='tdp'),[{kind:'tdp',side:'ac',watts:30}]);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,0);
 assert.equal(f.settings.performanceSchedule.controls.ac.tdp,30);assert.notEqual(f.settings.performanceSchedule.controls.ac.tdpValid,false);
});
for(const route of ['global','global-game','dedicated'])for(const side of ['ac','dc'])for(const mode of ['auto','manual'])await check(route+'/'+side+'/'+mode+' Vue与Decky实际按钮→同配置、同CPU/TDP调用',async()=>{
 const options={side,mode:mode==='auto'?'manual':'auto',dedicated:route==='dedicated',gameActive:route==='global-game'};
 const ui=createPerformanceMemoryFixture(options),decky=createPerformanceMemoryFixture(options),editor=vueEditor(ui,route==='dedicated'?'dedicated':'effective'),mirror=deckyEditor(decky);
 await editor.commit({mode});await mirror.activate('mode',mode);
 const patch=mode==='auto'?{auto:{bias:60}}:{manual:{frequencyMHz:3300}};
 await editor.commit(patch);await mirror.activate(mode==='auto'?'bias':'frequencyMHz',mode==='auto'?60:3300);
 const a=await ui.schedule.getContinuousPerformanceSnapshot(),b=await decky.schedule.getContinuousPerformanceSnapshot();
 assert.deepEqual(clone(a.controls),clone(b.controls));assert.equal(a.bank.mode,mode);assert.equal(b.identity.scope,route==='dedicated'?'dedicated':'global');
 assert.deepEqual(ui.hardwareWrites,decky.hardwareWrites);assert.deepEqual(clone(ui.settings),clone(decky.settings));
 assert.deepEqual(clone(await ui.schedule.loadGameCustomConfig()),clone(await decky.schedule.loadGameCustomConfig()));
 assert.equal(ui.floating,mode==='auto');assert.equal(decky.floating,mode==='auto');
 const before=decky.hardwareWrites.length;await decky.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});
 if(mode==='manual')assert.equal(decky.hardwareWrites.length,before);else assert(decky.hardwareWrites.length>before);
});
await check('Decky不能把旧全局快照写入切换后的专属',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto',gameActive:true}),editor=deckyEditor(f),stale=await f.schedule.getContinuousPerformanceSnapshot();
 await f.setEntry({enabled:true,displayName:'Game',controls:clone(stale.controls)});f.hardwareWrites.length=0;
 await assert.rejects(editor.send({mode:'manual'},stale),/SOURCE_CHANGED/);assert.deepEqual(f.hardwareWrites,[]);
});
for(const edge of ['disconnect','resuming'])await check('Decky '+edge+'不写入自动/手动',async()=>{const f=createPerformanceMemoryFixture({mode:'manual'}),editor=deckyEditor(f);editor[edge]();await assert.rejects(editor.send({mode:'auto'}));assert.deepEqual(f.hardwareWrites,[])});
await check('Decky无效模式被同一字段模型拒绝，实际参数不变',async()=>{const f=createPerformanceMemoryFixture(),editor=deckyEditor(f);await assert.rejects(editor.send({mode:'invented-mode'}));assert.deepEqual(f.hardwareWrites,[])});
await check('Decky在排队提交前失去会话时不能继续保存或写入',async()=>{
 const f=createPerformanceMemoryFixture({mode:'manual'});let editor;editor=deckyEditor(f,()=>editor.disconnect());
 await assert.rejects(editor.send({mode:'auto'}),/stale-session/);assert.deepEqual(f.hardwareWrites,[]);assert.equal(f.settings.performanceSchedule.controls.ac.mode,'manual');
});
const {PerformanceIntentQueue}=evaluate(read('decky-plugin/src/performanceIntentQueue.ts'));
for(const mode of ['auto','manual'])await check('Decky三秒合并最终进入原有'+mode+'配置，只提交最后一份参数',async()=>{
 const f=createPerformanceMemoryFixture({mode:mode==='auto'?'manual':'auto'}),editor=deckyEditor(f),snapshot=await f.schedule.getContinuousPerformanceSnapshot();
 let now=0,id=0;const timers=new Map();let sends=0;
 const queue=new PerformanceIntentQueue({current:()=>snapshot,sameSource:(a,b)=>actions.performanceMirrorSource(a)===actions.performanceMirrorSource(b),
  allowed:(patch,view)=>mirrorModel.performancePatchAllowed(patch,actions.performanceMirrorView(view,'queue')),
  value:(key,view)=>actions.performanceMirrorView(view,'queue').controls.find(c=>c.key===key)?.value,
  send:intent=>{sends++;return editor.send(intent.patch,intent.view)},schedule:(run,delay)=>{const key=++id;timers.set(key,{at:now+delay,run});return key},cancel:key=>timers.delete(key)});
 queue.choose('mode',mode,snapshot);queue.choose('tdp',34,snapshot);queue.choose('tdp',33,snapshot);queue.choose('tdp',32,snapshot);assert.equal(sends,0);
 now=3000;for(const [key,t]of [...timers])if(t.at<=now){timers.delete(key);t.run()}
 for(let i=0;i<1000;i++)await Promise.resolve();assert.equal(sends,1);
 const final=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(final.bank.mode,mode);assert.equal(final.bank.tdp,32);assert.equal(f.hardwareWrites.filter(c=>c.kind==='tdp').length,1);assert.equal(f.floating,mode==='auto');
});
for(const route of ['global','dedicated','decky'])await check(route+'共享TDP保护：错误不钳最低、损坏配置不写默认、有效操作恢复',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto',dedicated:route!=='global'}),editor=route==='decky'?deckyEditor(f):vueEditor(f,route);
 const commit=patch=>route==='decky'?editor.send(patch):editor.commit(patch);
 await commit({tdp:15});const initial=f.hardwareWrites.length;
 await assert.rejects(commit({tdp:0}));assert.equal(f.hardwareWrites.length,initial);
 const current=await f.schedule.getContinuousPerformanceSnapshot('effective');
 if(route==='global')f.settings.performanceSchedule.controls.ac.tdp=null;
 else {const config=await f.schedule.loadGameCustomConfig();config.entries['game.exe'].controls.ac.tdp=null;await f.schedule.saveGameCustomConfig(config);}
 const begin=f.hardwareWrites.length;await f.schedule.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true});
 assert.deepEqual(f.hardwareWrites.slice(begin).filter(w=>w.kind==='tdp'),[]);assert.equal(f.floating,false);
 await commit({tdp:14});assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').at(-1).watts,14);assert.equal(f.floating,true);
});
const policy=evaluate(read('src/bridge/virtualTargetPolicy.ts'));
const hysteresis=evaluate(read('src/bridge/gamePolicyHysteresis.ts'));
const gameActions=evaluate(read('src/bridge/deckyGameActions.ts'),{'./virtualTargetPolicy':policy,'./virtualTargetPolicyState':{currentVirtualTargetPolicy:()=>({steamDeckSelfOutputBlocked:false,reason:''})},'./gamePolicyHysteresis':hysteresis});
const targetCapture=evaluate(read('src/bridge/gameCustomProfileTarget.ts'),{'./gamePolicyHysteresis':hysteresis});
const profileActions=evaluate(read('src/bridge/deckyProfileActions.ts'),{'./virtualTargetPolicy':policy,'./gamePolicyHysteresis':hysteresis,'./gameCustomProfileTarget':targetCapture,'./deckyGameActions':gameActions});
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
function profileEditor(f,{lock=lockModule(),beforeCommit=async()=>{},afterCommit=async()=>{},beforeRestore=async()=>{}}={}) {
 let live=true,phase='ready',powerGeneration=1,scheduleView;
 const gyro={source:'memory-defaults',padPersona:'disabled',enabled:false,preset:'fps'};
 const deps={allowed:()=>live,game:()=>f.game,label:()=> 'Game',settingsGeneration:()=>1,
  power:async()=>({phase,hardwareWritesAllowed:phase==='ready',generation:powerGeneration}),acquire:lock.tryAcquireQuickAction,
  load:f.schedule.loadGameCustomConfig,schedule:async()=>{scheduleView=await f.schedule.loadPerformanceSchedule();return scheduleView},currentSchedule:()=>scheduleView,
  snapshot:()=>f.schedule.getContinuousPerformanceSnapshot(),gyro:async()=>gyro,targetPolicy:()=>({steamDeckSelfOutputBlocked:false,reason:''}),
  import:async(...args)=>{await beforeCommit();await f.schedule.importGameCustomProfile(...args);await afterCommit('dedicated')},
  remove:async(...args)=>{await beforeCommit();await f.schedule.removeGameCustomProfile(...args);await afterCommit('global')},
  restore:async()=>{await beforeRestore();return f.schedule.restorePerformanceScheduleIfConfigured()}};
 const gateway=profileActions.createProfileMirrorActions(deps);
 async function admission(){const config=await f.schedule.loadGameCustomConfig(),snapshot=await f.schedule.getContinuousPerformanceSnapshot(),schedule=await f.schedule.loadPerformanceSchedule();
  return {generation:powerGeneration,gameIdentity:gameActions.gameMirrorIdentity(f.game),gameAdmission:{profile:profileActions.gameProfileRevision(config,'game.exe'),schedule:JSON.stringify(schedule),profileSource:profileActions.gameProfileImportSource(snapshot),gyro:gyro.source},checkpoint(){if(!live)throw Error('stale-session')}}}
 return {admission,select:async(value,context)=>gateway.execute({field:'profile',value},context??await admission()),
  disconnect:()=>{live=false},resuming:()=>{phase='resuming'},newPowerGeneration:()=>{powerGeneration++}};
}
const tdpWrites=f=>f.hardwareWrites.filter(w=>w.kind==='tdp');
const cpuWrites=f=>f.hardwareWrites.filter(w=>w.kind==='cpu');
for(const mode of ['auto','manual'])for(const side of ['ac','dc'])await check('Decky复杂切换 '+mode+'/'+side+' 普通→专属→全局→专属，每次只由本体消费一次',async()=>{
 const f=createPerformanceMemoryFixture({mode,side,gameActive:true}),lock=lockModule(),editor=deckyEditor(f,undefined,lock),profile=profileEditor(f,{lock});
 await editor.send({tdp:18});const global=await f.schedule.getContinuousPerformanceSnapshot();
 for(const [scope,watts]of [['dedicated',16],['global',17],['dedicated',15],['global',19]]){
  const savedGlobal=f.settings.performanceSchedule.controls[side].tdp,old=await f.schedule.getContinuousPerformanceSnapshot(),begin=tdpWrites(f).length,cpuBegin=cpuWrites(f).length,start=f.effects.length;
  const result=await profile.select(scope);assert.equal(result.saved,true);assert.equal(result.applied,true);
  const current=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(current.identity.scope,scope);assert.equal(current.side,side);
  assert.equal(tdpWrites(f).length,begin+1,'one shared TDP apply per switch');assert.equal(cpuWrites(f).length,cpuBegin+1,'one shared CPU apply per switch');
  assert.equal(f.effects.slice(start).filter(x=>x==='start-float').length,mode==='auto'?1:0);assert.equal(f.floating,mode==='auto');
  const after=f.hardwareWrites.length;await assert.rejects(editor.send({tdp:40},old),/SOURCE_CHANGED/);assert.equal(f.hardwareWrites.length,after,'old owner has no hardware writes');
  const beforeEdit=tdpWrites(f).length;await editor.send({tdp:watts});assert.equal(tdpWrites(f).length,beforeEdit+1);assert.equal(tdpWrites(f).at(-1).watts,watts);
  if(scope==='dedicated')assert.equal(f.settings.performanceSchedule.controls[side].tdp,savedGlobal);
 }
});
for(const mode of ['auto','manual'])for(const dedicated of [false,true])for(const delayed of [false,true])await check('Decky复杂切换 '+mode+'/'+(dedicated?'专属→全局':'全局→专属')+'/'+(delayed?'迟到回执':'排队旧TDP')+' 提交归属后旧请求失效',async()=>{
 const hit=deferred(),releaseOld=deferred(),committed=deferred(),releaseProfile=deferred(),accepted=[];let hold=true;
 const ports={onTdpAccepted:(_side,w)=>accepted.push(w)};
 ports[delayed?'afterTdpWrite':'beforeTdpWrite']=async()=>{if(hold){hold=false;hit.resolve();await releaseOld.promise}};
 const f=createPerformanceMemoryFixture({mode,dedicated,gameActive:true,ports}),profile=profileEditor(f,{afterCommit:async()=>{committed.resolve();await releaseProfile.promise}});
 const old=f.schedule.restorePerformanceScheduleIfConfigured().then(value=>({value}),error=>({error:error.message}));await hit.promise;
 const change=profile.select(dedicated?'global':'dedicated');await committed.promise;
 releaseOld.resolve();await old;
 const oldAccepted=accepted.length,oldCpu=cpuWrites(f).length,oldFloating=f.floating,oldWrites=tdpWrites(f).length;
 releaseProfile.resolve();const result=await change;
 assert.equal(oldAccepted,0,'old request must not acknowledge new owner');assert.equal(oldCpu,0,'old owner must not continue CPU');assert.equal(oldFloating,false);
 assert.equal(oldWrites,delayed?1:0,'only already issued hardware can remain in trace');
 assert.equal(result.applied,true);assert.equal(accepted.length,1);assert.equal(cpuWrites(f).length,1);assert.equal(tdpWrites(f).length,delayed?2:1);
});
for(const dedicated of [false,true])for(const delayed of [false,true])await check('Decky复杂切换 '+(dedicated?'专属→全局':'全局→专属')+'/'+(delayed?'TDP编辑迟到回执':'TDP编辑排队')+' 撤销旧增量写入且不阻止新归属',async()=>{
 const hit=deferred(),releaseOld=deferred(),committed=deferred(),releaseProfile=deferred(),accepted=[];let armed=false;
 const ports={onTdpAccepted:(_side,w)=>accepted.push(w)};
 ports[delayed?'afterTdpWrite':'beforeTdpWrite']=async()=>{if(armed){armed=false;hit.resolve();await releaseOld.promise}};
 const f=createPerformanceMemoryFixture({mode:'auto',dedicated,gameActive:true,ports});await f.schedule.restorePerformanceScheduleIfConfigured();
 f.hardwareWrites.length=0;accepted.length=0;armed=true;const current=await f.schedule.getContinuousPerformanceSnapshot();
 const old=f.schedule.updateContinuousPerformanceControls(current.identity,{tdp:16}).then(value=>({value}),error=>({error:error.message}));await hit.promise;
 const profile=profileEditor(f,{afterCommit:async()=>{committed.resolve();await releaseProfile.promise}}),change=profile.select(dedicated?'global':'dedicated');await committed.promise;
 releaseOld.resolve();await old;const oldAccepted=accepted.length,oldWrites=tdpWrites(f).length;
 releaseProfile.resolve();assert.equal((await change).applied,true);assert.equal(oldAccepted,0);assert.equal(oldWrites,delayed?1:0);assert.equal(accepted.length,1);assert.equal(f.floating,true);
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).identity.scope,dedicated?'global':'dedicated');
});
for(const mode of ['auto','manual'])await check('Decky复杂切换 '+mode+' 同一互斥器拒绝重入，普通编辑与专属切换共用本体队列',async()=>{
 const hit=deferred(),release=deferred();let hold=true;
 const f=createPerformanceMemoryFixture({mode,gameActive:true,ports:{beforeTdpWrite:async()=>{if(hold){hold=false;hit.resolve();await release.promise}}}}),lock=lockModule(),editor=deckyEditor(f,undefined,lock),profile=profileEditor(f,{lock});
 const edit=editor.send({tdp:17});await hit.promise;await assert.rejects(profile.select('dedicated'),/BUSY/);assert.equal(tdpWrites(f).length,0);
 release.resolve();await edit;assert.equal(tdpWrites(f).length,1);
 const context=await profile.admission();const first=await profile.select('dedicated',context);assert.equal(first.applied,true);const count=f.hardwareWrites.length;
 await assert.rejects(profile.select('dedicated',context),/SOURCE_CHANGED/);assert.equal(f.hardwareWrites.length,count);assert.equal(tdpWrites(f).length,2);
});
for(const boundary of ['pid','birth','supply','disconnect','resuming','power-generation'])await check('Decky复杂切换 '+boundary+' 拒绝旧入口，当前配置由本体继续接管',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto',gameActive:true}),profile=profileEditor(f),context=await profile.admission();
 if(boundary==='pid')f.setGame({...f.game,pid:23,processCreated:'created-23'});
 if(boundary==='birth')f.setGame({...f.game,processCreated:'created-again'});
 if(boundary==='supply')f.sourceMode.value='dc';
 if(boundary==='disconnect')profile.disconnect();if(boundary==='resuming')profile.resuming();if(boundary==='power-generation')profile.newPowerGeneration();
 const result=await profile.select('dedicated',context).then(value=>({value}),error=>({error:error.message}));
 if(boundary==='supply'){assert(result.error,'old supply snapshot rejected');assert.equal(tdpWrites(f).length,0);assert.equal((await profile.select('dedicated')).applied,true);assert.deepEqual(tdpWrites(f).map(w=>w.side),['dc']);assert.equal(f.ownerSide,'dc')}
 else {assert(result.error,'old context rejected');assert.equal(f.hardwareWrites.length,0);assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).identity.scope,'global')}
});
await check('Decky复杂切换 已发CPU完成后才交新归属，不再延续旧核心/浮动/成功回执',async()=>{
 const hit=deferred(),release=deferred(),committed=deferred(),resumeProfile=deferred();let hold=true;const applied=[];
 const f=createPerformanceMemoryFixture({mode:'auto',gameActive:true,ports:{afterCpuWrite:async()=>{if(hold){hold=false;hit.resolve();await release.promise}}}});
 f.schedule.onContinuousPerformanceApplied(value=>applied.push(value));
 const old=f.schedule.restorePerformanceScheduleIfConfigured().catch(()=>{});await hit.promise;
 const profile=profileEditor(f,{afterCommit:async()=>{committed.resolve();await resumeProfile.promise}}),change=profile.select('dedicated');await committed.promise;
 release.resolve();await old;assert.equal(f.hardwareWrites.filter(w=>w.kind==='core').length,0);assert.equal(applied.length,0);assert.equal(f.floating,false);
 resumeProfile.resolve();assert.equal((await change).applied,true);assert.equal(applied.length,1);assert.equal(cpuWrites(f).length,2,'already issued old batch drains before new batch');assert.equal(f.floating,true);
});
async function settleRuntime(f){for(let i=0;i<1000;i++)await Promise.resolve();await f.tasks.get('game-policy-runtime-retry')?.();for(let i=0;i<1000;i++)await Promise.resolve()}
for(const mode of ['auto','manual'])await check('Decky复杂切换 '+mode+' 常驻本体开启时往返四次与普通调节仍各消费一次',async()=>{
 const lock=lockModule(),f=createPerformanceMemoryFixture({mode,gameActive:true,ports:{isQuickActionBusy:lock.isQuickActionBusy}}),profile=profileEditor(f,{lock}),editor=deckyEditor(f,undefined,lock);
 await f.schedule.loadPerformanceSchedule();f.runtime.startGamePolicyRuntime();await settleRuntime(f);f.hardwareWrites.length=0;
 let editWatts=14;try {for(const scope of ['dedicated','global','dedicated','global']){
  const begin=tdpWrites(f).length;assert.equal((await profile.select(scope)).applied,true);await settleRuntime(f);assert.equal(tdpWrites(f).length,begin+1,'profile command and resident share acknowledgement');
  const editBegin=tdpWrites(f).length;await editor.send({tdp:editWatts++});await settleRuntime(f);assert.equal(tdpWrites(f).length,editBegin+1,'resident must not replay explicit edit');
 }}finally{f.runtime.stopGamePolicyRuntime()}
});
await check('Decky复杂切换 常驻读取中普通入口获得互斥，归属提交前后仍只由本体消费一次',async()=>{
 const hit=deferred(),releaseRuntime=deferred(),beforeCommit=deferred(),releaseCommit=deferred(),lock=lockModule();let hold=true;
 const f=createPerformanceMemoryFixture({mode:'auto',gameActive:true,ports:{isQuickActionBusy:lock.isQuickActionBusy,beforeRuntimeFrames:async()=>{if(hold){hold=false;hit.resolve();await releaseRuntime.promise}}}});
 await f.schedule.loadPerformanceSchedule();f.runtime.startGamePolicyRuntime();const starting=settleRuntime(f);await hit.promise;
 const profile=profileEditor(f,{lock,beforeCommit:async()=>{beforeCommit.resolve();await releaseCommit.promise}}),change=profile.select('dedicated');await beforeCommit.promise;
 releaseRuntime.resolve();await starting;for(let i=0;i<1200;i++)await Promise.resolve();const premature=tdpWrites(f).length;
 releaseCommit.resolve();const result=await change;await settleRuntime(f);f.runtime.stopGamePolicyRuntime();
 assert.equal(premature,0,'resident must honor the already acquired shared quick-action mutex after awaits');assert.equal(result.applied,true);assert.equal(tdpWrites(f).length,1);
});
for(const mode of ['auto','manual'])await check('Decky全局→专属→全局保留实际'+mode+'及AC/DC参数',async()=>{
 const f=createPerformanceMemoryFixture({mode,gameActive:true}),lock=lockModule(),schedule=await f.schedule.loadPerformanceSchedule();
 const gyro={source:'memory-defaults',padPersona:'disabled',enabled:false,preset:'fps'};
 const deps={allowed:()=>true,game:()=>f.game,label:()=> 'Game',settingsGeneration:()=>1,power:async()=>({phase:'ready',hardwareWritesAllowed:true,generation:1}),acquire:lock.tryAcquireQuickAction,
  load:f.schedule.loadGameCustomConfig,schedule:()=>f.schedule.loadPerformanceSchedule(),currentSchedule:()=>schedule,snapshot:()=>f.schedule.getContinuousPerformanceSnapshot(),gyro:async()=>gyro,targetPolicy:()=>({steamDeckSelfOutputBlocked:false,reason:''}),
  import:f.schedule.importGameCustomProfile,remove:f.schedule.removeGameCustomProfile,restore:f.schedule.restorePerformanceScheduleIfConfigured};
 const gateway=profileActions.createProfileMirrorActions(deps),global=await f.schedule.getContinuousPerformanceSnapshot();
 async function select(value){const config=await f.schedule.loadGameCustomConfig(),snapshot=await f.schedule.getContinuousPerformanceSnapshot();return gateway.execute({field:'profile',value},{generation:1,gameIdentity:gameActions.gameMirrorIdentity(f.game),gameAdmission:{profile:profileActions.gameProfileRevision(config,'game.exe'),schedule:JSON.stringify(schedule),profileSource:profileActions.gameProfileImportSource(snapshot),gyro:gyro.source},checkpoint(){}})}
 assert.equal((await select('dedicated')).saved,true);let s=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(s.identity.scope,'dedicated');assert.deepEqual(clone(s.controls),clone(global.controls));assert.equal(s.bank.mode,mode);
 assert.equal((await select('global')).saved,true);s=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(s.identity.scope,'global');assert.equal(s.bank.mode,mode);assert.deepEqual(clone(s.controls),clone(global.controls));
});
for(const value of ['global','dedicated']) await check('Decky专属晚到 '+value+' 已保存但调度回执跨睡眠',async()=>{
 const f=createPerformanceMemoryFixture({mode:'auto',gameActive:true,dedicated:value==='global'});
 const dispatched=deferred(),terminal=deferred();
 const profile=profileEditor(f,{beforeRestore:async()=>{dispatched.resolve();await terminal.promise;}});
 const work=profile.select(value);
 await dispatched.promise;profile.resuming();terminal.resolve();
 const result=await work;
 assert.equal(result.saved,true);assert.equal(result.applied,false);assert.equal(result.pending,true);
 assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).identity.scope,value);
});
const extract=(source,names)=>{
 const ast=ts.createSourceFile('scope.ts',source,ts.ScriptTarget.Latest,true);
 return names.map(name=>{
  const declaration=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
  assert.ok(declaration,name);
  return declaration.getText(ast).replace(/^export /,'');
 }).join('\n');
};
function buttonProfileFixture(){
 const setup=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(read('src/views/ButtonMappingView.vue'))[1];
 const methods=extract(setup,['requestProfileRemoval','confirmProfileRemoval','cancelProfileRemoval'])+'\n'+
  extract(read('src/bridge/performanceSchedule.ts'),['allowsGameCustomAutoMemory','isGameCustomAutoMemoryExcluded']);
 const powerMethods=extract(read('src/bridge/powerLifecycleState.ts'),['isSharedPowerLifecycleAdmitted','formatPowerOperationKey','sharedPowerWriteScope','sharedPowerOperationKey','captureSharedPowerPublicationPermit','confirmSharedPowerPublication']);
 const target={exe:'game.exe',pid:22,processCreated:'birth-22',generation:4};
 const config={entries:{[target.exe]:{enabled:true}},rtss:{},autoMemory:true};
 let power={known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:8,publicationRevision:12};
 let nativePower=power;
 const loaded=Promise.withResolvers(), removed=Promise.withResolvers(), restoreCalls=[], removeCalls=[], focusCalls=[], lifecycleReads=[], refreshCalls=[];
 const refs={inputEditor:{value:{profile:true,ownerEpoch:1,target}},profileRemoval:{value:null},profileRemovalNote:{value:''},profileRemovalError:{value:''}};
 const ui=evaluate(powerMethods+'\n'+methods+`\n
  let controllerActive=true,profileRemovalEpoch=0;
  export {requestProfileRemoval,confirmProfileRemoval};
  export function reactivate(){++profileRemovalEpoch;profileRemoval.value=null;}
 `,{}, {...refs,isNativeRuntime:true,targetBusy:{value:false},externalPriorityBusy:{value:false},frontendIsolationBusy:{value:false},
  profileRemovalBusy:{value:false},editingGame:{value:'Game'},getSharedPowerLifecycle:()=>power,
  beginSharedPowerLifecycleReadback:()=>fact=>{power=fact;},invoke:async name=>{assert.equal(name,'power.lifecycle');lifecycleReads.push(nativePower.publicationRevision);return nativePower;},
  loadGameCustomConfig:()=>loaded.promise,removeGameCustomProfile:(...args)=>{removeCalls.push(args);return removed.promise;},
  tryAcquireQuickAction:()=>()=>{},restorePerformanceScheduleIfConfigured:async(...args)=>{restoreCalls.push(args);},
  loadTarget:async()=>{refreshCalls.push(true);},restoreControllerFocus:(...args)=>focusCalls.push(args)});
 return {...ui,...refs,loaded,removed,config,restoreCalls,removeCalls,focusCalls,lifecycleReads,refreshCalls,sleep:()=>{
  nativePower={...power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:9,publicationRevision:13};
 }};
}
await check('按钮映射退出专属：晚到配置不能打开旧确认',async()=>{
 const f=buttonProfileFixture(), preparing=f.requestProfileRemoval();
 f.sleep();f.loaded.resolve(f.config);await preparing;
 assert.equal(f.profileRemoval.value,null);
 assert.equal(f.removeCalls.length,0);
 assert.deepEqual(f.lifecycleReads,[13]);
});
await check('按钮映射退出专属：删除已提交后跨睡眠不触发恢复',async()=>{
 const f=buttonProfileFixture();f.loaded.resolve(f.config);await f.requestProfileRemoval();
 assert.ok(f.profileRemoval.value);
 const removing=f.confirmProfileRemoval();assert.equal(f.removeCalls.length,1);
 f.sleep();f.removed.resolve();await removing;
 assert.equal(f.profileRemoval.value,null);
 assert.equal(f.restoreCalls.length,0);
 assert.equal(f.focusCalls.length,0);
 assert.equal(f.refreshCalls.length,0);
 assert.deepEqual(f.lifecycleReads,[12,13]);
 assert.match(f.profileRemovalNote.value,/专属已删除/);
});
await check('按钮映射退出专属：离页重开后旧删除回执不能改动新页面',async()=>{
 const f=buttonProfileFixture();f.loaded.resolve(f.config);await f.requestProfileRemoval();
 const removing=f.confirmProfileRemoval();assert.equal(f.removeCalls.length,1);
 f.reactivate();f.removed.resolve();await removing;
 assert.equal(f.restoreCalls.length,1,'committed deletion still restores on admitted power');
 assert.equal(f.focusCalls.length,0);
 assert.equal(f.refreshCalls.length,0);
 assert.equal(f.profileRemovalNote.value,'');
});
await check('按钮映射退出专属：同一电源期提交一次并恢复',async()=>{
 const f=buttonProfileFixture();f.loaded.resolve(f.config);await f.requestProfileRemoval();
 const request=f.profileRemoval.value;
 f.removed.resolve();await f.confirmProfileRemoval();
 assert.deepEqual(f.removeCalls,[[request.target,request.revision,request.power,true]]);
 assert.equal(f.removeCalls[0][2],request.power);
 assert.deepEqual(f.lifecycleReads,[12,12]);
 assert.equal(f.refreshCalls.length,1);
 assert.equal(f.removeCalls.length,1);
 assert.equal(f.restoreCalls.length,1);
 assert.equal(f.restoreCalls[0][1].ownsPowerRequest(),true);
 assert.equal(f.profileRemoval.value,null);
 assert.equal(f.focusCalls.length,1);
});
function topProfileRemovalFixture() {
 let generation=4;
 const script=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(read('src/components/GameCustomProfilePanel.vue'))[1];
 const methods=extract(script,['retireProfileRead','readProfileAfterWrite','confirmRemoval']);
 const powerMethods=extract(read('src/bridge/powerLifecycleState.ts'),['isSharedPowerLifecycleAdmitted','formatPowerOperationKey','sharedPowerWriteScope','sharedPowerOperationKey','captureSharedPowerPublicationPermit','confirmSharedPowerPublication']);
 let power={known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:8,publicationRevision:12};
 let nativePower=power;
 const config={value:null}, removal={value:null}, calls=[], lifecycleReads=[], heldConfig=Promise.withResolvers(), heldRestore=Promise.withResolvers(), restoreStarted=Promise.withResolvers();
 const ui=evaluate(powerMethods+'\n'+methods+'\nexport {captureSharedPowerPublicationPermit,confirmRemoval};',{}, {
  config,removal,busy:{value:false},removalError:{value:''},presentationRevision:1,activePresentation:revision=>revision===1,isNativeRuntime:true,
  getSettingsGeneration:()=>generation,loadedGeneration:{value:4},profileRead:undefined,loadRevision:0,entry:{get value(){return config.value?.entries?.['game.exe']}},
  getSharedPowerLifecycle:()=>power,beginSharedPowerLifecycleReadback:()=>fact=>{power=fact;},invoke:async name=>{assert.equal(name,'power.lifecycle');lifecycleReads.push([calls.at(-1),nativePower.publicationRevision]);return nativePower;},
  tryAcquireQuickAction:()=>()=>{},removeGameCustomProfile:async(target,revision,permit,exclude)=>{
   assert.equal(target.generation,4);assert.equal(revision,'confirmed');assert.equal(permit,removal.value.power);assert.equal(exclude,true);calls.push('delete');
  },
  loadGameCustomConfig:()=>heldConfig.promise,restorePerformanceScheduleIfConfigured:async()=>{calls.push('restore');restoreStarted.resolve();return heldRestore.promise;},
  announce:(message,error)=>calls.push(error?'partial':message?'success':'empty'),emit:name=>calls.push(name),focusGlobalMode:()=>calls.push('focus'),
 });
 removal.value={target:{generation:4},gameName:'Game',revision:'confirmed',exclude:true,power:ui.captureSharedPowerPublicationPermit()};
 return {config,removal,calls,lifecycleReads,heldConfig,heldRestore,restoreStarted,reset(){generation++},
  confirm:()=>ui.confirmRemoval(()=>{calls.push('sound');return true;}),sleep(){
   nativePower={...power,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:9,publicationRevision:13};
  }};
}
await check('顶部删除专属：重置配置后不发布旧读取或发起调度',async()=>{
 const f=topProfileRemovalFixture();f.heldRestore.resolve('global');
 const work=f.confirm();await Promise.resolve();f.reset();
 f.heldConfig.resolve({entries:{},rtss:{}});await work;
 assert.deepEqual(f.calls,['delete']);assert.equal(f.config.value,null);assert.equal(f.removal.value,null);
});
await check('顶部删除专属：调度期间重置不发布旧成功或焦点',async()=>{
 const f=topProfileRemovalFixture();
 const work=f.confirm();f.heldConfig.resolve({entries:{},rtss:{}});await f.restoreStarted.promise;
 f.reset();f.heldRestore.resolve('global');await work;
 assert.deepEqual(f.calls,['delete','sound','restore']);assert.equal(f.removal.value,null);
});
await check('顶部删除专属：睡眠晚到时旧配置回执不能发布或触发调度',async()=>{
 const f=topProfileRemovalFixture();
 f.heldRestore.resolve('global');
 const work=f.confirm();f.sleep();f.heldConfig.resolve({entries:{},rtss:{}});await work;
 assert.deepEqual(f.calls,['delete','partial']);
 assert.deepEqual(f.lifecycleReads,[['delete',13]]);
 assert.equal(f.removal.value,null);assert.equal(f.config.value,null);
});
await check('顶部删除专属：调度回执跨睡眠时不宣布恢复成功',async()=>{
 const f=topProfileRemovalFixture();
 const work=f.confirm();f.heldConfig.resolve({entries:{},rtss:{}});await f.restoreStarted.promise;
 f.sleep();f.heldRestore.resolve('global');await work;
 assert.deepEqual(f.calls,['delete','sound','restore','partial']);
 assert.deepEqual(f.lifecycleReads,[['delete',12],['restore',13]]);
});
await check('顶部删除专属：同一电源期保留确认提示、刷新、调度和焦点',async()=>{
 const f=topProfileRemovalFixture(), fresh={entries:{},rtss:{}};
 f.heldConfig.resolve(fresh);f.heldRestore.resolve('global');await f.confirm();
 assert.deepEqual(f.calls,['delete','sound','restore','success','changed','focus']);
 assert.deepEqual(f.lifecycleReads,[['delete',12],['restore',12]]);
 assert.equal(f.removal.value,null);assert.equal(f.config.value,fresh);
});
await check('主线入口约定：顶部管理专属，性能页跟随生效配置并与 Decky 共用写入函数',()=>{
 assert.match(read('src/views/PerformanceScheduleView.vue'),/ContinuousPerformancePanel scope="effective"/);
 const panel=read('src/components/ContinuousPerformancePanel.vue');
 assert.match(panel,/getContinuousPerformanceSnapshot\(props\.scope, side,/);
 assert.match(panel,/updateContinuousPerformanceControls\(identity, submitted\.patch, admit, undefined, owner/);
 assert.match(read('src/components/GameQuickActions.vue'),/<GameCustomProfilePanel\s+:game="policyGame"\s+:open="open"/);
 const profile=read('src/components/GameCustomProfilePanel.vue');
 assert.match(profile,/@click\.stop="activateEntry\(\$event, mode\)"/);
 assert.match(profile,/if \(mode === 'global'\) \{\s*if \(dedicated\.value\) requestRemoval\(event\);\s*\} else if \(!dedicated\.value\) void addProfile\(event\);/);
 assert.match(profile,/@confirm="confirmRemoval"/);
 assert.match(profile,/@click\.stop="toggleAutoMemory"/);
 assert.match(profile,/await createGameCustomProfile\(target, name,\s*\{\s*power:\s*permit,\s*admit:\s*current,\s*restoreRevision\s*\}\)/);
 assert.match(profile,/await removeGameCustomProfile\(request\.target, request\.revision, request\.power, request\.exclude\)/);
 assert.match(profile,/await setGameCustomAutoMemory\(enabled, generation, permit\)/);
 assert.match(read('src/bridge/deckyMirrorHost.ts'),/createPerformanceMirrorActions\(\{[^\n]*read:\(\)=>getContinuousPerformanceSnapshot\('effective',undefined,undefined,'read-only'\),\s*update:\(identity,patch,admit,permit\)=>updateContinuousPerformanceControls/);
 assert.match(read('decky-plugin/src/index.tsx'),/mutate\('performance\.setControls',\{patch:intent\.patch\}/);
 assert.doesNotMatch(read('src/bridge/deckyPerformanceActions.ts'),/from ['"].*(?:yeman|autofloat)['"]/);
});
const report={pass:cases.length>0&&cases.every(c=>c.pass),count:cases.length,failed:cases.filter(c=>!c.pass).length,cases,selection:filter??'all',notRun,hardwareCalls:0,scope:filter?'Selected named actual consumer cases only; unselected cases NOT_RUN; no installed app or device operations.':process.argv.includes('--profile-actions-only')?'Selected cases only: actual Decky profile adapter -> shared performance store global/dedicated round trips in auto/manual, plus static entry wiring assertions. Vue commit and TSX event cases NOT_RUN; no installed app or device operations.':'Actual Vue commit methods and shipped Decky TSX controls -> mirror action -> shared performanceSchedule and memory hardware boundary; actual profile import/remove. No installed app or device operations.'};
writeEvidence?.(report);
console.log(JSON.stringify(report,null,2));if(!report.pass)process.exitCode=1;
