import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../CustomSteamLibrary/workspace-ui/app.js',import.meta.url),'utf8');
function part(begin,end){
  const a=source.indexOf(begin),b=source.indexOf(end,a);
  assert(a>=0&&b>a,begin);
  return source.slice(a,b);
}
const production=[part('async function checkIdentitySearchPower','function syncEditorSearchActivity'),
  part('function selectIdentitySearchCandidate','function identifyCandidate')].join('\n');
function fixture(){
  const context=vm.createContext({assert});
  vm.runInContext(`
    const owner={query:'Game',power:'A'}, modal={contains:()=>true}, editModal={}, button={}, events=[], calls=[], gates=[], renders=[];
    const manual={name:'Manual'}, remote={name:'Remote',steamAppId:17};
    const select={selectedIndex:0}, choice={owner,select,candidates:[remote,manual],power:'A'};
    const identitySearchChoices=new Map([[button,choice]]), identitySearchManualCandidate=manual;
    const selectedActionGame={},editDraft={game:selectedActionGame},libraryNotice={};
    let identitySearchOwner=owner,workspaceActionPower,artworkSearchFrozen=false,artworkSearchViewEpoch=0;
    let permitted=true,active=modal,applied=null,openWorkspaceDropdownState=null,searchReturnToEdit;
    let identitySearchInFlight=true,identitySearchJobId='job',identitySearchLoadingWanted=true;
    const $=id=>id==='#identity-search-modal'?modal:editModal;
    const activeWorkspaceModal=()=>active,workspaceInputTarget=()=>true,workspaceDropdownCurrent=()=>false;
    const identitySearchOwnerCurrent=value=>value===identitySearchOwner,libraryRenderAllowed=()=>permitted;
    const identityEventMatches=()=>true,validSteamAppIdInput=()=>true,identityDraftSelectionState=()=>null;
    const identityDraftSelectionChanged=()=>true,focusWorkspaceElement=()=>{},pauseIdentitySearchLoading=()=>{};
    const stopIdentitySearchLoading=()=>{},showNotice=()=>{},renderSearchCandidates=(_game,candidates)=>renders.push(candidates);
    function identifyCandidate(candidate){applied=candidate;active=editModal;}
    function libraryInteractionMessage(...args){events.push(args);}
    function invokeWithActionPower(power,command){calls.push({power,command});return new Promise((resolve,reject)=>gates.push({resolve,reject}));}
    ${production}
  `,context);
  return body=>vm.runInContext(`(async()=>{const drain=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};${body}})()`,context);
}
const cases=[];
async function test(name,body){await fixture()(body);cases.push(name);}
await test('hidden terminal waits; old publication cannot render remote candidates',`
  permitted=false;consumeIdentitySearchEvent({event:'identity-search-complete',identitySearchPower:'A',candidates:[remote]});
  assert.equal(calls.length,0);permitted=true;const run=presentIdentitySearch(owner);
  gates[0].reject(new Error('superseded'));await run;assert.equal(renders[0].length,0);`);
await test('event and acknowledgement must name the same publication',`
  consumeIdentitySearchEvent({event:'identity-search-complete',identitySearchPower:'B',candidates:[remote]});
  await drain();assert.equal(calls.length,0);assert.equal(renders[0].length,0);`);
await test('a prior focus epoch cannot authorize a hidden then visible result',`
  owner.presentation={kind:'candidates',power:'A',candidates:[remote]};const run=presentIdentitySearch(owner);
  ++artworkSearchViewEpoch;gates[0].resolve({identitySearchPower:'A'});await run;
  assert.equal(renders.length,0);assert.equal(calls.length,2);
  gates[1].resolve({identitySearchPower:'A'});await drain();assert.equal(renders[0][0],remote);`);
await test('remote selection ignores old results, new input grants, and changed choice',`
  workspaceActionPower='B';assert.equal(await selectIdentitySearchCandidate(button,true),false);assert.equal(calls.length,0);
  workspaceActionPower=undefined;const first=selectIdentitySearchCandidate(button,true);
  gates[0].reject(new Error('superseded'));assert.equal(await first,false);
  const second=selectIdentitySearchCandidate(button,true);select.selectedIndex=1;
  gates[1].resolve({identitySearchPower:'A'});assert.equal(await second,false);
  assert.equal(applied,null);assert.equal(events.length,0);`);
await test('current remote selection applies once with stamped feedback',`
  const run=selectIdentitySearchCandidate(button,true);assert.equal(selectIdentitySearchCandidate(button,true),false);
  assert.equal(applied,null);gates[0].resolve({identitySearchPower:'A'});
  assert.equal(await run,true);assert.equal(applied,remote);assert.equal(events.length,1);assert.equal(events[0][2],'A');`);
await test('manual input still selects without a background publication',`
  choice.power=undefined;select.selectedIndex=1;
  assert.equal(selectIdentitySearchCandidate(button,true),true);assert.equal(applied,manual);assert.equal(calls.length,0);`);
console.log(JSON.stringify({allPassed:true,cases},null,2));
