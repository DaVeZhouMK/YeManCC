// Actual Vue setup + shared power projection + renderer bridge. No Native IPC or files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url), vue=require('vue'), ts=require('typescript');
const {parse,compileScript}=require('vue/compiler-sfc');
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
function load(source,ports,globals={}){
    const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
    const exports={};
    new Function('require','exports',...Object.keys(globals),outputText)(name=>{
        assert(Object.hasOwn(ports,name),`unbound ${name}`); return ports[name];
    },exports,...Object.values(globals));
    return exports;
}
const {descriptor,errors}=parse(read('src/components/DiagnosticLogPauseClearButton.vue'));
assert.deepEqual(errors,[]);
compileScript(descriptor,{id:'log-maintenance-template',inlineTemplate:true});
const setup=compileScript(descriptor,{id:'log-maintenance-power'}).content;
const ready=(generation=4,publicationRevision=11)=>({phase:'ready',generation,suspendSerial:generation+3,
    observedNotificationSequence:generation+4,publicationRevision,known:true,hardwareWritesAllowed:true,notificationPending:false});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const results=[];
async function run(name,test){
    let fact=ready(), terminal, notifications=true, unmount, cues=0;
    const calls=[], emitted=[];
    const ipc={on:()=>()=>{},async invoke(cmd,args){
        if(cmd==='power.lifecycle')return fact;
        assert.equal(cmd,'logs.deleteCurrent');calls.push(args);
        return terminal?terminal.promise:receipt;
    }};
    const power=load(read('src/bridge/powerLifecycleState.ts'),{'./ipc':ipc});
    const diagnostics=load(read('src/bridge/fanDiagnostics.ts'),{vue,'./ipc':ipc,'./powerLifecycleState':power});
    const module=load(read('src/bridge/diagnosticLogMaintenance.ts'),{'./ipc':ipc,'./powerLifecycleState':power,'./fanDiagnostics':diagnostics});
    const gates={gyro:true,virtual:false};
    const receipt={protocol:'ymcc.current-diagnostic-logs.v4',ok:true,busy:false,captured:true,pauseAcknowledged:true,
        deleteAttempted:true,restored:true,originalGates:gates,restoredGates:gates,pauseError:'',deleteError:'',restoreError:'',
        files:module.CURRENT_DIAGNOSTIC_LOG_FILES.map(name=>({name,state:'missing',error:''}))};
    assert.equal(receipt.files.length,19);
    assert.equal(receipt.files.at(-1).name,'virtual-gamepad-frames.log');
    for(const version of [1,2,3,4]){
        const files=receipt.files.slice(0,15+version);
        const validate=rows=>module.deleteCurrentDiagnosticLogs({current:()=>true,wire:{}},
            async()=>({...receipt,protocol:'ymcc.current-diagnostic-logs.v'+version,files:rows}));
        assert.equal((await validate(files)).ok,true);
        assert.equal((await validate(files.slice(1))).ok,false);
        if(version<4)assert.equal((await validate(receipt.files)).ok,false);
    }
    const first=deferred(), stop=power.onSharedPowerLifecycle(state=>{if(power.isSharedPowerLifecycleAdmitted(state))first.resolve();});
    await first.promise;
    const panel=vue.markRaw({isConnected:true,contains:()=>false}), opener=vue.markRaw({}), props=vue.reactive({active:true});
    const document={activeElement:{},body:{}};
    const page=load(setup,{
        vue:{...vue,getCurrentInstance:()=>({uid:1}),onBeforeUnmount:fn=>{unmount=fn;}}, './AppIcon.vue':{},
        '@/gamepad/controlScope':{gamepadTargetInCurrentLayer:()=>true,isControlAvailable:()=>true,openGamepadDropdown:()=>false,topGamepadModal:()=>panel},
        '@/gamepad/focus':{focusGamepadElement(){}},
        '@/bridge/keyFeedback':{captureKeyFeedbackPopupActivation:()=>null,createPopupKeyFeedback:()=>({show(){},close(){}}),sendKeyFeedback(){++cues;}},
        '@/bridge/diagnosticLogMaintenance':module,
        '@/bridge/powerLifecycleState':{...power,onSharedPowerLifecycle:(fn,options)=>power.onSharedPowerLifecycle(state=>{if(notifications)fn(state);},options)},
    },{document,window:new EventTarget()}).default.setup(props,{expose(){},emit:(...event)=>emitted.push(event)});
    page.panel.value=panel; page.trigger.value=opener;
    const publish=next=>{fact=next;power.beginSharedPowerLifecycleReadback()(next);};
    const open=()=>page.open({currentTarget:opener}), confirm=()=>page.confirm({currentTarget:panel});
    try{
        await test({page,open,confirm,publish,calls,emitted,module,power,hold:()=>terminal=deferred(),
            quiet:()=>{notifications=false;},cues:()=>cues});
        results.push(name);
    } finally {unmount();stop();}
}
await run('old delete confirmation cannot borrow Ready even with a delayed presentation callback',async ({open,confirm,publish,calls,quiet})=>{
    await open();quiet();publish({...ready(4,12),phase:'suspended',hardwareWritesAllowed:false});publish(ready(5,13));
    await confirm();assert.equal(calls.length,0,'an old dialog issued a current-log delete on successor Ready');
    await open();await confirm();assert.deepEqual(calls,[{powerScope:[5,8,9],powerPublicationRevision:13}]);
});
await run('same episode publication change dismisses old dialog without authorizing replay',async ({page,open,confirm,publish,calls})=>{
    await open();assert(page.showConfirmation.value);publish(ready(4,12));
    assert.equal(page.showConfirmation.value,false);await confirm();assert.equal(calls.length,0);
});
await run('denied episode cannot open confirmation',async ({page,open,publish})=>{
    publish({...ready(4,12),phase:'suspended',hardwareWritesAllowed:false});
    await open();assert.equal(page.showConfirmation.value,false);
});
await run('bridge rejects an expired permit without IPC even if called directly',async ({module,power,publish,calls})=>{
    const permit=power.captureSharedPowerPublicationPermit();assert(permit);
    publish(ready(4,12));
    const result=await module.deleteCurrentDiagnosticLogs(permit);
    assert.equal(result.ok,false);assert.equal(result.changed,false);assert.equal(calls.length,0);
});
await run('terminal receipt remains visible to the owner but does not cue the retired dialog',async ({open,confirm,publish,calls,emitted,hold,cues,module})=>{
    const terminal=hold();await open();const pending=confirm();assert.equal(calls.length,1);
    publish(ready(5,13));
    const gates={gyro:false,virtual:true};
    terminal.resolve({protocol:'ymcc.current-diagnostic-logs.v4',ok:true,busy:false,captured:true,pauseAcknowledged:true,
        deleteAttempted:true,restored:true,originalGates:gates,restoredGates:gates,pauseError:'',deleteError:'',restoreError:'',
        files:module.CURRENT_DIAGNOSTIC_LOG_FILES.map(name=>({name,state:'missing',error:''}))});
    await pending;assert.equal(calls.length,1);assert.equal(cues(),0);
    assert(emitted.some(([event,status])=>event==='status'&&status.includes('原日志开关已恢复')));
    assert(emitted.some(([event])=>event==='changed'));
});
console.log(JSON.stringify({ok:true,results,nativeIpc:false,filesystemWrites:false},null,2));
