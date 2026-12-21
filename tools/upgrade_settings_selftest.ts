import assert from 'node:assert/strict';
import { ySettings, saveYSettings, yDefaults } from '../src/components/yLosslessOptions';
import { normalizeBootModeDocument, resolveBootMode, BOOT_MODE_IDS } from '../src/bridge/bootModeModel';
const store = new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{value:{
  getItem:(key:string)=>store.get(key)??null,
  setItem:(key:string,v:string)=>store.set(key,v),
  removeItem:(key:string)=>store.delete(key),
}});
const game='D:/Test.exe';
saveYSettings('',{...yDefaults,frame:'LSFG3'});
const key='ymcc.y.lossless.v1:d:\\test.exe';
for (const raw of ['{',JSON.stringify({...yDefaults,flow:0}),'null']) {
  store.set(key,raw);
  assert.equal(ySettings(game)?.frame,'LSFG3');
  assert.equal(store.get(key),raw);
}
store.set(key,JSON.stringify({...yDefaults,legacy:true,captureApi:undefined}));
assert.deepEqual(ySettings(game),yDefaults);
saveYSettings(game,{...yDefaults,captureApi:'DXGI'});
assert.equal(ySettings(game)?.captureApi,'DXGI');
for(const id of BOOT_MODE_IDS){
  const old={schema:1,boot:id,current:id,bootEnabled:true,revision:8,
    global:{frameGeneration:{enabled:'legacy',removed:true},softwareLaunch:{paths:['LosslessScaling.exe','other.exe']}},
    scenes:{steam:{overrides:{frameGeneration:'obsolete',softwareLaunch:{paths:123}},rememberedOverrides:{audioOptimization:3}}},
    presets:{global:{one:{overrides:{frameGeneration:['old']}}}}};
  const baseline=Object.fromEntries(['performance','charge','input','gyro','touch','audioOptimization','frameGeneration','softwareLaunch','steamAppearance','steamWallpaper','steamDecky','monitor','display','background','output','wireless'].map(k=>[k,{}])) as any;
  const before=JSON.stringify(old);
  const doc=normalizeBootModeDocument(old,baseline);
  assert.equal(doc.boot,id);
  assert.equal(doc.revision,8);
  assert.equal(resolveBootMode(doc,id).frameGeneration.enabled,false);
  assert.deepEqual(doc.global.softwareLaunch.paths,['other.exe']);
  assert.deepEqual(doc.global.softwareLaunch.hidden,['steamscale']);
  assert.equal(JSON.stringify(old),before);
  assert.throws(()=>normalizeBootModeDocument({...old,editorVersion:99},baseline));
  assert.throws(()=>normalizeBootModeDocument({...old,editorVersion:3},baseline));
  assert.throws(()=>normalizeBootModeDocument({...old,global:{softwareLaunch:{paths:123}}},baseline));
}
console.log('PASS upgrade settings');
