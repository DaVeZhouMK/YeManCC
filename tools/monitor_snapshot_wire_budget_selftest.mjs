// Actual before/current unified hub + byte-budget implementation. Deterministic
// text/parse/scan counts only; no native app, devices, file reads or CPU timing.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {createRequire} from 'node:module';import {resolveHwinfoBaseline} from './fixtures/hwinfo_fixture_output.mjs';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'snapshot-wire-budget',async()=>{
const root=process.cwd(),task=path.resolve(process.env.YMCC_WIRE_BUDGET_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-wire-budget-20261016'),baseline=path.join(task,'before');const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2);
const expectedBefore='c885e6b51dd6534554d7f355bb64cacbd48a58a97e0cef2be5469380f5545fbe';
const beforeEntry=path.join(baseline,'src/bridge/monitorData.ts');
if(!currentOnly)resolveHwinfoBaseline(beforeEntry,expectedBefore);
const inputs=new Map(), graphs={};
function capture(file){
 if(!inputs.has(file)){
  const bytes=fs.readFileSync(file);
  const hash=crypto.createHash('sha256').update(bytes).digest('hex');
  if(!currentOnly && file===beforeEntry)assert.equal(hash,expectedBefore,'historical input changed');
  inputs.set(file,{bytes,hash});
 }
 return inputs.get(file);
}
function verify(){
 for(const [file,{bytes}] of inputs)assert(bytes.equals(fs.readFileSync(file)),'wire input changed: '+file);
}
const contract=capture(path.resolve('native/monitor_snapshot_contract.h'));
const req=createRequire(path.join(root,'package.json')),{build}=req('esbuild');const sourcePins={};
const blank=()=>({topParses:0,fpsParses:0,utf8Scans:0,scanIterations:0});globalThis.__wireBudgetOps={before:blank(),after:blank(),oracle:{...blank(),calls:0}};
async function load(side){const base=side==='before'?baseline:root;const plugin={name:'wire-budget-fixture-'+side,setup(b){
 b.onResolve({filter:/(?:^|\/)ipc(?:\.ts)?$/},()=>({path:'ipc',namespace:'mock'}));b.onResolve({filter:/(?:^|\/)api(?:\.ts)?$/},()=>({path:'api',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},args=>({loader:'ts',contents:args.path==='ipc'?'export async function invoke(){throw Error("inert fixture IPC")} export function on(){return()=>{}}':'export const fs={readTextFile:async()=>{throw Error("inert fixture files")}};'}));
 b.onResolve({filter:/^(?:\.{1,2}\/|@\/)/},args=>{let p=args.path.startsWith('@/')?path.join(base,'src',args.path.slice(2)):path.resolve(args.resolveDir,args.path);const find=x=>[x,x+'.ts',x+'.vue'].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());let file=find(p);if(!file&&side==='before'&&!path.relative(baseline,p).startsWith('..'))file=find(path.join(root,path.relative(baseline,p)));return file?{path:file}:undefined;});
 graphs[side]={};
 b.onLoad({filter:/\.ts$/,namespace:'file'},args=>{
 const {bytes,hash}=capture(args.path);
 graphs[side][path.relative(root,args.path).split(path.sep).join('/')]=hash;
 if(!/monitor(?:Data|SnapshotBudget)\.ts$/.test(args.path))
  return {loader:'ts',contents:bytes,resolveDir:path.dirname(args.path)};
 let text=bytes.toString('utf8');
 sourcePins[side]??={};sourcePins[side][path.basename(args.path)]=hash;
 if(side==='oracle' && path.basename(args.path)==='monitorSnapshotBudget.ts'){
   // Same current hub, independent uncached byte oracle. Not historical evidence.
   const signature='export function createMonitorSnapshotBudget()';
   assert.equal(text.split(signature).length,2);
   text=text.replace(signature,'function unusedBudget()')+`
    export function createMonitorSnapshotBudget(){
      return (top,fps)=>{
        ++globalThis.__wireBudgetOps.oracle.calls;
        const bytes=v=>v==null?0:typeof v==='string'?Buffer.byteLength(v,'utf8'):Infinity;
        const a=bytes(top),b=bytes(fps);
        return a<=16384 && b<=16384 && a+b<=24576;
      };
    }`;
 }
 for(const [name,key]of [['Top','topParses'],['Fps','fpsParses']]){const sig='function parse'+name+'Payload(raw: string): '+(name==='Top'?'TopMonData':side!=='before'?'DecodedFpsPayload':'MonitorFpsPayload')+' | null {';if(path.basename(args.path)==='monitorData.ts'){assert.equal(text.split(sig).length,2,sig);text=text.replace(sig,sig+' ++globalThis.__wireBudgetOps.'+side+'.'+key+';');}}text=text.replace('function boundedUtf8Bytes(raw: string, maxBytes: number): number {','function boundedUtf8Bytes(raw: string, maxBytes: number): number { ++globalThis.__wireBudgetOps.'+side+'.utf8Scans;');text=text.replace('for (let i = 0; i < raw.length; ++i) {','for (let i = 0; i < raw.length; ++i) { ++globalThis.__wireBudgetOps.'+side+'.scanIterations;');return {loader:'ts',contents:text,resolveDir:path.dirname(args.path)};});
 }};const entry=`export * from ${JSON.stringify(path.join(base,'src/bridge/monitorData.ts'))};export * from './src/bridge/monitorHudModel.ts';${side==='after'?"export * from './src/bridge/monitorSnapshotBudget.ts';":''}`;const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,metafile:true,write:false,platform:'node',format:'esm',plugins:[plugin]});
 const actual=Object.keys(bundle.metafile.inputs).filter(k=>!['<stdin>','mock:api','mock:ipc'].includes(k));
 assert.deepEqual(actual.sort(),Object.keys(graphs[side]).sort());
 verify();
 return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text+'\n//# sourceURL=ymcc-wire-'+side+'.mjs').toString('base64')+'#'+side);}
const before=currentOnly?null:await load('before'),after=await load('after'),oracle=await load('oracle'),cases=[],work={},now=200001;
assert.deepEqual(sourcePins.oracle,sourcePins.after);
assert.deepEqual(graphs.oracle,graphs.after);
const check=(name,fn)=>{fn();cases.push(name);};const options=()=>({now:()=>now,invoke:async()=>({ok:true}),readTextFile:async()=>{throw Error('no reads');},setTimer:()=>1,clearTimer(){}});
const top=JSON.stringify({ts:200000,hwDown:false,tdpW:30,tempC:62,cpuUsage:0,coreUsage:[0,50,100],coreUsageTs:200000,hasBattery:false});const fps=JSON.stringify({ts:200000,fps:120,fps1:90,gpu:80,packagePower:30,game:'fixture',pid:2077});
const frame=(patch={})=>({schema:1,available:true,session:1,generation:1,seq:1,relayEpoch:0,collectedAt:200000,heartbeatAt:200000,hwinfoOkAt:200000,topActive:true,fpsActive:true,hwDown:false,top,fps,...patch});
function padded(raw,bytes,unicode=''){const value={...JSON.parse(raw),_padding:unicode};let text=JSON.stringify(value),missing=bytes-Buffer.byteLength(text);assert(missing>=0);value._padding+='x'.repeat(missing);text=JSON.stringify(value);assert.equal(Buffer.byteLength(text),bytes);return text;}
check('consumer byte limits match the actual native contract',()=>{const h=contract.bytes.toString('utf8');for(const [native,js]of [['topMaxBytes',after.MONITOR_TOP_TEXT_MAX_BYTES],['fpsMaxBytes',after.MONITOR_FPS_TEXT_MAX_BYTES],['combinedMaxBytes',after.MONITOR_COMBINED_TEXT_MAX_BYTES]]){const m=h.match(new RegExp(native+' = (\\d+) \\* (\\d+)'));assert(m);assert.equal(Number(m[1])*Number(m[2]),js);}});
check('UTF8 oracle agrees across boundaries, emoji, CJK and lone surrogates',()=>{const texts=['','a','中','😀','\ud800','\udc00','\ud800\ud800\udc00','é','中'.repeat(5461),'中'.repeat(5462),'😀'.repeat(4096),'😀'.repeat(4097),'x'.repeat(16384),'x'.repeat(16385)];let seed=0x61016;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};for(let i=0;i<250;++i){const alphabet=['a','中','é','😀','\ud800','\udc00','\u007f','\u0800'];let text='';for(let j=0;j<32;++j)text+=alphabet[random()%alphabet.length];texts.push(text.repeat(random()%220));}const budget=after.createMonitorSnapshotBudget();for(const a of texts)for(const b of ['', 'x'.repeat(9000)]){const expected=Buffer.byteLength(a)<=16384&&Buffer.byteLength(b)<=16384&&Buffer.byteLength(a)+Buffer.byteLength(b)<=24576;assert.equal(budget(a,b),expected,'bytes '+Buffer.byteLength(a)+' / '+Buffer.byteLength(b));}});
check('missing optional channels are allowed; non-string channels are rejected without coercion',()=>{const budget=after.createMonitorSnapshotBudget();for(const a of [undefined,null,''])for(const b of [undefined,null,''])assert(budget(a,b));for(const bad of [1,true,[],{},new String('{}')]){assert.equal(budget(bad,fps),false);assert.equal(budget(top,bad),false);}});
check('bounded frame exercises both parser probes and the UTF8 scanner',()=>{
 for(const [side,m] of Object.entries(currentOnly?{after}:{before,after})){
  const hub=m.createMonitorDataHub(options()),ops=globalThis.__wireBudgetOps[side]=blank();
  assert(hub.admitDisplayPublication(frame({top:padded(top,12000,'中'.repeat(3000))})));
  assert(ops.topParses>0 && ops.fpsParses>0,JSON.stringify(ops));
  if(side==='after')assert(ops.utf8Scans>0 && ops.scanIterations>0,JSON.stringify(ops));
 }
});
const attacks=[{name:'one-megabyte top text',patch:{top:padded(top,1024*1024)}},{name:'one-megabyte FPS text',patch:{fps:padded(fps,1024*1024)}},{name:'CJK under character cap but over byte cap',patch:{top:padded(top,20000,'中'.repeat(5500))}},{name:'emoji under character cap but over byte cap',patch:{fps:padded(fps,20000,'😀'.repeat(4800))}},{name:'two valid-size texts exceed combined cap',patch:{top:padded(top,13000),fps:padded(fps,13000)}},{name:'UTF8 combined cap with individually valid channels',patch:{top:padded(top,16000,'中'.repeat(5200)),fps:padded(fps,10000)}}];
for(const attack of attacks)check('before-parse rejection: '+attack.name,()=>{const comparison={};for(const [side,m]of Object.entries(currentOnly?{after}:{before,after})){const h=m.createMonitorDataHub(options());assert(h.admitDisplayPublication(frame()));globalThis.__wireBudgetOps[side]=blank();const r=h.admitDisplayPublication(frame({...attack.patch,seq:999999,session:2}));const rejected=r===undefined;const afterBad=h.session();const recovered=h.admitDisplayPublication(frame({seq:2,collectedAt:now}));comparison[side]={rejected,sessionAfterBad:afterBad,recoversOriginalSession:!!recovered,...globalThis.__wireBudgetOps[side]};if(side==='after'){assert(rejected);assert.equal(afterBad,1);assert(recovered);assert.equal(globalThis.__wireBudgetOps[side].topParses,0);assert.equal(globalThis.__wireBudgetOps[side].fpsParses,0);}else{assert(!rejected,'baseline must reproduce actual acceptance');assert.equal(afterBad,2);}}work[attack.name]=comparison;});
function differential(reference,historical){
 const a=reference.createMonitorDataHub(options()),b=after.createMonitorDataHub(options());let seed=0x51616;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0;};for(let i=0;i<600;++i){const t={...JSON.parse(top),batteryPercent:76,batteryStatusTs:200000,hasBattery:true,batteryPowerValid:true,batteryPowerSource:'hwinfo',batteryPowerTs:200000,chargeW:-30},f={...JSON.parse(fps),fpsSource:'rtss',fpsObservedAt:200000,fpsValidUntil:205000,fpsPollPeriodMs:0,processCreated:'123456789'};const bad=[null,'',false,'invalid',-1,101,{},[],undefined][random()%9],key=['batteryPercent','batteryPowerValid','cpuUsage','gpuSelectionPresent','coreUsageTs','fileReadMBps','cpuVoltageV'][random()%7];t[key]=bad;if(i%5===0)f.fps1Source={unknown:i};if(i%11===0)f.fpsValidUntil={unknown:i};const packet=frame({seq:i+1,top:i%19===0?'bad-json':JSON.stringify(t),fps:i%17===0?'[]':JSON.stringify(f)});for(let repeat=0;repeat<3;++repeat){const old=a.admitDisplayPublication(packet),next=b.admitDisplayPublication(packet);if(historical&&old?.fps?.fpsSource==='rtss'&&old.fps.hardwareObservedAt===undefined){old.fps.gpu=null;old.fps.packagePower=-1;}assert.deepEqual(next,old);assert.equal(b.session(),a.session());if(old&&next)assert.deepEqual(after.hudFromUniformSnapshot(next,now),after.hudFromUniformSnapshot(old,now));}}}
check('1800 current admissions versus uncached UTF8 oracle',()=>{
 differential(oracle,false);
 assert.equal(globalThis.__wireBudgetOps.oracle.calls,1800);
 work.oracleAdmissions=1800;
});
check('alternate cached and rejected pairs across UTF8 limits without advancing session',()=>{
 const hubs=[oracle,after].map(m=>m.createMonitorDataHub(options()));
 const start=globalThis.__wireBudgetOps.oracle.calls;
 let seq=0;
 for(const fill of ['中'.repeat(2000),'😀'.repeat(1400),'a'.repeat(6000)]){
  const large=padded(top,16384,fill);
  for(const extra of [0,1,0,-1,1,-1]){
   const packet=frame({seq:++seq,session:extra>0?2:1,top:large,fps:padded(fps,8192+extra,fill)});
   const [expected,actual]=hubs.map(h=>h.admitDisplayPublication(packet));
   assert.deepEqual(actual,expected);
   assert.equal(Boolean(actual),extra<=0);
   for(const h of hubs)assert.equal(h.session(),1);
  }
 }
 assert.equal(globalThis.__wireBudgetOps.oracle.calls-start,seq);
 work.oracleBoundaryAdmissions=seq;
});
if(!currentOnly)check('1800 bounded malformed and legacy admissions preserve pre-budget values and lifecycle',()=>differential(before,true));
check('exact 16KiB single and 24KiB combined limits retain whole documents',()=>{for(const patch of [{top:padded(top,16384),fps:undefined},{top:undefined,fps:padded(fps,16384)},{top:padded(top,16384),fps:padded(fps,8192)},{top:padded(top,8192),fps:padded(fps,16384)},{top:padded(top,16384,'中'.repeat(5000)),fps:padded(fps,8192,'😀'.repeat(1500))}]){const h=after.createMonitorDataHub(options()),view=h.admitDisplayPublication(frame(patch));assert(view);if(patch.top)assert.equal(view.top.tdpW,30);if(patch.fps)assert.equal(view.fps.fps,120);}});
check('oversize current-session seq cannot poison the next valid publication',()=>{const h=after.createMonitorDataHub(options());assert(h.admitDisplayPublication(frame()));assert.equal(h.admitDisplayPublication(frame({seq:9000,top:padded(top,16385)})),undefined);assert(h.admitDisplayPublication(frame({seq:2})));});
check('unavailable snapshots remain authoritative without scanning ignored payload',()=>{const h=after.createMonitorDataHub(options());assert(h.admitDisplayPublication(frame()));globalThis.__wireBudgetOps.after=blank();assert.equal(h.admitDisplayPublication(frame({available:false,seq:2,top:'x'.repeat(1024*1024)})),null);assert.deepEqual(globalThis.__wireBudgetOps.after,blank());});
check('bad collectedAt rejects before byte scan, payload decode or lifecycle admission',()=>{const h=after.createMonitorDataHub(options());assert(h.admitDisplayPublication(frame()));globalThis.__wireBudgetOps.after=blank();assert.equal(h.admitDisplayPublication(frame({session:2,seq:99999,collectedAt:now+1,top:padded(top,20000,'中'.repeat(5500))})),undefined);assert.deepEqual(globalThis.__wireBudgetOps.after,blank());assert.equal(h.session(),1);});
check('normal repeated small packets use no UTF8 scan and keep one decoder parse',()=>{const h=after.createMonitorDataHub(options());globalThis.__wireBudgetOps.after=blank();let first,last;for(let i=0;i<80;++i){const view=h.admitDisplayPublication(frame({seq:i+1}));assert(view);first??=view;last=view;}assert.equal(globalThis.__wireBudgetOps.after.utf8Scans,0);assert.equal(globalThis.__wireBudgetOps.after.topParses,1);assert.equal(globalThis.__wireBudgetOps.after.fpsParses,1);assert.equal(last.top.coreUsage,first.top.coreUsage);assert.notEqual(last.top,first.top);work.small80={...globalThis.__wireBudgetOps.after};});
check('repeated accepted large pair reuses byte counts without renewing observations',()=>{const h=after.createMonitorDataHub(options()),a=padded(top,16000,'中'.repeat(4800)),b=padded(fps,8000);globalThis.__wireBudgetOps.after=blank();let view;for(let i=0;i<80;++i)view=h.admitDisplayPublication(frame({top:a,fps:b,seq:i+1}));assert.equal(globalThis.__wireBudgetOps.after.utf8Scans,2);assert.equal(globalThis.__wireBudgetOps.after.topParses,1);assert.equal(globalThis.__wireBudgetOps.after.fpsParses,1);assert.equal(view.top.ts,200000);assert.equal(view.fps.ts,200000);const aged=after.hudFromUniformSnapshot(view,206001);assert.equal(aged.values.cpuPower??null,null);assert.equal(aged.values.fps??null,null);work.large80={...globalThis.__wireBudgetOps.after};});

// Async read path uses the same production normalizer and admission boundary.
{let reply=frame();const h=after.createMonitorDataHub({...options(),invoke:async cmd=>cmd==='monitor.snapshot'?reply:{ok:true}});assert(await h.read());reply=frame({session:2,seq:99999,top:padded(top,20000)});globalThis.__wireBudgetOps.after=blank();assert.equal(await h.read(),null);assert.equal(h.session(),1);assert.equal(globalThis.__wireBudgetOps.after.topParses,0);reply=frame({seq:2});assert(await h.read());cases.push('bad reply cannot retire a publisher and valid reads recover');}
{let reply=frame({topActive:false,fpsActive:false});const h=after.createMonitorDataHub({...options(),invoke:async cmd=>cmd==='monitor.snapshot'?reply:{ok:false}});assert(await h.read());const release=h.acquire('budget-pending',{top:true,fps:true});for(let i=0;i<20;++i)await Promise.resolve();const pending=h.pending(),applied=h.applied(),attempts=h.attempts();assert(pending.top&&pending.fps);reply=frame({session:2,seq:99999,top:padded(top,20000)});assert.equal(await h.read(),null);assert.equal(h.session(),1);assert.deepEqual(h.pending(),pending);assert.deepEqual(h.applied(),applied);assert.deepEqual(h.attempts(),attempts);release();for(let i=0;i<20;++i)await Promise.resolve();cases.push('over-budget reply cannot acknowledge pending start or trigger extra retries');}
check('accepted zero remains a genuine measurement and an over-budget zero packet cannot enter',()=>{const h=after.createMonitorDataHub(options()),zero=JSON.stringify({...JSON.parse(fps),fps:0});const view=h.admitDisplayPublication(frame({fps:zero}));assert(view);assert.equal(view.fps.fps,0);assert.equal(h.admitDisplayPublication(frame({seq:2,fps:padded(zero,16385)})),undefined);});
check('bounded malformed JSON still follows the existing invalid-data rejection',()=>{const h=after.createMonitorDataHub(options());assert(h.admitDisplayPublication(frame()));assert.equal(h.admitDisplayPublication(frame({seq:9000,top:'{broken'})),undefined);assert(h.admitDisplayPublication(frame({seq:2})));});
check('rejected large text does not replace the last bounded byte-count cache',()=>{const budget=after.createMonitorSnapshotBudget(),large=padded(top,16000,'中'.repeat(4800));assert(budget(large,''));globalThis.__wireBudgetOps.after=blank();assert.equal(budget('中'.repeat(6000),''),false);const beforeAgain=globalThis.__wireBudgetOps.after.utf8Scans;assert(budget(large,''));assert.equal(globalThis.__wireBudgetOps.after.utf8Scans,beforeAgain);});
verify();
const report={ok:true,cases:cases.length,checks:cases,work,sourcePins,contractHash:contract.hash,currentInputs:graphs.after,historicalInputs:graphs.before,scope:'Actual before/current monitor hub and UTF8 byte budget; in-memory synthetic payloads, Buffer UTF8 oracle and deterministic counts only. No extra polling, hardware, installed app or CPU usage measurement.'};if(currentOnly)report.scope='Current hub vs uncached UTF8 oracle; historical comparison not run';console.log(JSON.stringify(report,null,2));
});
