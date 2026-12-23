import {build} from 'esbuild'
import assert from 'node:assert/strict'
const {outputFiles}=await build({entryPoints:['src/bridge/menuDisplay.ts'],bundle:true,write:false,format:'cjs',plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^(vue|\.\/)/},a=>a.kind==='entry-point'?undefined:{path:a.path,external:true})
}}]})
let game=null,notify,config,mode='base',angle=1
const timers=new Set()
let failProfile=false,power=0,screenReads=0,policyReady=true,failWrite=false
let ready,failRead=false,afterWrite,accepted=0,brokenScreen,writeReply
let revision=1,republish='',settingsGeneration=1
const displayWrites=[]
const storage={getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]}
const ports={ref:value=>({value}),captureSharedPowerPublicationPermit:()=>{const stamp=power,rev=revision;return {operationKey:String(stamp),wire:{powerPublicationRevision:rev},current:()=>stamp===power&&revision===rev}},
 getSettingsGeneration:()=>settingsGeneration,subscribePolicyGameReadiness:fn=>{ready=fn;return ()=>{}},
 subscribePolicyGameStatus:fn=>{notify=fn;return ()=>{notify=undefined}},
 onGameCustomConfigChanged:fn=>{config=fn;return ()=>{config=undefined}},
 getPolicyGame:()=>game,isPolicyGameCurrent:()=>policyReady,gamePolicyKey:g=>g.name,
 loadGameCustomConfig:async()=>{if(republish==='profile'){republish='';revision++}if(failProfile)throw Error('profile pending');return {entries:{demo:{enabled:true}}}},
 invoke:async(_,a)=>{
 if(!a.target)screenReads++
 if(!a.target&&republish==='panel'){republish='';revision++}
 if(a.target)displayWrites.push([a.target,a.powerPublicationRevision])
 if(!a.target&&failRead==='throw')throw Error('display pending')
 if(!a.target&&failRead)return null
 if(a.target&&failWrite)return null
 if(a.target&&writeReply)return writeReply
 if(!a.target)return {current:mode,angle,key:'panel',options:[{size:'original',hz:60,id:'base'},{size:'small',hz:60,id:'small'},{size:'manual',hz:60,id:'manual'}],...brokenScreen}
 assert.equal(mode,a.expected)
 mode=a.target;afterWrite?.();return {ok:true}
 }}
const out={}
new Function('module','require','localStorage','setTimeout','clearTimeout',outputFiles[0].text)(out,()=>ports,storage,(cb,ms)=>{
 assert.equal(ms,1000)
 const fire=()=>{timers.delete(fire);cb()}
 timers.add(fire);return fire
},cb=>timers.delete(cb))
const api=out.exports
const wait=()=>new Promise(resolve=>setImmediate(resolve))
const enter=async()=>{game={pid:1,processCreated:'123',name:'demo'};notify();await wait()}
const exit=async()=>{game=null;notify();await wait()}
const stop=api.startDisplay()
const hide=api.showDisplay()
await wait()
// The panel identity may stay the same while Windows or another app changes
// its mode after the menu was rendered. Don't accept a stale choice, even
// when it happens to match the new live mode.
let globalAccepted=0
const globalKey='ymcc.menu.display.v1::'+JSON.stringify(['panel',angle])
for(const target of ['small','manual']){
 mode='manual'
 await api.chooseDisplay({size:target,hz:0},()=>globalAccepted++)
 assert.equal(mode,'manual','stale global edit changed an external mode')
 assert.equal(storage[globalKey],undefined,'stale global edit became a saved choice')
 assert.equal(globalAccepted,0)
 assert.equal(api.menuScreen.value.current,'manual')
 assert.equal(api.menuChoice.value.size,'')
 assert.match(api.menuError.value,/显示已变化/)
 mode='base'
 notify();await wait()
}
for(const ok of ['false',1,{}]){
 writeReply={ok}
 await api.chooseDisplay({size:'small',hz:0},()=>globalAccepted++)
 assert.equal(globalAccepted,0,'a malformed ACK is not proof of a display switch')
 assert.equal(storage[globalKey],undefined)
 assert.equal(mode,'base')
 assert.equal(timers.size,0)
 writeReply=undefined
 notify();await wait()
}
await api.chooseDisplay({size:'small',hz:0},()=>globalAccepted++)
assert.equal(mode,'small')
await api.chooseDisplay({size:'original',hz:0},()=>globalAccepted++)
assert.equal(mode,'base')
assert.equal(globalAccepted,2,'a confirmed change advances the displayed mode')
await api.chooseDisplay({size:'',hz:0},()=>globalAccepted++)
assert.equal(storage[globalKey],undefined)
assert.equal(globalAccepted,3)
console.log('PASS stale global edit, coincident external value and consecutive fresh choices')
await enter()
await api.chooseDisplay({size:'small',hz:0},()=>{})
assert.equal(mode,'small')
await exit()
assert.equal(mode,'base')
await enter()
assert.equal(mode,'small')
mode='manual'
await exit()
assert.equal(mode,'manual')
angle=3
await enter()
assert.equal(mode,'manual')
await exit()
angle=1
await enter()
assert.equal(mode,'small')
await exit()
assert.equal(mode,'manual')
await enter()
assert.equal(mode,'small')
failRead=true
await exit()
assert.equal(mode,'small')
failRead=false
ready(true);await wait()
assert.equal(mode,'manual')
await enter()
afterWrite=()=>{afterWrite=null;game=null;notify()}
await api.chooseDisplay({size:'original',hz:0},()=>accepted++)
await wait()
assert.equal(accepted,0)
assert.equal(mode,'manual')
await enter()
assert.equal(mode,'small')
await exit()
const key=Object.keys(storage).find(k=>k.startsWith('ymcc.menu.display.v1:demo:'))
storage[key]='{broken'
await enter()
assert.equal(mode,'manual')
assert.ok(api.menuScreen.value)
await api.chooseDisplay({size:'small',hz:0},()=>accepted++)
assert.equal(accepted,1)
assert.equal(mode,'small')
await exit()
assert.equal(mode,'manual')
await enter()
failProfile=true
await api.chooseDisplay({size:'original',hz:0},()=>accepted++)
assert.equal(accepted,1)
assert.equal(timers.size,0,'never retry edits')
await exit()
hide()
for(const result of ['ready','unavailable','exit','replaced']){
 failProfile=true
 await enter()
 assert.equal(mode,'manual')
 assert.equal(timers.size,1,result)
 const [fire]=timers
 failProfile=result==='unavailable'
 if(result==='exit')await exit()
 if(result==='replaced')game={...game,processCreated:'456'}
 fire();await wait()
 assert.equal(mode,result==='ready'?'small':'manual',result)
 assert.equal(timers.size,0)
 failProfile=false
 await exit()
 assert.equal(mode,'manual')
}
for(const broken of [{key:''},{angle:4},{current:'missing'},{options:[null]},
 {options:[{id:'small',size:'small',hz:'60'}]}]){
 mode='manual'
 await enter()
 assert.equal(mode,'small')
 const before=displayWrites.length
 brokenScreen=broken
 await exit()
 assert.equal(timers.size,1,'incomplete panel observation must not retire the game lease: '+JSON.stringify(broken))
 assert.equal(displayWrites.length,before)
 brokenScreen=undefined
 const [recover]=timers
 recover();await wait()
 assert.equal(mode,'manual')
 assert.equal(timers.size,0)
 assert.equal(displayWrites.length,before+1)
}
for(const replacement of [{key:'external'},{angle:2},{current:'base'}]){
 mode='manual'
 await enter()
 const before=displayWrites.length
 brokenScreen={key:''}
 await exit()
 brokenScreen=replacement
 const [recover]=timers
 recover();await wait()
 assert.equal(displayWrites.length,before,'a valid external change must cancel restoration')
 assert.equal(timers.size,0)
 brokenScreen=undefined
}
mode='manual'
console.log('PASS incomplete panel reads preserve the exit baseline until fresh observation')
const closeTopology=api.showDisplay()
await wait()
for(const after of ['same','other','rotated','manual','pending','revoked']){
 mode='manual'
 await enter()
 assert.equal(mode,'small')
 const before=displayWrites.length
 failRead='throw'
 game=null;notify()
 if(after==='pending')api.refreshOpenDisplay()
 await wait()
 failRead=false
 if(after==='other')brokenScreen={key:'external'}
 if(after==='rotated')brokenScreen={angle:2}
 if(after==='manual')mode='base'
 if(after!=='pending')api.refreshOpenDisplay()
 await wait()
 assert.equal(displayWrites.length,before,'topology itself must never apply a display choice')
 assert.equal(timers.size,1,'open topology refresh cancelled the exit read: '+after)
 const [recover]=timers
 if(after==='revoked')power++
 recover();await wait()
 const restored=['same','pending'].includes(after)
 assert.equal(displayWrites.length,before+Number(restored),after)
 assert.equal(mode,restored?'manual':after==='manual'?'base':'small',after)
 assert.equal(timers.size,0)
 brokenScreen=undefined
 await exit()
}
for(const stale of ['power','settings','no-lease']){
 mode='manual'
 if(stale!=='no-lease')await enter()
 const before=displayWrites.length
 failRead=true
 await exit()
 const [obsolete]=timers
 assert.ok(obsolete)
 failRead=false
 if(stale==='power')power++
 if(stale==='settings')settingsGeneration++
 const reads=screenReads
 api.refreshOpenDisplay()
 await wait()
 assert.equal(screenReads,reads+1,stale+' must allow a fresh topology read')
 assert.equal(timers.size,0)
 obsolete();await wait()
 assert.equal(screenReads,reads+1)
 assert.equal(displayWrites.length,before)
}
closeTopology()
console.log('PASS pending game exit survives a topology refresh without reclaiming a changed display')

for(const phase of ['exit','enter'])for(const stage of ['panel','timer','profile','power','settings','superseded','persist','external']){
 if(phase==='exit'&&stage==='profile'||phase==='enter'&&stage==='external')continue
 const label=phase+'/'+stage
 mode='manual'
 if(phase==='exit')await enter()
 const start=displayWrites.length
 republish=stage==='profile'?'profile':'panel'
 if(stage==='timer'){republish='';failRead='throw'}
 if(phase==='exit')await exit()
 else await enter()
 assert.equal(displayWrites.length,start,label)
 assert.equal(timers.size,1,label)
 const [fire]=timers
 failRead=false
 revision++
 if(stage==='power')power++
 if(stage==='settings')settingsGeneration++
 if(stage==='superseded'){if(phase==='enter')await exit();else await enter()}
 if(stage==='external')mode='base'
 if(stage==='persist')republish='panel'
 const before=displayWrites.length
 fire();await wait()
 assert.equal(timers.size,0,label)
 const success=['profile','panel','timer'].includes(stage)
 assert.deepEqual(displayWrites.slice(before),success?[[phase==='enter'?'small':'manual',revision]]:[],label)
 republish=''
 await exit()
 assert.equal(mode,stage==='external'?'base':'manual',label)
}
console.log('PASS hidden display recovery across metadata updates')
for(const phase of ['enter','exit'])for(const fault of ['null','throw'])for(const result of ['recover','persistent','power','manual','new-event']){
 mode='manual'
 if(phase==='exit')await enter()
 const original=mode
 failRead=fault
 if(phase==='exit')await exit()
 else await enter()
 const label=[phase,fault,result].join('/')
 assert.equal(mode,original,label)
 assert.equal(timers.size,1,label)
 const [fire]=timers
 failRead=result==='persistent'
 if(result==='power')power++
 if(result==='manual'&&phase==='exit')mode='base'
 if(result==='new-event')notify()
 await wait()
 const count=screenReads
 fire();await wait()
 assert.equal(timers.size,0,label)
 assert.equal(screenReads-count,['power','new-event'].includes(result)?0:1,label)
 const expected=phase==='enter'?'small':'manual'
 assert.equal(mode,result==='power'||result==='persistent'?original:result==='manual'&&phase==='exit'?'base':expected,label)
 failRead=false
 await exit()
}
mode='manual'
failProfile=true
await enter()
failProfile=false;failRead=true
const [retryBoth]=timers
retryBoth();await wait()
assert.equal(timers.size,0,'profile and display share a single retry')
failRead=false
await exit()
failWrite=true
await enter()
assert.equal(timers.size,0,'never repeat a failed display write')
failWrite=false
await exit()
policyReady=false
await enter()
assert.equal(mode,'manual')
policyReady=true;ready(true);await wait()
assert.equal(mode,'small','hidden game choice after delayed readiness')
await exit()
assert.equal(mode,'manual')
const idleReads=screenReads
game={name:'other',pid:9,processCreated:'123'}
ready(true);await wait()
assert.equal(screenReads,idleReads,'hidden game without a saved mode does not probe the panel')
await enter()
const hideAgain=api.showDisplay()
await wait()
for(const stage of ['profile','panel']){
 const count=displayWrites.length
 republish=stage
 await api.chooseDisplay({size:'original',hz:0},()=>accepted++)
 assert.equal(accepted,1)
 assert.equal(displayWrites.length,count)
 assert.equal(timers.size,0,'retired selection must not replay: '+stage)
 assert.equal(mode,'small')
 assert.equal(storage[key],JSON.stringify({size:'small',hz:0}))
 notify();await wait()
}
failRead='throw'
await api.chooseDisplay({size:'original',hz:0},()=>accepted++)
assert.equal(accepted,1)
assert.equal(timers.size,0,'failed panel read on edit never queues a replay')
hideAgain()
await exit()
assert.equal(mode,'small')
const [afterStop]=timers
assert.ok(afterStop)
stop()
assert.equal(timers.size,0)
failRead=false
afterStop();await wait()
assert.equal(mode,'small','retired owner cannot write')
console.log('PASS 20 panel read combinations, shared retry, readiness, stale edit and stop')
console.log('Game display enter, restore, manual override, rotation, failed read, late write and corrupt choice PASS')
