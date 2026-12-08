import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {preparePerformanceEvidence} from './fixtures/performance_entry_evidence.mjs';
const root=path.resolve(import.meta.dirname,'..');
const args=process.argv.slice(2);
const requested=!args.length||(args.length===1&&args[0]==='--stdout-only')?null:
 args.length===2&&args[0]==='--out'?args[1]:args.length===1?args[0]:'';
assert(requested===null||(requested&&!requested.startsWith('-')),'Usage: [--stdout-only | --out workspace-directory | workspace-directory]');
const writeEvidence=preparePerformanceEvidence(requested??undefined,'performance-slider-repeat.json',{allowExisting:true,createParents:true});
const require=createRequire(path.join(root,'package.json'));
const {buildSync,transformSync}=require('esbuild'),ts=require('typescript');
const source=fs.readFileSync(path.join(root,'src/gamepad/sliderRepeat.ts'),'utf8');
const compiled=buildSync({entryPoints:[path.join(root,'src/gamepad/sliderRepeat.ts')],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const module={exports:{}};vm.runInNewContext(compiled,{module,exports:module.exports});
const {editRepeatInterval:interval,heldEditSteps,EDIT_LARGE_STEP}=module.exports;
const engine=fs.readFileSync(path.join(root,'src/gamepad/engine.ts'),'utf8');
const ast=ts.createSourceFile('engine.ts',engine,ts.ScriptTarget.Latest,true);
const functions=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['resetInlineEditCadence','fanNodeEditRepeatInterval','adjustSlider'].includes(n.name?.text)).map(n=>n.getText(ast)).join('\n');
assert.equal(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['resetInlineEditCadence','fanNodeEditRepeatInterval','adjustSlider'].includes(n.name?.text)).length,3);
const fanSource='let inlineEditElement=null,inlineEditDirectionKey="",inlineEditStartedAt=0,inlineEditLastRepeatAt=0; const FAN_NODE_EDIT_REPEAT=55;'+functions;
const sliderCues=[];
const context=vm.createContext({editRepeatInterval:interval,document:{activeElement:null},Event:class{constructor(type){this.type=type}},
 sliderEditMode:null, isGamepadFocusCandidate:()=>true, gamepadTargetInCurrentLayer:()=>true,
 captureKeyFeedbackPower:()=>null, cancelPerformanceSliderEdit(){throw Error('Unexpected slider cancellation')},
 sendKeyFeedback(cue){sliderCues.push(cue)}});
vm.runInContext(transformSync(fanSource,{loader:'ts',target:'es2020'}).code,context);
const fanFile=fs.readFileSync(path.join(root,'src/views/FanView.vue'),'utf8');
const fanScript=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(fanFile)[1];
const fanAst=ts.createSourceFile('FanView.ts',fanScript,ts.ScriptTarget.Latest,true);
const fanMethodNames=['normalizeEditedNodes','beginCurveDraft','ownsCurveDraft','replaceCurveDraft','curveNodeChange',
 'onGraphSpatialEdit','ownsCurveInput','stopGraphNodeEditing','clearCurveDrag','discardCurveDrag','onDocumentVisibilityChange'];
const fanFunctions=fanAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&fanMethodNames.includes(n.name?.text));
assert.equal(fanFunctions.length,fanMethodNames.length);
const fanMethods=fanFunctions.map(n=>n.getText(fanAst)).join('\n');
const fanDeactivate=fanAst.statements.find(n=>ts.isExpressionStatement(n)&&ts.isCallExpression(n.expression)&&n.expression.expression.getText(fanAst)==='onDeactivated');
assert(fanDeactivate,'Actual fan deactivation hook is required');
const fanCurveModule={exports:{}};
vm.runInNewContext(buildSync({entryPoints:[path.join(root,'src/bridge/fanCurve.ts')],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text,{module:fanCurveModule,exports:fanCurveModule.exports});
const fanTarget={};
const fanContext=vm.createContext({
 normalizeFanNodes:fanCurveModule.exports.normalizeFanNodes,graphDragArmed:{value:1},
 selectedPreset:{value:'balanced'},armedCurveFeedbackPower:null,pointerCurveDrag:null,curveFeedbackEpoch:0,fanBootFeedbackEpoch:0,
 heldEditSteps,EDIT_LARGE_STEP,isGamepadFocusCandidate:target=>target===fanTarget,topGamepadModal:()=>null,openGamepadDropdown:()=>null,
 nodes:{value:[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:25},{tempC:70,dutyPercent:50},{tempC:100,dutyPercent:100}]},
 selectNode(){},syncGraphNodeEditMarker(){},emitNativeEvent(event,data){thisFanEvents.push({event,data})},
 document:{hidden:false},viewVisible:true,viewActive:true,stopTelemetry(){},stopBusyTicker(){},
 syncControlSwitchLock(){},hasCurrentControlCommit:()=>false,controlActive:{value:false},startBusyTicker(){},startTelemetry(){},
});
const thisFanEvents=[];
vm.runInContext(transformSync(fanMethods+'\nvar deactivateFan='+fanDeactivate.expression.arguments[0].getText(fanAst)+';',{loader:'ts',target:'es2020'}).code,fanContext);
function armFan(){fanContext.graphDragArmed.value=1;fanContext.armedCurveDraft=fanContext.beginCurveDraft(fanTarget);}
const cases=[];
function check(name,run){try{run();cases.push({name,pass:true})}catch(error){cases.push({name,pass:false,error:String(error.stack||error)})}}
check('Edit cadence starts at the actual fan reference: 55ms',()=>{
 for(const held of [0,1,100,399,400])assert.equal(interval(held),55);
});
check('Only the interval changes, linearly from 55ms to 25ms',()=>{
 for(let held=0;held<=2500;held++)assert.equal(interval(held),55-Math.floor(Math.min(1600,Math.max(0,held-400))*30/1600));
 assert.deepEqual([400,800,1200,1600,2000].map(t=>interval(t)),[55,48,40,33,25]);
});
check('Opt-in rates scale the actual ramp without changing the default',()=>{
 for(let held=0;held<=2500;held++) {
  assert.equal(interval(held,55,true,70),Math.ceil(interval(held)*100/70));
  assert.equal(interval(held,55,true,50),interval(held)*2);
  assert.equal(interval(held,55,true,0),interval(held));
 }
 assert.deepEqual([interval(0,55,true,70),interval(2000,55,true,70),interval(0,55,false,50)],[79,36,110]);
});
check('Long holds remain bounded; disabling acceleration retains base cadence',()=>{
 for(const held of [2000,10000,Number.MAX_SAFE_INTEGER])assert.equal(interval(held),25);
 for(const held of [0,1000,20000])assert.equal(interval(held,55,false),55);
});
check('Invalid time/base cannot cause runaway zero-delay repetition',()=>{
 for(const held of [NaN,Infinity,-100])assert.equal(interval(held),55);
 for(const base of [NaN,Infinity,-55,0])assert.equal(interval(0,base),55);
 for(const base of [1,20,55,150,10000])for(const held of [0,1000,10000])assert(interval(held,base)>=5&&interval(held,base)<=220);
});
check('Actual fan browser consumer accelerates interval, preserving one-step edits',()=>{
 const node={dataset:{gpInlineEditRepeatMs:'55'}};
 const observed=[0,400,800,1200,1600,2000].map(now=>context.fanNodeEditRepeatInterval(node,now,'x:1'));
 assert.deepEqual(observed,[55,55,48,40,33,25]);
});
check('Fan direction/axis/selected node changes reset acceleration',()=>{
 context.resetInlineEditCadence();const a={dataset:{gpInlineEditRepeatMs:'55'}},b={dataset:{gpInlineEditRepeatMs:'55'}};
 context.fanNodeEditRepeatInterval(a,0,'x:1');assert.equal(context.fanNodeEditRepeatInterval(a,2500,'x:1'),25);
 assert.equal(context.fanNodeEditRepeatInterval(a,2501,'x:-1'),55);
 assert.equal(context.fanNodeEditRepeatInterval(a,5001,'x:-1'),25);
 assert.equal(context.fanNodeEditRepeatInterval(a,5002,'y:-1'),55);
 assert.equal(context.fanNodeEditRepeatInterval(a,8002,'y:-1'),25);
 assert.equal(context.fanNodeEditRepeatInterval(b,8003,'y:-1'),55);
});
check('Releasing fan editing or leaving the node resets the hold clock',()=>{
 const node={dataset:{gpInlineEditRepeatMs:'55'}};
 context.fanNodeEditRepeatInterval(node,10000,'x:1');assert.equal(context.fanNodeEditRepeatInterval(node,13000,'x:1'),25);
 context.fanNodeEditRepeatInterval(null,13001,'');assert.equal(context.fanNodeEditRepeatInterval(node,13002,'x:1'),55);
});
check('Actual slider consumer advances exactly one grid step even on arbitrarily many held events',()=>{
 const input={tagName:'INPUT',type:'range',dataset:{gpRepeatIntervalMs:'55'},min:'0',max:'10000',step:'1',value:'0',events:[],dispatchEvent(e){this.events.push({type:e.type,value:Number(this.value)})}};
 context.document.activeElement=context.sliderEditMode=input;
 Object.defineProperty(input,'valueAsNumber',{get(){return Number(this.value)}});
 sliderCues.length=0;
 for(let i=0;i<1000;i++){const before=Number(input.value);context.adjustSlider(1);assert.equal(Number(input.value),before+1);}
 for(let i=0;i<1000;i++){const before=Number(input.value);context.adjustSlider(-1);assert.equal(Number(input.value),before-1);}
 assert(input.events.every(e=>e.type==='input'));assert.equal(input.events.length,2000);
 assert.deepEqual(sliderCues,Array(1000).fill('SliderUp').concat(Array(1000).fill('SliderDown')));
});
check('Actual off-grid control still reaches the adjacent grid point without skipping',()=>{
 const input={tagName:'INPUT',type:'range',dataset:{gpStep:'5',gpStepBase:'0',gpRepeatIntervalMs:'55'},min:'1',max:'100',step:'any',value:'13',dispatchEvent(){}};
 context.document.activeElement=context.sliderEditMode=input;
 Object.defineProperty(input,'valueAsNumber',{get(){return Number(this.value)}});
 context.adjustSlider(1);assert.equal(Number(input.value),15);
 input.value='13';context.adjustSlider(-1);assert.equal(Number(input.value),10);
});
function sliderReentry(onInput, {connected=true}={}) {
 const events=[];
 const input={tagName:'INPUT',type:'range',dataset:{},min:'0',max:'10',step:'1',value:'5',isConnected:connected,
  get valueAsNumber(){return Number(this.value)},dispatchEvent(event){events.push(event.type);onInput(this);}};
 context.document.activeElement=context.sliderEditMode=input;
 sliderCues.length=0;
 context.adjustSlider(1);
 assert.deepEqual(events,['input']);
 assert.deepEqual(sliderCues,[]);
 return input;
}
check('Synchronous edit cancellation restores only the unchanged proposed value and suppresses feedback',()=>{
 const input=sliderReentry(()=>{context.sliderEditMode=null;});
 assert.equal(input.value,'5');
 const externallyChanged=sliderReentry(input=>{context.sliderEditMode=null;input.value='3';});
 assert.equal(externallyChanged.value,'3');
 const disconnected=sliderReentry(()=>{context.sliderEditMode=null;},{connected:false});
 assert.equal(disconnected.value,'6');
});
check('A synchronous edit handoff never restores the old input or emits a cue on the new layer',()=>{
 const successor={};
 const prior=sliderReentry(()=>{context.document.activeElement=context.sliderEditMode=successor;});
 assert.equal(prior.value,'6');
 assert.equal(context.sliderEditMode,successor);
 assert.equal(context.document.activeElement,successor);
});
check('Actual fan node crosses the temperature step threshold without accelerating duty or committing hardware',()=>{
 armFan();
 const edits=[{dx:1,dy:0,temp:41,duty:25},{dx:-1,dy:0,heldMs:999,temp:40,duty:25},
  {dx:1,dy:0,heldMs:1000,temp:45,duty:25},{dx:0,dy:-1,heldMs:3000,temp:45,duty:26},
  {dx:0,dy:1,heldMs:3000,temp:45,duty:25},{dx:-1,dy:0,heldMs:3000,temp:40,duty:25}];
 for(const {dx,dy,heldMs,temp,duty} of edits){let prevented=false;fanContext.onGraphSpatialEdit(1,{currentTarget:fanTarget,detail:{dx,dy,heldMs},preventDefault(){prevented=true}});assert(prevented);assert.equal(fanContext.nodes.value[1].tempC,temp);assert.equal(fanContext.nodes.value[1].dutyPercent,duty);}
 assert.equal(thisFanEvents.length,0);
});
check('Actual fan deactivation ends edit cadence but does not change the fan control intent',()=>{
 armFan();const before=JSON.stringify(fanContext.nodes.value);fanContext.deactivateFan();
 assert.equal(fanContext.graphDragArmed.value,null);assert.equal(fanContext.viewActive,false);assert.equal(JSON.stringify(fanContext.nodes.value),before);
 assert.equal(thisFanEvents.at(-1).event,'gamepad.fan-node-edit');assert.equal(thisFanEvents.at(-1).data.active,false);
});
check('Actual hidden fan page ends editing, then ignores stale direction events',()=>{
 fanContext.viewActive=true;fanContext.document.hidden=true;armFan();
 const before=JSON.stringify(fanContext.nodes.value);fanContext.onDocumentVisibilityChange();assert.equal(fanContext.graphDragArmed.value,null);
 fanContext.onGraphSpatialEdit(1,{currentTarget:fanTarget,detail:{dx:1,dy:0,heldMs:3000},preventDefault(){throw Error('A cancelled edit must not consume direction input')}});
 assert.equal(JSON.stringify(fanContext.nodes.value),before);assert.equal(thisFanEvents.at(-1).data.active,false);
});
check('Cadence policy adds no timer or poller; caller owns the existing input clock',()=>{
 assert.doesNotMatch(source,/\b(?:setInterval|setTimeout|requestAnimationFrame)\s*\(/);
 assert.doesNotMatch(functions,/sliderRepeatDelta|speedMultiplier|Math\.floor\(elapsed/);
});
const report={pass:cases.every(c=>c.pass),count:cases.length,cases,hardwareCalls:0,scope:'Production interval helper, actual browser fan cadence and actual slider adjustment; memory-only clock/DOM boundary.'};
writeEvidence?.(report);
console.log(JSON.stringify(report,null,2));if(!report.pass)process.exitCode=1;
