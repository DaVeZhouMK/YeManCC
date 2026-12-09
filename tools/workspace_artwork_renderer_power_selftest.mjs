import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../CustomSteamLibrary/workspace-ui/app.js',import.meta.url),'utf8');
const part=(begin,end)=>{
  const a=source.indexOf(begin),b=source.indexOf(end,a);
  assert(a>=0&&b>a,begin);
  return source.slice(a,b);
};
const actual=[
  part('let artworkSearchViewEpoch','function cancelArtworkPreviewWarmups'),
  part('function warmArtworkPreviewCache','function resumeArtworkPreviewWarmups'),
  part('function presentArtworkSearch(','function queueArtworkCandidatePresentation'),
].join('\n');
const reports=[];
const fixture=()=>{
  const v=vm.createContext({assert});
  const setup=`
    let visible=true, owner={}, workspaceActionPower, currentPower='A', frames=[], calls=[], renders=[], images=[], checks=[], mediaReads=[];
    const artworkPreviewWarmups=new Map(),artworkPrefetchCache=new Map(),libraryNotice={};
    let visibleArtworkGallery=null,artworkCandidates=[];
    const artworkUnavailableUrls=new Set(),list={innerHTML:'',classList:{add(){}}}, $=()=>list;
    const result={artworkSearchPower:'A',candidates:[{url:'https://fixture.invalid/art.jpg'}]};
    const entry={result}; artworkPrefetchCache.set('game',entry);
    const ARTWORK_PREFETCH_MAX_PRELOADS=3;
    const window={requestIdleCallback(fn){frames.push(fn);return frames.length;}};
    class Image {set src(value){images.push(value);}}
    function libraryRenderAllowed(){return visible;}
    function renderArtworkCandidates(result){renders.push(result);}
    function artworkSearchPresentationCurrent(candidate){return candidate===owner;}
    const artworkSearchPresentationOwner=owner;
    function cancelArtworkSearchFocus(){}
    function artworkPreviewWarmupCurrent(key,result){return visible&&artworkPrefetchCache.get(key)?.result===result;}
    function discardArtworkPrefetchEntry(key){artworkPrefetchCache.delete(key);artworkPreviewWarmups.delete(key);}
    function showError(error){throw error;}
    function invokeWithActionPower(power,command,args){
      calls.push({power,command,args});
      if(command==='mediaState')return new Promise((resolve,reject)=>mediaReads.push({resolve,reject}));
      if(command!=='checkArtworkSearchPower')return power===currentPower?Promise.resolve({}):Promise.reject(new Error('media-power-superseded'));
      return new Promise((resolve,reject)=>checks.push({resolve,reject}));
    }
    ${actual}
  `;
  vm.runInContext(setup,v);
  return code=>vm.runInContext(`(async()=>{const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};${code}})()`,v);
};
async function test(name,code){await fixture()(code);reports.push(name);}
await test('hidden gallery does not check until visible; stale receipt drops cache',`
  visible=false;queueCheckedArtworkSearch(owner,result,'game');assert.equal(calls.length,0);
  visible=true;presentArtworkSearch(owner);assert.equal(calls[0].power,'A');
  checks[0].reject(new Error('media-power-superseded'));await flush();
  assert.equal(renders.length,0);assert.equal(artworkPrefetchCache.size,0);assert.notEqual(list.innerHTML,'');`);
await test('a focus boundary during readback requires a second check',`
  queueCheckedArtworkSearch(owner,result,'game'); ++artworkSearchViewEpoch;
  checks[0].resolve({artworkSearchPower:'A'});await flush();
  assert.equal(renders.length,0);assert.equal(checks.length,2);
  checks[1].resolve({artworkSearchPower:'A'});await flush();assert.equal(renders.length,1);`);
await test('freeze defers even when the document reports visible',`
  artworkSearchFrozen=true;queueCheckedArtworkSearch(owner,result,'game');assert.equal(checks.length,0);
  artworkSearchFrozen=false;presentArtworkSearch(owner);checks[0].resolve({artworkSearchPower:'A'});
  await flush();assert.equal(renders.length,1);`);
await test('retired gallery cannot render after successful readback',`
  queueCheckedArtworkSearch(owner,result,'game');owner={};checks[0].resolve({artworkSearchPower:'A'});
  await flush();assert.equal(renders.length,0);`);
await test('warmup starts images only for an uninterrupted matching receipt',`
  warmArtworkPreviewCache(result,'game');const old=frames.shift()();assert.equal(images.length,0);
  ++artworkSearchViewEpoch;checks[0].resolve({artworkSearchPower:'A'});await old;assert.equal(images.length,0);
  warmArtworkPreviewCache(result,'game');const fresh=frames.shift()();checks[1].resolve({artworkSearchPower:'A'});
  await fresh;assert.equal(images.length,1);`);
await test('warmup mismatch evicts stale cache without loading images',`
  warmArtworkPreviewCache(result,'game');const task=frames.shift()();checks[0].resolve({artworkSearchPower:'B'});
  await task;assert.equal(images.length,0);assert.equal(artworkPrefetchCache.size,0);`);
await test('old candidates cannot borrow fresh input or IPC power',`
  currentPower='B';workspaceActionPower='B';await assert.rejects(invokeArtworkSearchBound('A','downloadArtworkCandidate'),/superseded/);
  assert.equal(calls.length,0);workspaceActionPower=undefined;
  await assert.rejects(invokeArtworkSearchBound('A','downloadArtworkCandidate'),/superseded/);
  assert.equal(calls[0].power,'A');await assert.rejects(invokeArtworkSearchBound(undefined,'downloadArtworkCandidate'),/superseded/);
  await invokeArtworkSearchBound('B','downloadArtworkCandidate');assert.equal(calls[1].power,'B');`);
await test('deferred video catalog cannot attach a stale entry or render previews',`
  let attached=0,rejected=0;
  visible=false;queueCheckedArtworkSearch(owner,result,null,()=>++attached,()=>++rejected);
  assert.equal(calls.length,0);assert.equal(attached,0);
  visible=true;presentArtworkSearch(owner);checks[0].reject(new Error('media-power-superseded'));await flush();
  assert.equal(attached,0);assert.equal(rejected,1);assert.equal(artworkPrefetchCache.size,1);`);
await test('fresh video catalog and both submission routes share the original power',`
  let attached=0;queueCheckedArtworkSearch(owner,result,null,()=>++attached);
  checks[0].resolve({artworkSearchPower:'A'});await flush();assert.equal(attached,1);
  currentPower='B';workspaceActionPower='B';
  await assert.rejects(invokeArtworkSearchBound(result.artworkSearchPower,'mediaSelectVideo',{},0),/superseded/);
  await assert.rejects(invokeArtworkSearchBound(result.artworkSearchPower,'mediaDownloadConsoleVideo',{},0),/superseded/);
  assert.equal(calls.length,1);`);
await test('video state read and final proof use the same original power',`
  const state={gameMedia:{}};const op=readArtworkVideoSelectionState(result,'steam-570',()=>true);
  assert.equal(calls[0].power,'A');assert.equal(calls[0].args.key,'steam-570');assert.equal(calls[0].args.entryOnly,true);
  mediaReads[0].resolve(state);await flush();assert.equal(calls[1].power,'A');assert.equal(calls[1].command,'checkArtworkSearchPower');
  checks[0].resolve({artworkSearchPower:'A'});assert.equal(await op,state);`);
await test('video state final proof rejects a retired native publication',`
  const op=readArtworkVideoSelectionState(result,'steam-570',()=>true);
  mediaReads[0].resolve({gameMedia:{}});await flush();checks[0].resolve({artworkSearchPower:'B'});
  await assert.rejects(op,/superseded/);assert.equal(mediaReads.length,1);`);
await test('video state does not consume or retry a reply across a view boundary',`
  const epoch=artworkSearchViewEpoch;const current=()=>epoch===artworkSearchViewEpoch&&!artworkSearchFrozen;
  const op=readArtworkVideoSelectionState(result,'steam-570',current);
  mediaReads[0].resolve({gameMedia:{}});await flush();++artworkSearchViewEpoch;
  checks[0].resolve({artworkSearchPower:'A'});assert.equal(await op,null);
  assert.equal(await readArtworkVideoSelectionState(result,'steam-570',current),null);assert.equal(calls.length,2);`);
await test('ineligible video state read cannot borrow a new action publication',`
  workspaceActionPower='B';await assert.rejects(readArtworkVideoSelectionState(result,'steam-570',()=>true),/superseded/);
  assert.equal(mediaReads.length,0);`);
console.log(JSON.stringify({allPassed:true,cases:reports},null,2));
