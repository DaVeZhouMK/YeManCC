import assert from 'node:assert/strict';
import { build } from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`export {createRadialTouchDemand} from './src/radial/touchDemand'`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'}});
const {createRadialTouchDemand}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const cases=[],test=(label,fn)=>{fn();cases.push(label);};
const ready=(generation,publicationRevision)=>({known:true,phase:'ready',generation,suspendSerial:generation,observedNotificationSequence:generation,hardwareWritesAllowed:true,publicationRevision});
const flush=async()=>{for(let i=0;i<12;++i)await Promise.resolve();};
let live=null,enabled=true,delayed=false,lateEnable,lateRead; const sent=[];
const prefs=()=>({enabled,monitorHold:true,holdMs:700,fullScreenHold:true});
const owner=createRadialTouchDemand({current:()=>live,load:async()=>delayed?new Promise(resolve=>{lateRead=resolve;}):prefs(),
  send:async a=>{sent.push(a);if(a.enabled&&sent.length===1)return new Promise(resolve=>{lateEnable=resolve;});return {ok:true};},fault:e=>{throw e;}});
await owner.refresh();test('unknown power does not install',()=>assert.equal(sent.length,0));
live={...ready(1,2),scopeReadbackPending:true};owner.reconcile();test('a scope hint without readback does not install',()=>assert.equal(sent.length,0));
live=ready(1,3);owner.reconcile();test('first Ready installs with exact original publication',()=>{assert.deepEqual(sent[0].powerScope,[1,1,1]);assert.equal(sent[0].powerPublicationRevision,3);});
live=ready(1,4);owner.reconcile();test('metadata-only Ready does not churn a live observer',()=>assert.equal(sent.length,1));
live=null;owner.reconcile();lateEnable({ok:true});await flush();test('late ACK in hold does not reopen',()=>assert.equal(sent.length,1));
live=ready(2,5);owner.reconcile();await flush();test('wake reissues only current durable demand',()=>{assert.deepEqual(sent.at(-1).powerScope,[2,2,2]);assert.equal(sent.at(-1).powerPublicationRevision,5);});
delayed=true;const oldLoad=owner.refresh();live=null;owner.reconcile();live=ready(3,6);owner.reconcile();
test('a newer pending settings read prevents wake from replaying the old preference',()=>assert.equal(sent.length,2));
delayed=false;enabled=false;live=null;await owner.refresh();await flush();test('new OFF does not require power scope',()=>{assert.equal(sent.at(-1).enabled,false);assert(!('powerScope' in sent.at(-1)));});
lateRead({...prefs(),enabled:true});await oldLoad;live=ready(4,7);owner.reconcile();test('late older config result cannot re-enable',()=>assert.equal(sent.length,3));
enabled=true;await owner.refresh();await flush();live=null;owner.reconcile();owner.stop();owner.reconcile();
test('teardown can turn off an owned observer while held; stop is final',()=>{assert.equal(sent.length,5);assert.equal(sent.at(-1).enabled,false);});
console.log(JSON.stringify({allPassed:true,checks:cases.length,cases}));
