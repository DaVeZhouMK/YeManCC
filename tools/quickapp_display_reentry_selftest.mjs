// Exact QuickApp setup functions and KeepAlive callbacks; display/feedback ports stay in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';

const file = new URL('../src/views/QuickAppView.vue', import.meta.url);
const bytes = fs.readFileSync(file);
const parsed = parse(bytes.toString('utf8'), { filename: 'QuickAppView.vue' });
assert.deepEqual(parsed.errors, []);
const source = ts.createSourceFile('QuickAppView.ts', parsed.descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true);
assert.deepEqual(source.parseDiagnostics, []);
const required = ['quickPageActive','quickPageEpoch','displayBusy','displayModesRead','readDisplayModes',
  'refreshDisplayModes','applyDisplayMode','applyDisplayTopology','onActivated','onDeactivated','onUnmounted',
  'scaleBusy','scalePct','scaleOptions','readScale','refreshScale','applyScale',
  'createPageRefreshLane','displayLane','scaleLane','displayEpoch','displayPowerKey','stopDisplayPower',
  'liveDisplayPowerKey','displayPageReady','displayPageCurrent','startDisplayPower','retireDisplayPower'];
const entries = new Map();
for (const statement of source.statements) {
  const call = ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) && statement.expression.expression;
  const declarations = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [];
  const name = ts.isFunctionDeclaration(statement) ? statement.name?.text : ts.isIdentifier(call || statement) ? call.text : declarations[0]?.name.text;
  if (!required.includes(name)) continue;
  assert(!entries.has(name) && declarations.length <= 1, 'Ambiguous page statement: ' + name);
  entries.set(name, statement.getText(source));
}
for (const name of required) assert(entries.has(name), 'Missing page statement: ' + name);
const js = ts.transpileModule([...entries.values()].join('\n'), { compilerOptions:{ target:ts.ScriptTarget.ES2022 } }).outputText;
const ref = value => ({value});
const mode = id => ({id,width:1280,height:800,refresh:id==='new'?60:40,orientation:0});
const result=(id,powerCurrent=()=>true)=>({current:id,modes:[mode(id)],known:true,powerCurrent,powerPublicationRevision:7});
function deferred() {
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
const make = new Function('ref', 'deferred', 'isNativeRuntime', `
let activate,deactivate,unmount,unsubGame,feedback=0,powerListener;
function onSharedPowerLifecycle(fn){powerListener=fn;return()=>{powerListener=undefined;};}
let livePower=null;
function getSharedPowerLifecycle(){return livePower;}
function sharedPowerOperationKey(power){return power.phase==='ready' ? String(power.generation):undefined;}
const reads=[],writes=[],topologies=[],scaleReads=[],scaleWrites=[];
const registry={read:(...args)=>enqueue(scaleReads,args)};
const display={getModes:()=>enqueue(reads),setMode:(...args)=>enqueue(writes,args),setTopology:(...args)=>enqueue(topologies,args),setScale:(...args)=>enqueue(scaleWrites,args)};
function enqueue(list,args){const d=deferred();list.push({...d,args});return d.promise;}
const displayModes=ref([]),displayCurrent=ref(''),displayTopology=ref('internal');
const currentDisplayMode={get value(){return displayModes.value.find(m=>m.id===displayCurrent.value)}};
const errMsg=ref(''),statusMsg=ref(''),fsrDialogOpen=ref(false),optiPickerOpen=ref(false),displayTopologyOptions=[];
const window={removeEventListener(){}},document={removeEventListener(){}};
function onActivated(fn){activate=fn;}function onDeactivated(fn){deactivate=fn;}function onUnmounted(fn){unmount=fn;}
function subscribeGameStatus(){return ()=>{};}function applyGameStatus(){}function cancelMusicVolume(){}function closeMenu(){}
function captureKeyFeedbackAction(){return ()=>++feedback;}function captureKeyFeedbackPopupActivation(){return {};}
function nextTick(){return Promise.resolve();}function topGamepadModal(){return null;}function isControlAvailable(){return true;}
function sendKeyFeedback(){++feedback;}function onGamepadBack(){}function resizeOptiDialogs(){}function onFsrDialogPointer(){}
` + js + `
return {activate,deactivate,unmount,reads,writes,topologies,scaleReads,scaleWrites,refreshDisplayModes,applyDisplayMode,applyDisplayTopology,refreshScale,applyScale,
  power:(power,notify=true)=>{livePower=power;if(notify)powerListener?.(power);}, subscribed:()=>!!powerListener,
  state:()=>({busy:displayBusy.value,scaleBusy:scaleBusy.value,scale:scalePct.value,current:displayCurrent.value,topology:displayTopology.value,error:errMsg.value,status:statusMsg.value,feedback})};
`);
const flush=async()=>{for(let i=0;i<12;++i)await Promise.resolve();};
async function initialize(f){f.activate();assert.equal(f.reads.length,1);f.reads[0].resolve(result('old'));await flush();assert.equal(f.state().current,'old');}
const cases = [
  ['retired DPI read cannot publish; latest re-entry gets exactly one read', async f=>{
    const reading=f.refreshScale();f.deactivate();f.activate();f.deactivate();f.activate();
    assert.equal(f.scaleReads.length,1);f.scaleReads[0].resolve(120);await reading;await flush();
    assert.equal(f.state().scale,100,'late registry read published into the new page epoch');assert.equal(f.scaleReads.length,2);
    f.scaleReads[1].resolve(144);await flush();assert.equal(f.state().scale,150);assert.equal(f.state().scaleBusy,false);
  }],
  ...[true,false].map(ok=>[`retired DPI write ${ok?'success':'failure'} does not publish or replay`,async f=>{
    let accepted=0;const writing=f.applyScale(125,()=>++accepted);
    f.deactivate();f.activate();assert.equal(f.scaleReads.length,0);assert.equal(f.scaleWrites.length,1);
    if(ok)f.scaleWrites[0].resolve(true);else f.scaleWrites[0].reject(new Error('retired write'));
    await flush();assert.equal(f.state().scale,100);assert.equal(f.state().error,'');assert.equal(f.state().status,'');
    assert.equal(accepted,0);assert.equal(f.scaleWrites.length,1);assert.equal(f.scaleReads.length,1);
    f.scaleReads[0].resolve(144);await writing;await flush();assert.equal(f.state().scale,150);
  }]),
  ['unmount discards queued DPI read and late failure', async f=>{
    const reading=f.refreshScale();f.deactivate();f.activate();f.unmount();f.scaleReads[0].reject(new Error('retired'));
    await reading;assert.equal(f.scaleReads.length,1);assert.equal(f.state().scaleBusy,false);
  }],
  ['same-epoch DPI commit confirms once and does not duplicate the write', async f=>{
    let accepted=0;const writing=f.applyScale(125,()=>++accepted);f.activate();
    assert.equal(f.scaleReads.length,0);f.scaleWrites[0].resolve(true);await writing;
    assert.equal(f.state().scale,125);assert.equal(f.scaleWrites.length,1);assert.equal(accepted,1);
  }],
  ['same-epoch DPI write failure rereads once and never plays success feedback', async f=>{
    let accepted=0;const writing=f.applyScale(125,()=>++accepted);
    f.scaleWrites[0].reject(new Error('simulated refusal'));await flush();
    assert.match(f.state().error,/simulated refusal/);assert.equal(f.scaleReads.length,1);assert.equal(f.state().scaleBusy,true);
    f.scaleReads[0].resolve(144);await writing;assert.equal(f.state().scale,150);
    assert.equal(f.scaleWrites.length,1);assert.equal(f.state().scaleBusy,false);assert.equal(accepted,0);
  }],
  ['coalesce same-epoch entry and manual refresh', async f=>{
    const opening=f.refreshDisplayModes();f.activate();await f.refreshDisplayModes({});assert.equal(f.reads.length,1);
    f.reads[0].resolve(result('old'));await opening;assert.equal(f.state().current,'old');assert.equal(f.state().feedback,0);
  }],
  ['latest re-entry gets one fresh read after retired refresh', async f=>{
    const opening=f.refreshDisplayModes({});f.deactivate();f.activate();f.deactivate();f.activate();assert.equal(f.reads.length,1);
    f.reads[0].resolve(result('old'));await opening;await flush();assert.equal(f.reads.length,2,'re-entry must not lose its refresh behind the retired operation');
    assert.equal(f.state().current,'');assert.equal(f.state().feedback,0);
    f.reads[1].resolve(result('new'));await flush();assert.equal(f.state().current,'new');assert.equal(f.state().busy,false);
  }],
  ['unmounted re-entry does not read', async f=>{
    const opening=f.refreshDisplayModes({});f.deactivate();f.activate();f.unmount();f.reads[0].reject(new Error('retired'));await opening;
    assert.equal(f.reads.length,1);assert.equal(f.state().error,'');assert.equal(f.state().feedback,0);assert.equal(f.state().busy,false);
  }],
  ['display mode write settles before re-entry read without retry or old feedback', async f=>{
    await initialize(f);let accepted=0;const applying=f.applyDisplayMode(mode('new'),['hz'],()=>++accepted);
    assert.equal(f.writes.length,1);assert.equal(f.writes[0].args[1].modesPublicationRevision,7);
    f.deactivate();f.activate();assert.equal(f.reads.length,1);
    f.writes[0].resolve({...mode('new'),ok:true,changed:true,preferenceSaved:true});await applying;await flush();
    assert.equal(f.writes.length,1);assert.equal(f.reads.length,2);assert.equal(f.state().current,'old');assert.equal(f.state().status,'');assert.equal(accepted,0);
    f.reads[1].resolve(result('new'));await flush();assert.equal(f.state().current,'new');
  }],
  ...[true,false].map(ok=>[`retired topology ${ok?'success':'failure'} neither publishes nor retries`,async f=>{
    await initialize(f);const applying=f.applyDisplayTopology('extend',{currentTarget:{isConnected:true}});
    f.deactivate();f.activate();assert.equal(f.reads.length,1);assert.equal(f.topologies.length,1);
    if(ok)f.topologies[0].resolve(true);else f.topologies[0].reject(new Error('retired'));
    await applying;await flush();assert.equal(f.topologies.length,1);assert.equal(f.state().topology,'internal');assert.equal(f.state().status,'');
    assert.equal(f.state().error,'');assert.equal(f.state().feedback,0);assert.equal(f.reads.length,2);
    f.reads[1].resolve(result('new'));await flush();assert.equal(f.state().current,'new');
  }]),
  ['current manual refresh still plays accepted feedback once', async f=>{
    const refreshing=f.refreshDisplayModes({});f.reads[0].resolve(result('new'));await refreshing;
    assert.equal(f.state().current,'new');assert.equal(f.state().feedback,1);
  }],
  ['same-page retired power observation cannot publish despite current epoch', async f=>{
    const refreshing=f.refreshDisplayModes({});f.reads[0].resolve(result('old',()=>false));await refreshing;
    assert.equal(f.state().current,'');assert.equal(f.state().feedback,0);assert.equal(f.reads.length,1);
  }],
];
const checks=[];
for(const [name,run] of cases) {
  try {await run(make(ref,deferred));checks.push({name,pass:true});}
  catch(error){checks.push({name,pass:false,error:error.message});process.exitCode=1;}
}
for (const [name,run] of [
  ['shared retirement takes effect before the display listener runs',async f=>{
    const initial={phase:'ready',known:true,generation:1,publicationRevision:1};
    f.activate();f.power(initial);
    f.reads[0].resolve(result('old'));f.scaleReads[0].resolve(96);await flush();
    let accepted=0;
    const scale=f.applyScale(125,()=>++accepted);
    f.power({...initial,phase:'suspending',publicationRevision:2},false);
    f.scaleWrites[0].resolve(true);await scale;
    assert.equal(f.state().scale,100);
    assert.equal(f.state().status,'');
    assert.equal(accepted,0);
    await f.refreshScale();
    await f.applyDisplayTopology('extend',{currentTarget:{isConnected:true}});
    assert.equal(f.scaleReads.length,1);
    assert.equal(f.topologies.length,0);
    f.power({...initial,generation:2,publicationRevision:3});
    assert.equal(f.scaleReads.length,2);
    f.scaleReads[1].resolve(120);f.reads[1].resolve(result('new'));await flush();
    assert.equal(f.state().scale,125);
    f.unmount();
  }],
  ['same-page wake retires old reads and coalesces replacement Ready',async f=>{
    f.activate();
    await f.applyScale(125,()=>assert.fail('unadmitted feedback'));
    assert.equal(f.reads.length,0);assert.equal(f.scaleWrites.length,0);
    f.power({phase:'ready',known:true,generation:1,publicationRevision:1});
    assert.equal(f.reads.length,1);assert.equal(f.scaleReads.length,1);
    f.power({phase:'suspending',known:true,generation:2,publicationRevision:2});
    f.power({phase:'ready',known:true,generation:2,publicationRevision:3});
    f.power({phase:'ready',known:true,generation:2,publicationRevision:4});
    assert.equal(f.reads.length,1);assert.equal(f.scaleReads.length,1);
    f.reads[0].resolve(result('old'));f.scaleReads[0].resolve(120);await flush();
    assert.equal(f.state().current,'');assert.equal(f.state().scale,100);
    assert.equal(f.reads.length,2);assert.equal(f.scaleReads.length,2);
    f.reads[1].resolve(result('new'));f.scaleReads[1].resolve(144);await flush();
    assert.equal(f.state().current,'new');assert.equal(f.state().scale,150);
    f.deactivate();assert.equal(f.subscribed(),false);
  }],
  ['same-page wake reads after late writes without replay or feedback',async f=>{
    f.activate();f.power({phase:'ready',known:true,generation:1,publicationRevision:1});
    f.reads[0].resolve(result('old'));f.scaleReads[0].resolve(96);await flush();
    const applying=f.applyScale(125,()=>assert.fail('stale feedback'));
    const topology=f.applyDisplayTopology('extend',{currentTarget:{isConnected:true}});
    f.power({phase:'ready',known:true,generation:2,publicationRevision:3});
    f.scaleWrites[0].resolve(true);f.topologies[0].reject(Error('late refusal'));
    await Promise.all([applying,topology]);await flush();
    assert.equal(f.state().error,'');assert.equal(f.state().status,'');assert.equal(f.state().feedback,0);
    assert.equal(f.state().scale,100);assert.equal(f.state().topology,null);
    assert.equal(f.scaleReads.length,2);assert.equal(f.reads.length,2);
    assert.equal(f.scaleWrites.length,1);assert.equal(f.topologies.length,1);
    f.reads[1].resolve(result('new'));f.scaleReads[1].resolve(144);await flush();
    f.unmount();assert.equal(f.subscribed(),false);
  }],
]) {
  try {await run(make(ref,deferred,true));checks.push({name,pass:true});}
  catch(error){checks.push({name,pass:false,error:error.message});process.exitCode=1;}
}
const apiSource=ts.createSourceFile('api.ts',fs.readFileSync(new URL('../src/bridge/api.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
const apiNodes=apiSource.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='captureDisplayWrite'||
  ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>d.name.getText(apiSource)==='display'));
assert.equal(apiNodes.length,2);
const apiScript=ts.transpileModule(apiNodes.map(node=>node.getText(apiSource).replace(/^export /,'')).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const makeDisplayApi=new Function('ports',`
  const getSharedPowerLifecycle=()=>ports.live;
  const sharedPowerWriteScope=p=>p?.known?[p.generation,p.suspendSerial,p.observedNotificationSequence]:null;
  const sharedPowerOperationKey=p=>sharedPowerWriteScope(p)?.join(':');
  const isSharedPowerLifecycleAdmitted=p=>p?.known===true;
  const beginSharedPowerLifecycleReadback=()=>()=>{};
  const captureBootPreferenceWrite=options=>options;
  const invoke=(command,args)=>ports.invoke(command,args);
  ${apiScript}
  return display;
`);
for(const kind of ['mode','scale','topology']){
  const name=`display API ${kind} rejects a newer publication during confirmation`;
  try{
    const original={known:true,generation:1,suspendSerial:2,observedNotificationSequence:3,publicationRevision:7};
    const ports={live:original,calls:[],async invoke(command,args){
      if(command==='power.lifecycle'){
        ports.live={...original,publicationRevision:8};
        return ports.live;
      }
      ports.calls.push(args);
      return kind==='mode'?{ok:true}:true;
    }};
    const api=makeDisplayApi(ports);
    const task=kind==='mode'?api.setMode(mode('new')):kind==='scale'?api.setScale(125):api.setTopology('extend');
    await assert.rejects(task,/电源状态已变化/);
    assert.equal(ports.calls.length,1);
    assert.equal(ports.calls[0].powerPublicationRevision,7);
    checks.push({name,pass:true});
  }catch(error){checks.push({name,pass:false,error:error.message});process.exitCode=1;}
}
assert.deepEqual(fs.readFileSync(file),bytes,'Page source shifted during test');
console.log(JSON.stringify({sourceSha256:createHash('sha256').update(bytes).digest('hex'),scope:'QuickApp selected setup and lifecycle; memory ports',checks}));
