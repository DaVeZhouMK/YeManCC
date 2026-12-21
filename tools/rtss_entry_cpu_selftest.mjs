import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const require=createRequire(resolve('package.json'));
const vue=require('vue'),{createRenderer,ref,KeepAlive,h,nextTick}=vue;
const {parse,compileScript}=require('vue/compiler-sfc');
const ts=require('typescript');
const filename=process.argv[2]||'src/views/RtssView.vue';
const before=process.argv[3]==='before';
const {descriptor,errors}=parse(readFileSync(filename,'utf8'),{filename});
assert.deepEqual(errors,[]);
compileScript(descriptor,{id:'rtss-entry'});
const src=descriptor.scriptSetup.content.replaceAll('\r\n','\n');
function part(a,b){
 const from=src.indexOf(a),to=b?src.indexOf(b,from):src.length;
 assert(from>=0&&to>from,a);return src.slice(from,to);
}
// Use actual refresh, power key and Vue hook registrations, not a lifecycle simulation.
const js=ts.transpileModule(part('const rtssOn = ref','function rtssPageCurrent(')+
 part('async function refresh()', 'async function toggleRtssOn(')+
 part('const globalRefreshKey = inject')+'\n;({rtssOn,monOn,tasks,zoomPct,busy,overlay})',
 {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const detach=n=>{if(n.parent){n.parent.children.splice(n.parent.children.indexOf(n),1);n.parent=null;}};
const node=()=>({children:[]});
const {createApp}=createRenderer({createElement:node,createText:node,createComment:node,insert(n,p){detach(n);n.parent=p;p.children.push(n);},remove:detach,parentNode:n=>n.parent,nextSibling:()=>null,setText(){},setElementText(){},patchProp(){}});
const flush=async()=>{await nextTick();await new Promise(r=>setImmediate(r))};
async function test(keep,visible,known,stall){
 const show=ref(true),global=ref(0),reads=[0,0,0,0],power={known,publicationRevision:1};
 let state,visibility,notify,resume;
 const delayed=new Promise(r=>resume=r);
 const C={setup(){
  state=vm.runInNewContext(js,{...vue,window:{addEventListener(){},removeEventListener(){}},createPopupKeyFeedback(){},
   getUiVisibilityState:()=>({visible}),onUiVisibilityChange(fn){visibility=fn;fn({visible},'initial');return ()=>{visibility=null}},
   getSharedPowerLifecycle:()=>power,sharedPowerOperationKey:()=>1,onSharedPowerLifecycle(fn){notify=fn;return ()=>{notify=null}},
   onRtssBack(){},cancelZoomRequest(){},cancelGameWatch(){},BOOT_MIRROR_CHANGED_EVENT:'mirror',
   rtssRunning:async()=>{++reads[0];return true},readRtssMonitorState:async()=>{++reads[1];return {layout:'YeManOBS-L-1.ovl',visible:true}},
   readBootRtssState:async()=>{++reads[2];if(stall)await delayed;return true},readRtssZoom:async()=>{++reads[3];return 3}});
  return ()=>h('div');
 }};
 const Other={render:()=>h('div')};
 const app=createApp({render:()=>keep?h(KeepAlive,{max:2},{default:()=>h(show.value?C:Other)}):h(C)});
 app.provide('globalRefreshKey',global);app.mount(node());await flush();
 const check=n=>assert.deepEqual(reads,[n,n,n,n]);
 let n=known&&visible?(keep&&before?2:1):0;check(n);
 console.log({keep,visible,known,stall,first:[...reads]});
 if(stall){app.unmount();resume();await flush();assert.equal(state.tasks.bootRtss,false);assert.equal(state.rtssOn.value,false);return}
 if(!visible){visible=true;visibility({visible},'shown');await flush();check(++n)}
 if(!known){power.known=true;notify();await flush();check(++n)}
 assert.deepEqual([state.rtssOn.value,state.monOn.value,state.overlay.value,state.tasks.bootRtss,state.zoomPct.value],[true,true,'L',true,60]);
 if(keep)for(let i=0;i<5;i++){
  show.value=false;await flush();global.value++;await flush();check(n);
  show.value=true;await flush();check(++n);
 }
 global.value++;await flush();check(++n);
 visible=false;visibility({visible},'hidden');global.value++;await flush();check(n);
 state.busy.value=true;visible=true;visibility({visible},'shown');await flush();check(n);
 state.busy.value=false;await flush();check(++n);
 power.publicationRevision++;notify();await flush();check(++n);
 app.unmount();await flush();assert.equal(notify,null);assert.equal(visibility,null);
}
for(const args of [[true,true,true,false],[false,true,true,false],[true,false,true,false],[true,true,false,false],[true,true,true,true]])await test(...args);
