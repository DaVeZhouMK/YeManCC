import {build} from 'esbuild'
import assert from 'node:assert/strict'
const {outputFiles}=await build({entryPoints:['src/bridge/menuDisplay.ts'],bundle:true,write:false,format:'cjs',plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^(vue|\.\/)/},a=>a.kind==='entry-point'?undefined:{path:a.path,external:true})
}}]})
let game=null,notify,config,mode='base',angle=1
const storage={getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v,removeItem:k=>delete storage[k]}
const ports={ref:value=>({value}),captureSharedPowerPublicationPermit:()=>({wire:{},current:()=>true}),
 subscribePolicyGameStatus:fn=>notify=fn,onGameCustomConfigChanged:fn=>config=fn,
 getPolicyGame:()=>game,isPolicyGameCurrent:()=>true,gamePolicyKey:g=>g.name,
 loadGameCustomConfig:async()=>({entries:{demo:{enabled:true}}}),
 invoke:async(_,a)=>{
 if(!a.target)return {current:mode,angle,key:'panel',options:[{size:'original',hz:60,id:'base'},{size:'small',hz:60,id:'small'},{size:'manual',hz:60,id:'manual'}]}
 assert.equal(mode,a.expected)
 mode=a.target;return {ok:true}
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
console.log('Game display enter, restore, user override and rotation PASS')
