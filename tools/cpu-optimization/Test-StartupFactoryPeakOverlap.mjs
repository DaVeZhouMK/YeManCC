import assert from 'node:assert/strict';
import { joinStartupFactory } from './Join-StartupFactoryTimeline.mjs';

const lo=1000, freq=1000, hi=lo+5*freq, sha='A'.repeat(64);
const launch={pid:1,birth:'123',frequency:freq,rootStartMin:lo,rootStartMax:lo+1,hi};
const windows=[10,25,100].map(widthMs=>({widthMs,start:lo+10,end:lo+10+widthMs,cpuTicks:widthMs}));
const replay={etlSha:sha,EventsLost:0,lo,hi,freq,processes:[{Pid:1,start:lo,end:hi+1,key:'1'}],
  scopes:[{label:'dynamic-tree',windows}]};
const mark=(id,role,generation,api,stage,offset,hr=0)=>({id,role,generation,api,parent:0,stage,
  qpc:lo+offset,eventQpc:lo+offset,hr});
const composition='CreateCoreWebView2CompositionController', windowed='CreateCoreWebView2Controller';
const request=(id,role,generation,api,...stages)=>stages.map(s=>mark(id,role,generation,api,...s));
const factory={status:'DECODED_PENDING_TREE_JOIN',sha,eventsLost:0,pid:1,birth:'123',marks:[
  ...request(1,'main',1,composition,['sdk-entry',8],['callback-entry',12],['sdk-return',14]),
  ...request(2,'main',1,windowed,['sdk-entry',12],['sdk-return',16,-1]),
  ...request(3,'main',1,windowed,['sdk-entry',16],['sdk-return',17],['callback-entry',26]),
  ...request(4,'notice',1,windowed,['sdk-entry',19],['sdk-return',23]),
  ...request(5,'main',2,windowed,['sdk-entry',23],['sdk-return',24]),
  ...request(6,'notice',1,windowed,['sdk-entry',24],['sdk-return',28]),
  ...request(7,'notice',1,windowed,['sdk-entry',18]),
]};
const baseline=joinStartupFactory(replay,factory,launch);
const [short,wide]=baseline.windows;
const overlap=(first,firstStage,second,secondStage,from,to,sameRoleGenerationFamily)=>({
  first,firstStage,second,secondStage,from:lo+from,to:lo+to,ticks:to-from,sameRoleGenerationFamily});
const call='sdk-call', pending='accepted-awaiting-callback';
assert.deepEqual(short.observedFactoryOverlaps,[overlap(1,call,2,call,12,14,true),overlap(3,pending,4,call,19,20,false)]);
assert.deepEqual(wide.observedFactoryOverlaps,[overlap(1,call,2,call,12,14,true),overlap(3,pending,4,call,19,23,false),
  overlap(3,pending,5,call,23,24,false),overlap(3,pending,6,call,24,26,false)]);
console.log('PASS factory peak overlaps: reentry, rejection, half-open boundaries, cross-role, generation, missing endpoints and peak clipping');

const withRoles=structuredClone(replay);
withRoles.webViewPeakRoles=withRoles.scopes[0].windows.map(w=>{
  w.parts=[{Name:'MsEdgeWebView2.EXE',ticks:6},{Name:'msedgewebview2.exe',ticks:2},{Name:'YeManCC.exe',ticks:w.cpuTicks-8}];
  return {widthMs:w.widthMs,start:w.start,end:w.end,cpuTicks:w.cpuTicks,webViewTicks:8,roles:[
    {role:'direct-browser',utilitySubtype:null,ticks:6},
    {role:'utility',utilitySubtype:'network.mojom.NetworkService',ticks:2},
  ]};
});
const joined=joinStartupFactory(withRoles,factory,launch);
assert.deepEqual(joined.windows.map(w=>w.webView),withRoles.webViewPeakRoles.map(r=>({ticks:r.webViewTicks,roles:r.roles})));
for(const w of joined.windows) delete w.webView;
assert.deepEqual(joined,baseline);

function rejects(edit, message) {
  const input=structuredClone(withRoles);
  edit(input.webViewPeakRoles[0]);
  assert.throws(()=>joinStartupFactory(input,factory,launch),message);
}
for(const key of ['widthMs','start','end','cpuTicks']) rejects(row=>row[key]++,/WebView role window mismatch/);
rejects(row=>row.webViewTicks++,/tick total does not match/);
rejects(row=>row.roles[0].ticks++,/role ticks do not reconcile/);
rejects(row=>row.roles[1]={...row.roles[0],ticks:2},/Duplicate WebView role bucket/);
console.log('PASS factory WebView roles: exact windows, reconciled totals, unique buckets and unchanged base report');
