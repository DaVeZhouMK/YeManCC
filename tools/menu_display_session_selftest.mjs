import {build} from 'esbuild'
import assert from 'node:assert/strict'
const {outputFiles}=await build({entryPoints:['src/bridge/menuDisplay.ts'],bundle:true,write:false,format:'cjs',plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^(vue|\.\/)/},a=>a.kind==='entry-point'?undefined:{path:a.path,external:true})
}}]})
let game=null,notify,config,mode='base',angle=1
let ready,failRead=false,afterWrite,accepted=0
const storage={getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]}
const ports={ref:value=>({value}),captureSharedPowerPublicationPermit:()=>({wire:{},current:()=>true}),
 getSettingsGeneration:()=>1,subscribePolicyGameReadiness:fn=>{ready=fn;return ()=>{}},
 subscribePolicyGameStatus:fn=>notify=fn,onGameCustomConfigChanged:fn=>config=fn,
 getPolicyGame:()=>game,isPolicyGameCurrent:()=>true,gamePolicyKey:g=>g.name,
 loadGameCustomConfig:async()=>({entries:{demo:{enabled:true}}}),
 invoke:async(_,a)=>{
 if(!a.target&&failRead)return null
 if(!a.target)return {current:mode,angle,key:'panel',options:[{size:'original',hz:60,id:'base'},{size:'small',hz:60,id:'small'},{size:'manual',hz:60,id:'manual'}]}
 assert.equal(mode,a.expected)
 mode=a.target;afterWrite?.();return {ok:true}
 }}
const out={}
new Function('module','require','localStorage',outputFiles[0].text)(out,()=>ports,storage)
const api=out.exports
const wait=()=>new Promise(resolve=>setImmediate(resolve))
const enter=async()=>{game={pid:1,processCreated:'123',name:'demo'};notify();await wait()}
const exit=async()=>{game=null;notify();await wait()}
api.startDisplay()
api.showDisplay()
await wait()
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
console.log('Game display enter, restore, manual override, rotation, failed read, late write and corrupt choice PASS')
