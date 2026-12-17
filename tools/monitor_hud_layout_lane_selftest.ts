import assert from 'node:assert/strict';import {createHudLayoutLane} from '../src/bridge/monitorHudLayoutLane.ts';
let cases=0;const shape={width:286,height:338,position:1};
{const calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>1,send:async s=>{calls.push(s);return true},failure:e=>{throw e}});await lane.flush();assert.equal(calls.length,0);for(let i=0;i<100;i++)lane.request({...shape,width:286+i});await lane.flush();assert.equal(calls.length,1);assert.equal(calls[0].width,385);lane.request({...shape,width:385});await lane.flush();assert.equal(calls.length,1);lane.invalidate();lane.request({...shape,width:385});await lane.flush();assert.equal(calls.length,2);cases++;}
{let seq=1,release:(v:boolean)=>void=()=>{};const calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>seq,send:async s=>{calls.push(s);return calls.length===1?new Promise<boolean>(r=>release=r):true},failure:e=>{throw e}});lane.request(shape);await Promise.resolve();seq=2;lane.request({...shape,width:572});seq=3;lane.request({...shape,width:401});release(true);await lane.flush();assert.deepEqual(calls.map(c=>[c.seq,c.width]),[[1,286],[3,401]]);cases++;}
{let seq=1,release:(v:boolean)=>void=()=>{};const calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>seq,send:async s=>{calls.push(s);return calls.length===1?new Promise<boolean>(r=>release=r):true},failure:e=>{throw e}});lane.request(shape);await Promise.resolve();seq=2;release(true);await lane.flush();assert.deepEqual(calls.map(c=>c.seq),[1,2]);cases++;}
{const errors:any[]=[],calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>1,send:async s=>{calls.push(s);throw Error('uncertain')},failure:e=>errors.push(e)});lane.request(shape);await lane.flush();lane.request(shape);await lane.flush();assert.equal(errors.length,1);assert.equal(calls.length,1);cases++;}
{let release:(v:boolean)=>void=()=>{};const calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>1,send:async s=>{calls.push(s);return new Promise<boolean>(r=>release=r)},failure:e=>{throw e}});lane.request(shape);await Promise.resolve();lane.request({...shape,width:400});lane.dispose();release(true);await lane.flush();lane.request(shape);await lane.flush();assert.equal(calls.length,1);cases++;}
// A display/viewport update can invalidate an in-flight layout at the SAME frame sequence.
{let release:(v:boolean)=>void=()=>{};const calls:any[]=[];const lane=createHudLayoutLane({sequence:()=>7,send:async s=>{calls.push(s);return calls.length===1?new Promise<boolean>(r=>release=r):true},failure:e=>{throw e}});lane.request(shape);await Promise.resolve();lane.invalidate();lane.request(shape);release(true);await lane.flush();assert.equal(calls.length,2);assert(calls.every(c=>c.seq===7));lane.request(shape);await lane.flush();assert.equal(calls.length,2);cases++;}
// A terminal response to a retired in-flight write must not call the owner's
// failure path (the output page would hide the surface and post close).
const lateFailures:string[]=[];
for(const outcome of ['false','reject'] as const){
  let sent=0,settle:()=>void=()=>{throw Error('layout never started');};
  const lane=createHudLayoutLane({sequence:()=>1,send:()=>{
    ++sent;
    return new Promise<boolean>((resolve,reject)=>{settle=()=>outcome==='false'?resolve(false):reject(Error('late timeout'));});
  },failure:()=>lateFailures.push(outcome)});
  lane.request(shape);await Promise.resolve();assert.equal(sent,1);
  lane.request({...shape,width:502});lane.dispose();settle();await lane.flush();
  assert.equal(sent,1);++cases;
}
assert.deepEqual(lateFailures,[],'retired layout receipt must not enter the live failure/close path');
// Keep explicit negative ACK fail-closed while the lane is still live.
{
  let sent=0,failed=0;
  const lane=createHudLayoutLane({sequence:()=>4,send:async()=>{++sent;return false;},failure:()=>{++failed;}});
  lane.request(shape);await lane.flush();lane.request({...shape,width:502});await lane.flush();
  assert.equal(sent,1);assert.equal(failed,1);++cases;
}


// Exercise the actual dedicated output entry, retaining its original protocol,
// layout lane and transport lease. Only IPC, DOM, Vue scheduling and renderer
// measurement are stubbed. This is not a browser or HWND geometry claim.
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const entryCases=await withHwinfoFixtureOutput(null,'hud-layout-lifecycle',async(out:string)=>{
  const root=process.cwd();
  const load=createRequire(path.join(root,'package.json'));
  const workspace='G:/YeManCC-Work';
  function local(file:string){
    const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);
    assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`),'Workspace bundle dependency required');
    return physical;
  }
  const main=local(load.resolve('esbuild'));
  const exe=local(createRequire(main).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`));
  const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:exe};
  const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
  Object.assign(process.env,scoped);
  let stop:(()=>Promise<void>)|undefined;
  try{
    const esbuild=load(main);stop=esbuild.stop;
    const built=await esbuild.build({entryPoints:[path.join(root,'src/monitorHudOutputEntry.ts')],bundle:true,format:'iife',platform:'browser',write:false,
      plugins:[{name:'layout-entry-test-ports',setup(b:any){
        const ports:Record<string,string>={
          './bridge/ipc':'export const isNativeRuntime=true;export const invoke=globalThis.__invoke,on=globalThis.__on;',
          './bridge/monitorHudRenderer':'export const mountMonitorHud=globalThis.__mount;',
          vue:'export const nextTick=callback=>Promise.resolve().then(callback);',
          './styles/monitorHudOutput.css':'',
        };
        b.onResolve({filter:/^(?:vue|\.\/bridge\/(?:ipc|monitorHudRenderer)|\.\/styles\/monitorHudOutput\.css)$/},(a:any)=>({path:a.path,namespace:'fixture'}));
        b.onLoad({filter:/.*/,namespace:'fixture'},(a:any)=>({contents:ports[a.path],loader:'js'}));
      }}]});
    const code=built.outputFiles[0].text,nonce='layout-fixture-nonce-001',hudId=23;
    const drain=async()=>{for(let i=0;i<12;++i)await Promise.resolve();};
    const start=1700000000000;
    function output(phase:'ready'|'layout'|'expiry',outcome:'reject'|'false'){
      const calls:string[]=[],events=new Map<string,(value:unknown)=>void>(),timers=new Map<number,{fn:()=>void,at:number}>();
      const win=new EventTarget();
      const style={visibility:'',setProperty(){}};
      const element=Object.assign(new EventTarget(),{style,classList:{remove(){}}});
      const doc=Object.assign(new EventTarget(),{getElementById:()=>element,documentElement:{style,dataset:{}},
        head:{append(){}},createElement:()=>({remove(){}})});
      let now=start,nextTimer=0,mounts=0,measures=0,disposed=0,updates=0,settle:()=>void=()=>{throw Error('receipt never started');};
      const wait=()=>new Promise((resolve,reject)=>{settle=()=>outcome==='reject'?reject(Error('late bridge failure')):resolve(false);});
      const context={window:win,document:doc,location:{search:`?hudId=${hudId}&nonce=${nonce}`},URLSearchParams,
        Date:class extends Date{static now(){return now;}},
        setTimeout:(fn:()=>void,ms:number)=>{timers.set(++nextTimer,{fn,at:now+ms});return nextTimer;},clearTimeout:(id:number)=>timers.delete(id),
        __on:(event:string,fn:(value:unknown)=>void)=>{events.set(event,fn);return ()=>events.delete(event);},
        __invoke:(command:string)=>{
          calls.push(command);
          if(command==='desktopHud.ready')return phase==='ready'?wait():Promise.resolve({id:hudId,width:1920,height:1080});
          if(command==='desktopHud.layout')return phase==='layout'?wait():Promise.resolve(true);
          // Hold the native close receipt indefinitely: queued events can still
          // reach this JS owner until the native window actually retires.
          if(command==='desktopHud.close')return new Promise(()=>{});
          throw Error('Unexpected IPC: '+command);
        },
        __mount:(_el:unknown,opts:{onSize:(w:number,h:number)=>void})=>{
          ++mounts;const measure=()=>{++measures;opts.onSize(286,338);};
          void Promise.resolve().then(measure);
          return {measure,dispose:()=>{++disposed;},setViewport(){},update(){++updates;}};
        },
      };
      runInNewContext(code,context,{filename:'production-hud-output-fixture.js'});
      function advance(delta:number){
        const end=start+delta;assert(end>=now);
        for(;;){
          const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
          if(!due)break;
          const [id,timer]=due;now=timer.at;timers.delete(id);timer.fn();
        }
        now=end;
      }
      function frame(receive:(value:unknown)=>void,seq:number){
        receive({type:'desktop-hud',protocol:1,hudId,nonce,seq,expiresAt:now+6000,show:true,
          preferences:{enabled:true,output:'ymcc'},data:{source:'ymcc-uniform',stale:false,values:{},coreUsage:[],coreClocks:[],frameTimes:[]}});
      }
      return {calls,events,timers,style,frame,advance,settle:()=>settle(),counts:()=>({mounts,updates,disposed,measures}),
        closes:()=>calls.filter(v=>v==='desktopHud.close').length,hide:()=>win.dispatchEvent(new Event('pagehide'))};
    }
    async function trial(phase:'ready'|'layout',retire:boolean,outcome:'reject'|'false'){
      const h=output(phase,outcome);await drain();
      const receive=h.events.get('desktopHud.frame');assert(receive);
      if(phase==='layout'){
        h.frame(receive,1);await drain();
        assert.equal(h.counts().measures,1,'Reuse the mount measurement');
        assert.equal(h.counts().mounts,1);assert.equal(h.calls.filter(v=>v==='desktopHud.layout').length,1);
      }
      if(retire)h.hide();
      h.settle();await drain();
      const closes=h.closes();
      if(phase==='layout')assert.equal(h.style.visibility,retire?'visible':'hidden','Retired layout cannot mutate output visibility');
      // Exercise a callback already captured by the host even if close removed
      // its listener, plus time passing while the close IPC is still pending.
      if(!retire&&closes===1){
        const before=h.counts();h.frame(receive,2);await drain();h.advance(12000);
        assert.deepEqual(h.counts(),before,'A terminal close must fence later frames');
        assert.equal(h.style.visibility,'hidden');assert.equal(h.closes(),1);
      }
      if(!retire)h.hide();
      assert.equal(h.events.size,0);assert.equal(h.timers.size,0);assert.equal(h.counts().disposed,h.counts().mounts);
      return closes;
    }
    // A valid renewal before the old timer is terminal still owns the lease.
    // Once the renewed deadline actually expires, even a fresh sequence cannot
    // make this owner visible again while Native close is in flight.
    const h=output('expiry','reject');await drain();
    const receive=h.events.get('desktopHud.frame');assert(receive);
    h.frame(receive,1);await drain();h.advance(5000);h.frame(receive,2);await drain();
    h.advance(6000);assert.equal(h.closes(),0);assert.equal(h.style.visibility,'visible');assert.equal(h.timers.size,1);
    h.advance(10999);assert.equal(h.closes(),0);
    h.advance(11000);assert.equal(h.closes(),1);assert.equal(h.style.visibility,'hidden');
    const before=h.counts();h.frame(receive,3);await drain();h.advance(20000);
    assert.deepEqual(h.counts(),before,'Expired owner must not remount or update');
    assert.equal(h.style.visibility,'hidden');assert.equal(h.closes(),1);assert.equal(h.timers.size,0);
    h.hide();assert.equal(h.events.size,0);
    const observed=[];
    for(const phase of ['ready','layout'] as const)for(const retire of [false,true]){
      for(const outcome of ['reject','false'] as const){
        observed.push({phase,retire,outcome,actual:await trial(phase,retire,outcome),expected:retire?0:1});
      }
    }
    assert.deepEqual(observed.filter(row=>row.actual!==row.expected),[],'Only an active output owner may post close for a failed receipt');
    return observed.length+1;
  }finally{
    try{await stop?.();}finally{
      for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});
console.log(JSON.stringify({lane:cases,outputEntry:entryCases,noPolling:true,browser:'NOT_RUN',scope:'Actual layout lane and output entry with mocked IPC receipts and renderer geometry'}));
