import assert from 'node:assert/strict';
import {saveGyroEditorPatch} from '../src/bridge/gyroPresetSave';
import {normalizeSettings,type SettingsCasResult} from '../src/bridge/settingsRepository';
import type {GameInputEditor} from '../src/bridge/gameInputEditor';
const editor=(revision=1):GameInputEditor=>({ownerEpoch:1,gameName:'',target:{exe:'',pid:0,processCreated:'',generation:0},input:{...normalizeSettings({}).input,revision}});
const conflict=(revision:number):SettingsCasResult=>({ok:false,reason:'revision-conflict',currentRevision:revision,value:editor(revision).input});
const ok=(revision:number):SettingsCasResult=>({ok:true,revision,value:editor(revision).input});
let checks=0;async function test(name:string,fn:()=>Promise<void>){await fn();checks++;console.log('PASS '+name);}
await test('native revision change rebases one requested preset and keeps independent settings',async()=>{const calls:any[]=[];const port={read:async()=>editor(2),save:async(e:GameInputEditor,p:any)=>{calls.push({revision:e.input.revision,patch:p});return calls.length===1?conflict(2):ok(3);}};const patch={gyroMotion:{preset:'fps',activePreset:'fps'}};const r=await saveGyroEditorPatch(editor(),patch,()=>true,port);assert.equal(r.result.ok,true);assert.deepEqual(calls.map(c=>c.revision),[1,2]);assert.equal(calls[1].patch,patch);assert.equal(r.editor.input.revision,3);});
await test('second conflict stops and advances editor only to the returned confirmed revision',async()=>{let writes=0;const r=await saveGyroEditorPatch(editor(),{gyroMotion:{preset:'fps'}},()=>true,{read:async()=>editor(2),save:async()=>conflict(++writes+1)});assert.equal(writes,2);assert.equal(r.result.ok,false);assert.equal(r.editor.input.revision,3);});
await test('protected or unknown writes are not repeated',async()=>{for(const reason of ['write-failed','virtual-start-protection-active','cancelled','game-override-active'] as const){let reads=0,writes=0;await saveGyroEditorPatch(editor(),{},()=>true,{read:async()=>{reads++;return editor(2);},save:async()=>{writes++;return {ok:false,reason,currentRevision:2,value:editor(2).input};}});assert.equal(writes,1);assert.equal(reads,0);}});
await test('changing game lease during rebase cannot write the previous preset into another game',async()=>{let writes=0;await assert.rejects(saveGyroEditorPatch(editor(),{},()=>true,{read:async()=>({...editor(2),ownerEpoch:2,target:{...editor().target,exe:'other.exe',pid:77}}),save:async()=>{writes++;return conflict(2);}}),/编辑对象已变化/);assert.equal(writes,1);});
await test('dedicated editor never falls back to global settings on a conflict',async()=>{let reads=0,writes=0;const e={...editor(),profile:{enabled:true} as GameInputEditor['profile']};const r=await saveGyroEditorPatch(e,{},()=>true,{read:async()=>{reads++;return editor(2);},save:async()=>{writes++;return conflict(2);}});assert.equal(reads,0);assert.equal(writes,1);assert.equal(r.result.ok,false);});
await test('cancelled ownership after read cannot retry',async()=>{let current=true,writes=0;await assert.rejects(saveGyroEditorPatch(editor(),{},()=>current,{read:async()=>{current=false;return editor(2);},save:async()=>{writes++;return conflict(2);}}),/编辑对象已变化/);assert.equal(writes,1);});
await test('same-field or array conflicts cannot promote a stale gyro draft',async()=>{
 for(const key of ['virtualPadLink','motionSensitivityArray']){
  const start=editor(),peer=editor(2);let writes=0;
  peer.input.gyroMotion[key]=key==='virtualPadLink'?false:[[0,0],[1,2]];
  await assert.rejects(saveGyroEditorPatch(start,{gyroMotion:{[key]:key==='virtualPadLink'?false:[[0,0],[1,1]]}},()=>true,{
    read:async()=>peer,save:async()=>{writes++;return {...conflict(2),value:peer.input};}
  }),/被其他操作更改/);
  assert.equal(writes,1);assert.equal(start.input.revision,1);
 }
});
await test('a different output field stays independent during a gyro retry',async()=>{
 const start=editor(),peer=editor(2);peer.input.outputTarget.buttonMappingEnabled=!start.input.outputTarget.buttonMappingEnabled;
 const observed:boolean[]=[];
 const result=await saveGyroEditorPatch(start,{outputTarget:{gyroEnabled:true},gyroMotion:{enabled:true}},()=>true,{
  read:async()=>peer,save:async current=>{observed.push(current.input.outputTarget.buttonMappingEnabled);return observed.length===1?conflict(2):ok(3);}
 });
 assert.equal(result.result.ok,true);assert.deepEqual(observed,[start.input.outputTarget.buttonMappingEnabled,peer.input.outputTarget.buttonMappingEnabled]);
});
await test('an overlapping second conflict remains a rejection, not a new editing baseline',async()=>{
 const start=editor(),peer=editor(3);peer.input.gyroMotion.autoCalibrate=false;let writes=0;
 await assert.rejects(saveGyroEditorPatch(start,{gyroMotion:{autoCalibrate:false}},()=>true,{
  read:async()=>editor(2),save:async()=>++writes===1?conflict(2):{...conflict(3),value:peer.input}
 }),/被其他操作更改/);
 assert.equal(writes,2);assert.equal(start.input.revision,1);
});
await test('a rebase uses the exact originating permit and cannot write after its revocation',async()=>{
 for(const retire of [false,true]){
  let live=true;const seen:unknown[]=[];
  const permit={wire:{powerScope:[3,2,10] as [number,number,number],powerPublicationRevision:10},current:()=>live};
  const run=saveGyroEditorPatch(editor(),{},()=>true,{
   confirmPower:async()=>true,
   read:async()=>{live=!retire;return editor(2);},
   save:async(_e,_p,_current,submitted)=>{seen.push(submitted);return seen.length===1?conflict(2):ok(3);}
  },permit);
  if(retire)await assert.rejects(run,/编辑对象已变化/);else assert.equal((await run).result.ok,true);
  assert.equal(seen.length,retire?1:2);assert.ok(seen.every(item=>item===permit));
 }
});
await test('a stale power receipt cannot confirm a save or start a conflict retry',async()=>{
 const permit={wire:{powerScope:[3,2,10] as [number,number,number],powerPublicationRevision:10},current:()=>true};
 for(const receipt of [ok(2),conflict(2)]){
  let reads=0,writes=0,confirmations=0;
  await assert.rejects(saveGyroEditorPatch(editor(),{},()=>true,{
   read:async()=>{reads++;return editor(2);},
   save:async()=>{writes++;return receipt;},
   confirmPower:async submitted=>{confirmations++;assert.deepEqual(submitted.wire,permit.wire);return false;},
  },permit),/电源状态/);
  assert.deepEqual([reads,writes,confirmations],[0,1,1]);
 }
});
await test('power must still be confirmed after the conflict read and the retry receipt',async()=>{
 const permit={wire:{powerScope:[3,2,10] as [number,number,number],powerPublicationRevision:10},current:()=>true};
 for(const refusal of [2,3]){
  let confirmations=0;
  const calls:string[]=[];
  await assert.rejects(saveGyroEditorPatch(editor(),{},()=>true,{
   read:async()=>{calls.push('read');return editor(2);},
   save:async(current,_patch,_current,submitted)=>{
    assert.equal(submitted,permit);
    const revision=current.input.revision;
    calls.push(`save:${revision}`);
    return revision===1?conflict(2):ok(3);
   },
   confirmPower:async submitted=>{
    assert.equal(submitted.wire,permit.wire);
    calls.push(`confirm:${++confirmations}`);
    return confirmations!==refusal;
   },
  },permit),/电源状态/);
  const expected=['save:1','confirm:1','read','confirm:2'];
  if(refusal===3)expected.push('save:2','confirm:3');
  assert.deepEqual(calls,expected);
 }
});
console.log(`Gyro preset save selftest: ${checks}/${checks} passed`);
