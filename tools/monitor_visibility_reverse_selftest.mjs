import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { freshFanEvidenceDir } from './ymcc_sim/global/fan-api-log-consumer/evidence-dir.mjs';

const root = path.resolve(import.meta.dirname, '..');
const requestedOut = process.env.YMCC_MONITOR_REVERSE_OUT;
const out = requestedOut === undefined ? undefined : freshFanEvidenceDir(requestedOut);
const { build } = createRequire(path.join(root, 'package.json'))('esbuild');
const bundle = await build({
 stdin: {
  resolveDir: root,
  loader: 'ts',
  contents: "export * from './src/bridge/desktopHudOwner';export * from './src/bridge/monitorHudModel';",
 },
 bundle: true,
 write: false,
 platform: 'node',
 format: 'esm',
});
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
const m = await import(moduleUrl);
const checks = [];
async function flush() {
 for (let i = 0; i < 35; i++) await Promise.resolve();
}
async function fixture(){let now=100000,listener,id=0,users=0,reads=0,changes=0;const calls=[],timers=new Map(),frames=[];const nonce='reverse-visibility-fixture-owner';const owner=m.createDesktopHudOwner({scope:'global',externalClock:true,target:()=>null,policyGame:()=>({pid:2077,processCreated:'123'}),nonce:()=>nonce,now:()=>now,sample:()=>{reads++;return m.hudFromUniformSnapshot(null,now);},acquire(){users++;return()=>users--;},acquireClock:()=>()=>{},invoke:async(command,args)=>{calls.push(command);if(command==='desktopHud.status')return{available:true,id:0};if(command==='desktopHud.create')return{id:7,nonce};if(command==='desktopHud.close')return true;if(command==='desktopHud.frame'){frames.push(args.frame);return true;}throw Error(command);},observe(fn){listener=fn;return()=>listener=null;},setTimer(fn,ms){timers.set(++id,{fn,at:now+ms});return id;},clearTimer:key=>timers.delete(key),changed:()=>changes++});const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{visibility:'game-focused'}});const send=(name,patch={})=>listener(name,{id:7,nonce,seq:frames.at(-1)?.seq??1,armed:true,visible:true,visibilityRevision:1,...patch});assert(await owner.available());const opening=owner.setVisible(true,prefs);await flush();send('desktopHud.ready');await flush();send('desktopHud.prepared',{visible:false});assert((await opening).confirmed);return{owner,prefs,send,calls,timers,frames,get changes(){return changes;},get users(){return users;},get reads(){return reads;},async pulse(ms=1000){now+=ms;owner.advance();await flush();}};}
async function check(name,fn){await fn();checks.push(name);}
await check('malformed paint revisions cannot corrupt a prepared hidden state or prevent the next valid resume',async()=>{for(const revision of[NaN,Infinity,-1,1.5,'2',null]){const h=await fixture();const before=h.changes;h.send('desktopHud.painted',{visible:true,visibilityRevision:revision});assert(h.owner.waiting(),'bad revision changed hidden state: '+String(revision));assert.equal(h.changes,before);h.send('desktopHud.visibility',{visibilityRevision:2});assert(h.owner.visible(),'valid resume blocked after '+String(revision));await h.owner.dispose();}});
await check('invalid physical visibility and explicitly unarmed paints cannot claim the conditional HUD is visible',async()=>{for(const patch of[{visible:1},{visible:0},{visible:'true'},{visible:null},{armed:false}]){const h=await fixture();h.send('desktopHud.painted',{visibilityRevision:2,...patch});assert(h.owner.waiting(),'invalid paint flags changed hidden state: '+JSON.stringify(patch));await h.owner.dispose();}});
await check('unversioned old paint cannot override a versioned conditional hide; initial legacy paint remains covered by original tests',async()=>{const h=await fixture();h.send('desktopHud.painted',{visibilityRevision:undefined,visible:true});assert(h.owner.waiting());h.send('desktopHud.visibility',{visibilityRevision:2});assert(h.owner.visible());await h.owner.dispose();});
await check('25000 repeated and out-of-order receipts perform zero extra status requests, source acquisitions or availability changes',async()=>{const h=await fixture();const before={calls:h.calls.length,reads:h.reads,changes:h.changes};for(let i=0;i<25000;i++){h.send('desktopHud.prepared',{visible:false,visibilityRevision:1});h.send('desktopHud.visibility',{visibilityRevision:0});}assert(h.owner.waiting());assert.equal(h.calls.length,before.calls);assert.equal(h.reads,before.reads);assert.equal(h.changes,before.changes);assert.equal(h.users,1);assert.equal(h.timers.size,0);h.send('desktopHud.visibility',{visibilityRevision:2});assert.equal(h.changes,before.changes+1);await h.owner.dispose();});
await check('a changed visibility revision with the same physical state does not trigger availability work',async()=>{const h=await fixture();const changes=h.changes;for(let revision=2;revision<1000;revision++)h.send('desktopHud.prepared',{visible:false,visibilityRevision:revision});assert.equal(h.changes,changes);assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);await h.owner.dispose();});
await check('foreign HWND/nonces, future sequence and invalid visibility flags cannot rearm the owned HUD',async()=>{const h=await fixture();for(const patch of[{id:8},{nonce:'foreign'},{seq:999},{seq:0},{seq:NaN},{armed:false},{visible:1},{visibilityRevision:NaN},{visibilityRevision:1.5}]){h.send('desktopHud.visibility',{visibilityRevision:2,...patch});assert(h.owner.waiting());}await h.owner.dispose();});
await check('fast preference changes do not recreate the window, and stale prepared events cannot hide always mode',async()=>{const h=await fixture();for(let i=0;i<300;i++)h.owner.updateAppearance(m.normalizeMonitorOutput({...h.prefs,ymcc:{...h.prefs.ymcc,visibility:i%2?'game-running':'always'}}));h.owner.updateAppearance(m.normalizeMonitorOutput({...h.prefs,ymcc:{...h.prefs.ymcc,visibility:'always'}}));h.send('desktopHud.painted',{visibilityRevision:2});assert(h.owner.visible());h.send('desktopHud.prepared',{visibilityRevision:3,visible:false});assert(h.owner.visible());await h.pulse();assert.equal(h.frames.at(-1).preferences.ymcc.visibility,'always');assert(!('policyGame'in h.frames.at(-1)));assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);assert.equal(h.users,1);await h.owner.dispose();});
const result={ok:true,passed:checks.length,checks,newHardwareReads:0,newProcessScans:0,scope:'Actual production owner, virtual clock, malformed/out-of-order/duplicate IPC events. No native game acceptance.'};
const receipt = JSON.stringify(result, null, 2);
if (out !== undefined) {
 fs.mkdirSync(freshFanEvidenceDir(out));
 try {
  fs.writeFileSync(path.join(out, 'RESULT.json'), receipt, { flag: 'wx' });
 } catch (error) {
  // Remove only an empty directory created by this invocation.
  try { fs.rmdirSync(out); } catch {}
  throw error;
 }
}
console.log(receipt);
