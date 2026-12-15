import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compileFunction} from 'node:vm';
import {transformSync} from 'esbuild';

const source=fs.readFileSync(process.env.YMCC_MEDIA_EDIT_TEST_RENDERER_BEFORE||new URL('../src/bridge/sharedGameMedia.ts',import.meta.url),'utf8');
const start=source.indexOf('  async playbackFailed(');
const end=source.indexOf('  // Retained as an inert compatibility entry',start);
assert(start>=0&&end>start);
const {code}=transformSync(`class Owner{${source.slice(start,end)}}`,{loader:'ts'});
const make=compileFunction(code+'\nreturn new Owner();',['steamMediaDemandCurrent','captureSharedPowerPublicationPermit','steamMediaDemandFields']);
const entry={key:'steam-570',assetId:'fixture-asset',bindingRevision:7,kind:'image'};
const receipt={key:entry.key,bindingRevision:8,retryAt:9000};
for(const mode of ['native-retired','native-denied','late-renderer','new-publication','pending-readback','fresh','demand-withdrawn','no-admission']){
 const changes=[],calls=[];
 let demandCurrent=true;
 let power={key:'old',scope:[8,2,9],publicationRevision:11,scopeReadbackPending:mode==='no-admission'};
 const capture=()=>{
  const original=power;
  return original.scopeReadbackPending?null:{wire:{powerScope:original.scope,powerPublicationRevision:original.publicationRevision},
   current:()=>!power.scopeReadbackPending&&power.key===original.key&&power.publicationRevision===original.publicationRevision};
 };
 const owner=make(()=>demandCurrent,capture,()=>({demandConsumer:'steam'}));
 const abort=new AbortController();
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:abort,workEpoch:11,
  armRetry:at=>changes.push(['retry',at]),changed:(...args)=>changes.push(['changed',...args])});
 owner.port={invoke:async(command,args,options)=>{
  calls.push({command,args,options});
  if(mode==='native-retired')return {...receipt,mediaDeliveryRetired:true};
  if(mode==='native-denied')throw Error('media-power-transition');
  if(mode==='late-renderer')power={...power,key:'new',scope:[9,3,10]};
  if(mode==='new-publication')power={...power,publicationRevision:12};
  if(mode==='pending-readback')power={...power,scopeReadbackPending:true};
  if(mode==='demand-withdrawn')demandCurrent=false;
  return receipt;
 }};
 const shortcutTarget=mode==='fresh'?{appId:0,executable:'G:/Games/pkp.exe'}:undefined;
 const pending=owner.playbackFailed(shortcutTarget?{...entry,shortcutTarget}:entry,{fixture:true});
 if(['fresh','demand-withdrawn'].includes(mode))assert.equal(await pending,receipt,mode);
 else await assert.rejects(pending,mode==='native-denied'?/media-power-transition/:/wallpaper-power-paused/,mode);
 assert.deepEqual(changes,mode==='fresh'?[['retry',9000],['changed','asset',entry.key]]:[],mode);
 assert.deepEqual(calls,mode==='no-admission'?[]:[{command:'gameMedia.edit',args:{key:entry.key,assetId:entry.assetId,bindingRevision:7,slot:'static',action:'playback-failed',powerScope:[8,2,9],powerPublicationRevision:11,...(shortcutTarget?{shortcutTarget}:{}),demandConsumer:'steam'},options:{timeoutMs:5000,signal:abort.signal}}],mode);
}
console.log('MEDIA_EDIT_RECEIPT_POWER_OK cases=8 ports=memory');
