// Offline fixture: production renderer bridge and shared power source, fake IPC only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../package.json',import.meta.url));
const ts=require('typescript');
const {parse,compileScript}=require('vue/compiler-sfc');
const read=file=>fs.readFileSync(new URL(`../${file}`,import.meta.url),'utf8');
function load(file,imports){return evaluate(read(file),imports);}
function evaluate(source,imports,window){
    const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
    const exports={};
    new Function('require','exports','window',outputText)(name=>{
        assert(Object.hasOwn(imports,name),`unbound fixture import: ${name}`);
        return imports[name];
    },exports,window);
    return exports;
}
const view=read('src/views/PowerView.vue');
const {descriptor,errors}=parse(view,{filename:'PowerView.vue'});
assert.deepEqual(errors,[]);
compileScript(descriptor,{id:'network-maintenance-fixture',inlineTemplate:true});
assert.match(descriptor.template.content,/@click="confirmNetworkMaintenance"/);
assert.match(descriptor.template.content,/@click="requestNetworkMaintenance\('rollback'\)"/);
assert.match(descriptor.template.content,/唤醒后和 GamingHome 自动启动网络加速时，只使用已迁移的启用任务/);
assert.equal((descriptor.scriptSetup.content.match(/await maintainNetworkAccelerationStartup\(/g)||[]).length,1);
const defer=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};};
const ready=(generation=4,publicationRevision=11)=>({phase:'ready',generation,suspendSerial:generation+3,
    observedNotificationSequence:generation+4,publicationRevision,known:true,hardwareWritesAllowed:true,notificationPending:false});
const cases=[];
async function scenario(name,test){
    let fact=ready(), readPort=null, sendPort=null, bootPort=null;
    const sent=[];
    const commands=[];
    const ipc={
        on:()=>()=>{},
        async invoke(cmd,args,opts){
            commands.push(cmd);
            if(cmd==='power.lifecycle')return readPort?readPort(opts):fact;
            if(cmd==='updateAccel.bootTask')return bootPort?bootPort(args):{ok:true,enabled:1,present:1,coordinated:0};
            const operation=cmd==='bootTask.networkAccelerationMigrate'?'migrate':'rollback';
            assert.equal(cmd,operation==='migrate'?'bootTask.networkAccelerationMigrate':'bootTask.networkAccelerationRollback');
            sent.push({cmd,args,opts});
            const receipt={ok:true,status:'complete',operation,slot:args.slot,powerGeneration:args.powerScope[0],powerPublication:args.powerPublicationRevision};
            return sendPort?sendPort(receipt):receipt;
        },
    };
    // The actual projection uses the same IPC fake for its first shared read.
    const power=load('src/bridge/powerLifecycleState.ts',{'./ipc':ipc});
    const started=defer();
    const release=power.onSharedPowerLifecycle(state=>{if(power.isSharedPowerLifecycleAdmitted(state))started.resolve()});
    await started.promise;
    const bridge=load('src/bridge/networkAccelerationStartup.ts',{
        './powerLifecycleState':power,'./ipc':ipc,'./yeman':{createTask(){assert.fail('must not create an unrelated task');}},
        './settingsRepository':{getSettingsGeneration:()=>1,assertSettingsGeneration:g=>assert.equal(g,1),
            loadSettings:async()=>({startupDesired:{networkAccelerationOnBoot:true}}),getSettingsRecoveryState:()=>({status:'ready'}),
            updateSettings(){assert.fail('maintenance must not persist a toggle setting');}},
    });
    const publish=next=>{fact=next;power.beginSharedPowerLifecycleReadback()(fact);};
    try{await test({bridge,power,commands,sent,publish,setRead:f=>readPort=f,setSend:f=>sendPort=f,setBoot:f=>bootPort=f,current:()=>power.getSharedPowerLifecycle()});cases.push(name);}
    finally{release();}
}
await scenario('fixed slot and exact freshly confirmed wire publication',async({bridge,sent,commands})=>{
    await bridge.maintainNetworkAccelerationStartup('migrate',0);
    await bridge.maintainNetworkAccelerationStartup('rollback',1);
    assert.deepEqual(sent,[{cmd:'bootTask.networkAccelerationMigrate',args:{slot:0,powerScope:[4,7,8],powerPublicationRevision:11},opts:undefined},
        {cmd:'bootTask.networkAccelerationRollback',args:{slot:1,powerScope:[4,7,8],powerPublicationRevision:11},opts:undefined}]);
    assert.deepEqual(commands.slice(-4),['power.lifecycle','bootTask.networkAccelerationMigrate','power.lifecycle','bootTask.networkAccelerationRollback']);
});
await scenario('arbitrary operation and scheduler slot rejected locally',async({bridge,sent})=>{
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('run',0),/无效/);
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('migrate',2),/无效/);
    assert.equal(sent.length,0);
});
await scenario('suspended and pending denial without submission',async({bridge,sent,publish})=>{
    publish({...ready(4,12),phase:'suspended',hardwareWritesAllowed:false});
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('migrate',0),/电源状态/);
    publish({...ready(5,13),notificationPending:true});
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('rollback',0),/电源状态/);
    assert.equal(sent.length,0);
});
await scenario('changed publication while confirming is not a new grant',async({bridge,setRead,sent,publish})=>{
    const pending=defer(),entered=defer();setRead(()=>{entered.resolve();return pending.promise;});
    const flight=bridge.maintainNetworkAccelerationStartup('migrate',0);await entered.promise;
    publish(ready(4,12));pending.resolve(ready(4,12));
    await assert.rejects(flight,/电源状态/);assert.equal(sent.length,0);
});
await scenario('hidden view before submission retires even with a matching readback',async({bridge,setRead,sent})=>{
    const abort=new AbortController(),pending=defer(),entered=defer();setRead(()=>{entered.resolve();return pending.promise;});
    const flight=bridge.maintainNetworkAccelerationStartup('rollback',1,abort.signal);await entered.promise;
    abort.abort();pending.resolve(ready());
    await assert.rejects(flight,/电源状态/);assert.equal(sent.length,0);
});
await scenario('failed preflight reports no maintenance submission and leaves explicit action available',async({bridge,setRead,sent,commands})=>{
    setRead(()=>{throw Error('power.lifecycle timed out');});
    const before=commands.length;
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('migrate',0),/无法确认电源状态.*未提交任务维护/);
    assert.deepEqual(commands.slice(before),['power.lifecycle']);
    assert.equal(sent.length,0);
    setRead(()=>ready());
    assert.equal((await bridge.maintainNetworkAccelerationStartup('rollback',1)).status,'complete');
    assert.equal(sent.length,1);
});
await scenario('retired preflight rejection is not reported as a transport failure',async({bridge,setRead,sent})=>{
    const abort=new AbortController(),entered=defer();
    setRead(({signal})=>new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(Error('IPC request retired')),{once:true});
        entered.resolve();
    }));
    const flight=bridge.maintainNetworkAccelerationStartup('rollback',1,abort.signal);
    const rejected=assert.rejects(flight,/电源状态已变化/);
    await entered.promise;
    abort.abort();
    await rejected;
    assert.equal(sent.length,0);
});
await scenario('partial terminal result survives revocation; queued write cannot borrow Ready',async({bridge,setSend,sent,publish,current})=>{
    const pending=defer(),entered=defer(),abort=new AbortController();
    setSend(receipt=>{entered.resolve(receipt);return pending.promise;});
    const flight=bridge.maintainNetworkAccelerationStartup('migrate',0,abort.signal);const receipt=await entered.promise;
    const queued=bridge.maintainNetworkAccelerationStartup('rollback',1);
    const rejected=assert.rejects(queued,/电源状态/);
    abort.abort();publish({...ready(4,12),phase:'suspending',hardwareWritesAllowed:false});publish(ready(5,13));
    assert.equal(current().generation,5);
    pending.resolve({...receipt,ok:false,status:'companion-created-retired'});
    assert.equal((await flight).status,'companion-created-retired');await rejected;assert.equal(sent.length,1);
});
await scenario('bad and lost terminal replies do not trigger fallback writes',async({bridge,setSend,sent})=>{
    setSend(receipt=>({...receipt,slot:1}));
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('migrate',0),/回执未确认.*不会自动重试/);
    setSend(()=>{throw Error('IPC delivery lost');});
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('rollback',0),/结果未确认.*不会自动重试/);
    assert.equal(sent.length,2);
});
await scenario('terminal receipt must use a Native status reachable for its operation',async({bridge,setSend,sent})=>{
    const native=read('native/network_acceleration_task_migration.h');
    const labels=[...native.matchAll(/case S::\w+:return "([a-z-]+)";/g)].map(match=>match[1]);
    assert.equal(labels.length,16);assert.equal(new Set(labels).size,labels.length);
    const migrateOnly=new Set(['backup-failed','companion-submission-failed','companion-unconfirmed',
        'companion-created-retired','companion-created-definition-changed']);
    const rollbackOnly=new Set(['invalid-backup','login-restored-retired','login-restored-definition-changed',
        'companion-delete-failed','companion-delete-unconfirmed']);
    for(const operation of ['migrate','rollback']){
        for(const status of ['unexpected-status','',...labels]){
            const incompatible=operation==='migrate'?rollbackOnly:migrateOnly;
            const accepted=labels.includes(status)&&!incompatible.has(status);
            setSend(receipt=>({...receipt,ok:status==='complete',status}));
            const before=sent.length,submission=bridge.maintainNetworkAccelerationStartup(operation,0);
            if(accepted)assert.equal((await submission).status,status);
            else await assert.rejects(submission,/回执未确认.*不会自动重试/,`${operation} incorrectly accepted status ${JSON.stringify(status)}`);
            assert.equal(sent.length,before+1,'no fallback write or retry');
        }
    }
});
await scenario('default startup and presentation read do not submit maintenance',async({bridge,sent})=>{
    await bridge.ensureNetworkAccelerationStartupDefault(new AbortController().signal);
    assert.equal(await bridge.readNetworkAccelerationStartup(),true);
    assert.equal(sent.length,0);
});
await scenario('only a valid two-slot task snapshot can supply the switch state',async({bridge,setBoot,commands})=>{
    for(let present=0;present<4;present++)for(let enabled=0;enabled<4;enabled++)for(let coordinated=0;coordinated<4;coordinated++){
        setBoot(()=>({ok:true,present,enabled,coordinated}));
        if(((enabled|coordinated)&~present)===0)assert.equal(await bridge.readNetworkAccelerationStartup(),enabled!==0);
        else await assert.rejects(bridge.readNetworkAccelerationStartup(),/回执未确认/);
    }
    const valid={ok:true,present:3,enabled:1,coordinated:2};
    for(const reply of [null,undefined,{}, {...valid,ok:1},{...valid,enabled:undefined},{...valid,enabled:'0'},
        {...valid,enabled:NaN},{...valid,present:4},{...valid,coordinated:-1},{...valid,coordinated:0.5}]){
        setBoot(()=>reply);
        await assert.rejects(bridge.readNetworkAccelerationStartup(),/回执未确认/);
    }
    setBoot(()=>({ok:false,reason:'network-acceleration-power-expired',rollbackOk:false}));
    await assert.rejects(bridge.readNetworkAccelerationStartup(),/电源许可已撤销.*回退未确认/);
    assert.equal(commands.filter(cmd=>cmd==='updateAccel.bootTask').length,75);
});
await scenario('late network startup read cannot cross Ready publication or suspend',async({bridge,setBoot,commands,publish})=>{
    const receipt={ok:true,present:3,enabled:2,coordinated:1};
    const first=defer();let original;
    setBoot(args=>{original=args;return first.promise;});
    const old=bridge.readNetworkAccelerationStartup();
    publish(ready(4,12));first.resolve(receipt);
    await assert.rejects(old,/电源状态已变化/);
    assert.deepEqual(original,{powerScope:[4,7,8],powerPublicationRevision:11});
    const second=defer();setBoot(()=>second.promise);
    const oldAgain=bridge.readNetworkAccelerationStartup();
    publish({...ready(5,13),phase:'suspended',hardwareWritesAllowed:false});second.resolve(receipt);
    await assert.rejects(oldAgain,/电源状态已变化/);
    const count=commands.filter(cmd=>cmd==='updateAccel.bootTask').length;
    await assert.rejects(bridge.readNetworkAccelerationStartup(),/电源状态已变化/);
    assert.equal(commands.filter(cmd=>cmd==='updateAccel.bootTask').length,count);
    publish(ready(5,14));setBoot(args=>{
        assert.deepEqual(args,{powerScope:[5,8,9],powerPublicationRevision:14});
        return {...receipt,enabled:0};
    });
    assert.equal(await bridge.readNetworkAccelerationStartup(),false);
});
// Actual Vue setup and template wiring; lifecycle and read ports are in-memory substitutes.
function createPage(bridge,power,overrides={}){
    const vue=require('vue');
    let mount,activate,unmount;
    const noop=async()=>false;
    const captureTaskBatchPower=()=>{
        const permit=power.captureSharedPowerPublicationPermit();assert(permit);
        const check=()=>{if(!permit.current())throw Error('expired');};
        return {...permit.wire,publicationRevision:permit.wire.powerPublicationRevision,check,confirm:async()=>check()};
    };
    const bindScheduledTaskPower=(permit,revision)=>{assert.equal(permit.publicationRevision,revision);return permit;};
    const reads={captureTaskBatchPower,bindScheduledTaskPower,taskExists:noop,searchState:noop,readBootMirrorState:noop,readBootRtssState:noop,readHardwareGpuSchedule:noop,...overrides};
    const imports={vue:{...vue,inject:()=>undefined,onMounted:fn=>{mount=fn;},onActivated:fn=>{activate=fn;},
        onDeactivated:()=>{},onUnmounted:fn=>{unmount=fn;}},'@/bridge/yeman':reads,'@/bridge/uiLifecycle':{isUiVisible:()=>true,onUiVisibilityChange:()=>()=>{}},
        '@/bridge/networkAccelerationStartup':bridge,'@/bridge/powerLifecycleState':power,'@/bridge/desktopModeStartup':overrides.desktop??{},'@/bridge/keyFeedback':overrides.keyFeedback??{},
        '@/bridge/settingsRepository':{readSettingsSection:async()=>({})},'@/bridge/gameBarControllerStartup':{readGameBarControllerEnabled:noop,...overrides.gameBar}};
    for(const name of ['BootModesPanel','SettingsSections','IntegratedPage','Toggle','InlineIcon'])imports['@/components/'+name+'.vue']={};
    const compiled=compileScript(parse(view).descriptor,{id:'network-maintenance-setup'}).content;
    const page=evaluate(compiled,imports,new EventTarget()).default.setup({}, {expose(){}});
    activate();
    if(overrides.mount)mount();
    return {page,unmount};
}
function startupToolBridge(power,invoke){
    const path='src/bridge/yeman.ts',ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true);
    const names=new Set(['bindScheduledTaskPower','executePowerScoped','openSearchFolder','openStartupTaskTool','deleteAllYemanTasks','restoreAllYemanTasks']);
    const selected=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&names.has(node.name?.text));
    assert.equal(selected.length,names.size);
    return evaluate(`const {getSharedPowerLifecycle,invoke,denied}=require('ports');
        const captureTaskBatchPower=denied, getSettingsGeneration=denied;
        ${selected.map(node=>node.getText(ast)).join('\n')}`,{ports:{getSharedPowerLifecycle:power.getSharedPowerLifecycle,invoke,
        denied:()=>assert.fail('explicit permit must not recapture or reach retired task IO')}});
}
const explicitTaskPower=()=>({powerScope:[4,7,8],publicationRevision:11,check(){},async confirm(){}});
await scenario('startup bridge rejects all stale tool permits before dispatch',async({power,publish})=>{
    const b=startupToolBridge(power,()=>assert.fail('retired permit reached Native'));
    const permit=explicitTaskPower();publish(ready(4,12));
    for(const run of [()=>b.openStartupTaskTool(permit),()=>b.openSearchFolder(()=>true,permit),
        ()=>b.deleteAllYemanTasks(permit),()=>b.restoreAllYemanTasks(permit)])await assert.rejects(run(),/电源状态/);
});
await scenario('scoped startup launch uses exact wire and rejects a late IPC success',async({power,publish})=>{
    const result=defer(),calls=[];let confirms=0;
    const b=startupToolBridge(power,(op,args)=>{calls.push({op,args});return result.promise;});
    const permit={...explicitTaskPower(),async confirm(){++confirms;}};
    const first=b.openStartupTaskTool(permit);
    assert.equal(calls.length,1);assert.equal(calls[0].op,'shell.executeScoped');
    assert.deepEqual(calls[0].args.powerScope,[4,7,8]);assert.equal(calls[0].args.powerPublicationRevision,11);
    result.resolve(true);assert.equal(await first,true);assert.equal(confirms,1);
    const late=b.openStartupTaskTool(permit);publish(ready(4,12));await assert.rejects(late,/电源状态/);
    assert.equal(calls.length,2);assert.equal(confirms,1);
});
await scenario('startup page rejects GPU result waiting behind unrelated reads across publication',async({bridge,power,publish})=>{
    const slow=defer(),started=defer();
    let sent=0,writes=0;
    const {page,unmount}=createPage(bridge,power,{searchState:()=>slow.promise,writeHardwareGpuSchedule:async()=>{++writes;return true;},readHardwareGpuSchedule:async origin=>{
        assert.equal(origin.current(),true);++sent;started.resolve();return true;
    }});
    try{
        await started.promise;await Promise.resolve();
        publish(ready(4,13));slow.resolve('full');
        for(let i=0;i<8;i++)await Promise.resolve();
        assert.equal(sent,1);assert.equal(page.gpuScheduleKnown.value,false);assert.equal(page.gpuScheduleReadFailed.value,false);
        assert.equal(page.hardwareGpuSchedule.value,false,'stale positive receipt must not replace displayed value');
        await page.refresh();assert.equal(page.gpuScheduleKnown.value,true);assert.equal(page.hardwareGpuSchedule.value,true);
        publish(ready(4,14));
        await page.startupSwitch.gpu(false,()=>assert.fail('stale state cannot confirm a write'),null);
        assert.equal(writes,0,'previously shown state may not submit from a retired publication');
        await page.refresh();
        await page.startupSwitch.gpu(false,()=>{},null);assert.equal(writes,1);
    }finally{unmount();}
});
await scenario('GPU schedule late write completion cannot confirm the prior gesture',async({bridge,power,publish})=>{
    const entered=defer(),terminal=defer(),readback=defer();let accepted=0,hold=false,submission;
    const {page,unmount}=createPage(bridge,power,{
        readHardwareGpuSchedule:async()=>hold?readback.promise:false,
        writeHardwareGpuSchedule:async (value,permit)=>{submission=permit;entered.resolve();return terminal.promise;},
    });
    try{
        await page.refresh();
        const pending=page.startupSwitch.gpu(true,()=>{++accepted;},null);
        await entered.promise;hold=true;
        publish(ready(4,12));terminal.resolve(true);await pending;
        assert.equal(accepted,0,'old GPU write displayed confirmed success');
        assert.equal(submission?.publicationRevision,11);assert.equal(page.gpuScheduleKnown.value,false);
        readback.resolve(true);await page.refresh();
        assert.equal(page.hardwareGpuSchedule.value,true);assert.equal(accepted,0);
    }finally{unmount();}
});
await scenario('startup page keeps Game Bar presentation and completion in their original publication',async({bridge,power,publish})=>{
    const slow=defer(),started=defer();let reads=0,writes=0,accepted=0,change=async()=>{};
    const {page,unmount}=createPage(bridge,power,{searchState:()=>slow.promise,gameBar:{
        readGameBarControllerEnabled:async origin=>{assert(origin.current());++reads;started.resolve();return false;},
        setGameBarControllerEnabled:async()=>{++writes;await change();},
    }});
    const toggle=()=>page.startupSwitch.gameBar(true,()=>++accepted,null);
    try{
        await started.promise;await toggle();assert.equal(writes,0);
        publish(ready(4,13));slow.resolve('full');for(let i=0;i<8;i++)await Promise.resolve();
        assert.equal(page.gameBarControllerKnown.value,false);
        await page.refresh();assert.equal(page.gameBarControllerKnown.value,true);
        const before=reads;await toggle();assert.equal(writes,1);assert.equal(accepted,1);assert.equal(reads,before);
        change=async()=>{publish(ready(4,14));};await toggle();assert.equal(writes,2);assert.equal(accepted,1);
        await page.refresh();assert.equal(page.gameBarControllerOn.value,false);
        page.onGameBarControllerChanged({detail:{enabled:true}});
        assert.equal(page.gameBarControllerKnown.value,false);assert.equal(page.gameBarControllerOn.value,false);
        await page.refresh();assert.equal(page.gameBarControllerKnown.value,true);
        change=async()=>{throw Error('开机偏好已保存，Windows 当前状态未确认：电源状态已变化');};
        await toggle();assert.equal(writes,3);assert.equal(accepted,1);
        assert.equal(page.errMsg.value,'Game Bar 手柄入口：开机偏好已保存，Windows 当前状态未确认：电源状态已变化');
    }finally{unmount();}
});
await scenario('Game Bar successor Ready refreshes while the old write is pending',async({bridge,power,publish})=>{
    const old=defer(),successor=defer();let accepted=0,writes=0;
    const {page,unmount}=createPage(bridge,power,{mount:true,gameBar:{
        readGameBarControllerEnabled:async origin=>origin.publicationRevision===13,
        setGameBarControllerEnabled:()=>++writes===1?old.promise:successor.promise,
    }});
    try{
        await page.refresh();
        const first=page.startupSwitch.gameBar(true,()=>++accepted,null);
        assert.equal(writes,1);
        publish({...ready(5,12),phase:'suspended',hardwareWritesAllowed:false});
        publish(ready(5,13));
        await page.refresh();
        assert.equal(page.gameBarControllerKnown.value,true,'successor Ready must read before the old promise settles');
        assert.equal(page.gameBarControllerOn.value,true);
        const second=page.startupSwitch.gameBar(false,()=>++accepted,null);
        assert.equal(writes,2);
        old.reject(Error('retired write'));await first;
        assert.equal(page.busy.value,true,'retired write must leave the successor busy');
        assert.equal(page.errMsg.value,'');
        assert.equal(page.gameBarControllerOn.value,true);
        assert.equal(accepted,0);
        successor.resolve();await second;
        assert.equal(page.gameBarControllerOn.value,false);
        assert.equal(accepted,1);
    }finally{unmount();}
});
await scenario('startup tool cannot confirm an old launch on a successor publication',async({bridge,power,publish})=>{
    const done=defer();let launches=0,ack=0,permit;
    const {page,unmount}=createPage(bridge,power,{keyFeedback:{captureKeyFeedbackControlChange:()=>()=>{++ack;}},
        openStartupTaskTool:async submitted=>{permit=submitted;return ++launches===1?done.promise:true;}});
    try{
        const flight=page.openBootTaskTool({});assert.equal(launches,1);
        publish(ready(4,12));done.resolve(true);await flight;
        assert.equal(ack,0,'late launch must not confirm old gesture');
        assert.equal(page.errMsg.value,'');assert.equal(permit.publicationRevision,11);
        await page.openBootTaskTool({});assert.equal(ack,1);assert.equal(permit.publicationRevision,12);
        publish({...ready(5,13),phase:'suspended',hardwareWritesAllowed:false});
        await page.openBootTaskTool({});assert.equal(launches,2);
    }finally{unmount();}
});
await scenario('startup batches refresh without adopting a retired count or error',async({bridge,power,publish})=>{
    const done=defer(),restoreDone=defer();let ack=0,del,rest,reads=0;
    const {page,unmount}=createPage(bridge,power,{keyFeedback:{captureKeyFeedbackControlChange:()=>()=>{++ack;}},
        taskExists:async()=>{++reads;return false;},deleteAllYemanTasks:async permit=>{del=permit;return done.promise;},
        restoreAllYemanTasks:async permit=>{rest=permit;return restoreDone.promise;}});
    try{
        await page.refresh();const priorReads=reads;
        const deleting=page.closeAllYemanTasks({});publish(ready(4,12));done.resolve(3);await deleting;
        assert.equal(page.taskToolsMsg.value,'');assert.equal(ack,0);assert.equal(del.publicationRevision,11);
        await page.refresh();assert(reads>priorReads);
        const restoring=page.restoreAllTasks({});publish(ready(5,13));restoreDone.resolve({imported:1,failed:['old task']});await restoring;
        assert.equal(page.taskToolsMsg.value,'');assert.equal(page.errMsg.value,'');assert.equal(rest.publicationRevision,12);
    }finally{unmount();}
});
await scenario('SearchHost state and maintenance action do not borrow a new Ready publication',async({bridge,power,publish})=>{
    const search=defer(),other=defer(),started=defer();let launch=0,ack=0,reads=0;
    let read=()=>search.promise;
    const {page,unmount}=createPage(bridge,power,{searchState:async origin=>{assert(origin.current());++reads;started.resolve();return read();},
        taskExists:()=>other.promise,keyFeedback:{captureKeyFeedbackControlChange:()=>()=>{++ack;}},
        openSearchFolder:async isCurrent=>{++launch;assert(isCurrent());return true;}});
    try{
        await started.promise;assert.equal(page.searchSt.value,null);await page.onSearch({});assert.equal(launch,0);
        search.resolve('full');await Promise.resolve();publish(ready(4,13));other.resolve(false);
        for(let i=0;i<8;i++)await Promise.resolve();
        assert.equal(page.searchSt.value,null);await page.onSearch({});assert.equal(launch,0);assert.equal(reads,1);
        read=async()=> 'trimmed';await page.refresh();assert.equal(page.searchSt.value,'trimmed');
        publish(ready(4,14));await page.onSearch({});assert.equal(launch,0);
        await page.refresh();await page.onSearch({});assert.equal(launch,1);assert.equal(ack,1);
        read=async()=>{throw Error('filesystem unavailable');};await page.refresh();
        assert.equal(page.searchSt.value,null);await page.onSearch({});assert.equal(launch,1);
        read=async()=> 'hidden';await page.refresh();await page.onSearch({});assert.equal(launch,1);
        assert.match(descriptor.template.content,/searchSt===null\?'状态未确认'/);
    }finally{unmount();}
});
await scenario('the bridge rejects the original confirmation before preflight on a successor publication',async({bridge,current,publish,sent,commands})=>{
    const origin=current();
    publish(ready(4,12));
    const before=commands.length;
    await assert.rejects(bridge.maintainNetworkAccelerationStartup('rollback',1,undefined,origin),/电源状态/);
    assert.equal(commands.length,before,'stale confirmation must not start a preflight read');
    assert.equal(sent.length,0);
});
await scenario('unconfirmed maintenance intent cannot borrow a new Ready episode',async({bridge,power,publish,sent})=>{
    const {page,unmount}=createPage(bridge,power);
    try{
        page.requestNetworkMaintenance('migrate');assert(page.networkMaintenancePending.value);
        publish({...ready(4,12),phase:'suspended',hardwareWritesAllowed:false});
        publish(ready(5,13));
        await page.confirmNetworkMaintenance();
        assert.equal(sent.length,0,'a pre-sleep confirmation sent on a successor Ready');
        assert.equal(page.networkMaintenancePending.value,null);
        page.requestNetworkMaintenance('migrate');await page.confirmNetworkMaintenance();
        assert.equal(sent.length,1);assert.equal(sent[0].args.powerPublicationRevision,13);
    }finally{unmount();}
});
await scenario('publication-only change retires the displayed maintenance confirmation',async({bridge,power,publish,sent})=>{
    const {page,unmount}=createPage(bridge,power,{mount:true});
    try{
        page.requestNetworkMaintenance('rollback');assert(page.networkMaintenancePending.value);
        publish(ready(4,12));
        assert.equal(page.networkMaintenancePending.value,null,'displayed old confirmation was not cleared');
        await page.confirmNetworkMaintenance();assert.equal(sent.length,0);
    }finally{unmount();}
});
await scenario('collapse retires pending intent and preflight, not a submitted receipt',async({bridge,power,setRead,setSend,sent})=>{
    const {page,unmount}=createPage(bridge,power);
    const binding=descriptor.template.content.match(/<details class="network-task-maintenance"[^>]*@toggle="(\w+)"/);
    const toggle=open=>{if(binding)page[binding[1]]({currentTarget:{open}});};
    try{
        toggle(true);page.requestNetworkMaintenance('migrate');assert(page.networkMaintenancePending.value);
        toggle(false);toggle(true);
        assert.equal(page.networkMaintenancePending.value,null,'collapsed panel retains its old confirmation');assert.equal(sent.length,0);
        const read=defer(),reading=defer();setRead(opts=>{reading.resolve(opts.signal);return read.promise;});
        page.requestNetworkMaintenance('rollback');const pending=page.confirmNetworkMaintenance();const signal=await reading.promise;
        toggle(false);assert(signal.aborted);read.resolve(ready());await pending;assert.equal(sent.length,0);
        setRead(()=>ready());const terminal=defer(),submitted=defer();setSend(receipt=>{submitted.resolve(receipt);return terminal.promise;});
        toggle(true);page.requestNetworkMaintenance('migrate');const flight=page.confirmNetworkMaintenance();const receipt=await submitted.promise;
        toggle(false);terminal.resolve(receipt);await flight;
        assert.equal(sent.length,1);assert.match(page.networkMaintenanceOutcome.value.text,/任务定义已迁移/);
    }finally{unmount();}
});
await scenario('boot toggle cannot submit from a default, failed read, or unconfirmed write',async({bridge,power})=>{
    const first=defer();let read=()=>first.promise,write=async()=>{},writes=0,accepted=0;
    const {page,unmount}=createPage({...bridge,readNetworkAccelerationStartup:()=>read(),
        setNetworkAccelerationStartup:async value=>{++writes;await write(value);}},power);
    const change=value=>page.startupSwitch.network(value,()=>{++accepted;},null);
    try{
        await change(true);assert.equal(writes,0,'initial false is not an observed task state');
        first.resolve(true);await page.refresh();assert.equal(page.steamCommunityBoot.value,true);
        read=async()=>{throw Error('boot task query failed');};await page.refresh();
        await change(false);assert.equal(writes,0,'failed poll cannot authorize inverting the last displayed value');
        read=async()=>true;await page.refresh();
        const after=defer();read=()=>after.promise;write=async()=>{throw Error('lost task acknowledgement');};
        await change(false);assert.equal(writes,1);assert.equal(accepted,0);
        await change(false);assert.equal(writes,1,'do not submit from an unconfirmed result');
        after.resolve(false);await page.refresh();assert.equal(page.steamCommunityBoot.value,false);
        write=async()=>{};await change(true);assert.equal(writes,2);assert.equal(accepted,1);
        assert.match(descriptor.template.content,/:disabled="busy \|\| !networkBootKnown" :commit="startupSwitch.network"/);
    }finally{unmount();}
});
await scenario('startup task switches cannot submit using a stale displayed publication',async({bridge,power,publish})=>{
    let network=0,rtss=0,desktop=0,logon=0,boot=0;
    const refreshHeld=defer();let hold=false;
    const {page,unmount}=createPage({...bridge,setNetworkAccelerationStartup:async()=>{++network;}},power,{
        toggleBootRtss:async()=>{++rtss;return true;}, toggleTask:async()=>{++logon;return true;},
        taskExists:async()=>hold?refreshHeld.promise:false,setBootMirrorPreference:async()=>{++boot;return true;},
        desktop:{setDesktopModeStartup:async()=>{++desktop;}},
    });
    try{
        await page.refresh();hold=true;publish(ready(4,12));
        const hit=()=>assert.fail('stale switch emitted an acceptance');
        for(const action of ['network','rtss','desktop','energy','memory','boot'])await page.startupSwitch[action](true,hit,null);
        assert.deepEqual([network,rtss,desktop,logon,boot],[0,0,0,0,0]);
    }finally{refreshHeld.resolve(false);unmount();}
});
await scenario('pending switch completion cannot publish success on a successor generation',async({bridge,power,publish})=>{
    const finished=defer(),entered=defer(),fresh=defer();let readback=async()=>false, accepted=0;
    const {page,unmount}=createPage(bridge,power,{desktop:{setDesktopModeStartup:async(value,permit)=>{
        assert.equal(value,true);assert.equal(permit.publicationRevision,11);entered.resolve();await finished.promise;
    }},taskExists:()=>readback()});
    try{
        await page.refresh();
        const request=page.startupSwitch.desktop(true,()=>{++accepted;},null);
        await entered.promise;readback=()=>fresh.promise;
        publish(ready(5,13));finished.resolve();await request;
        assert.equal(accepted,0);assert.equal(page.desktopBootKnown.value,false);
        fresh.resolve(true);await page.refresh();
        assert.equal(page.desktopBootOn.value,true);assert.equal(page.desktopBootKnown.value,true);assert.equal(accepted,0);
    }finally{unmount();}
});
await scenario('the startup page will not publish a late accelerator read even if IPC completed before aggregate refresh',async({bridge,power,publish})=>{
    const old=defer(),called=defer();
    let read=async()=>{called.resolve();return old.promise;};
    const {page,unmount}=createPage({...bridge,readNetworkAccelerationStartup:()=>read()},power);
    try{
        await called.promise;
        publish(ready(4,12));old.resolve(true);
        for(let i=0;i<10;++i)await Promise.resolve();
        assert.equal(page.steamCommunityBoot.value,false);
        assert.equal(page.networkBootKnown.value,false);
        read=async()=>true;await page.refresh();
        assert.equal(page.steamCommunityBoot.value,true);
        assert.equal(page.networkBootKnown.value,true);
    }finally{unmount();}
});
console.log(JSON.stringify({ok:true,scenarios:cases,nativeSchedulerWrites:0,viewTemplateCompiled:true},null,2));
