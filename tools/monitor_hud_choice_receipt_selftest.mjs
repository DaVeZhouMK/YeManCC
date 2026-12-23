// Real monitor bridge + unified settings repository. Only storage is simulated.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {monitorMemoryTemp,importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';

const root=path.resolve(import.meta.dirname,'..'),workspace='G:/YeManCC-Work';
assert(process.argv.length===2,'Evidence directory is retired; this fixture writes its result to stdout');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile());return physical;}
await (async out=>{
const require=createRequire(path.join(root,'package.json')),esbuild=workspaceFile(require.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));Object.assign(process.env,scoped);let stop;
try{
const {build,stop:stopBuild}=require(esbuild);stop=stopBuild;
const fixturePath=path.win32.join(out,'memory-only-hud-choice','yeman-settings.json');
const ports={
  './api':`
    const state=()=>globalThis.hudChoiceFixture;
    const verify=file=>{if(file!==${JSON.stringify(fixturePath)})throw Error('unexpected settings path '+file);};
    export const fs={exists:async()=>{throw Error('unexpected legacy read');}};
    export const settingsStore={
      async read(file){verify(file);return {content:JSON.stringify(state().document),stamp:'1:1:1'};},
      async writeMonitorEditor(file,content,{baseline}){
        verify(file);if(!baseline?.rtss)throw Error('missing monitor editor preimage');
        const s=state(),next=JSON.parse(content),behavior=s.behavior;
        s.writes.push(next);
        if(s.writeBarrier){s.writeBarrier.enter();await s.writeBarrier.wait;}
        if(behavior==='reject')throw Error('storage rejected');
        if(behavior==='wrong-preset-fields') {
          const hud=next.rtss.monitorOutput.ymcc;
          hud.fields.cpuTemp=!hud.fields.cpuTemp;
          s.document=next;
        } else if(behavior==='wrong-editor-field') {
          next.rtss.monitorOutput.ymcc.font='system';s.document=next;
        } else if(behavior!=='mismatch')s.document=next;
        return {ok:true,content:JSON.stringify(s.document)};
      }
    };`,
  './deckySidebar':'export const deckySidebar={};',
  './steamSettings':'export const steamSettings={};',
  './yeman':`const reject=()=>{throw Error('unexpected RTSS access');};
    export const readRtssMonitorState=reject;export const rtssRunning=reject,toggleRtss=reject,readOverlayLayout=reject,setOverlayLayout=reject,readRtssZoom=reject,monitorOn=reject;`,
};
const bundle=await build({absWorkingDir:root,bundle:true,write:false,platform:'node',format:'esm',stdin:{resolveDir:root,loader:'ts',contents:`
  export {resolveBootMode} from './src/bridge/bootModeModel';
  export {normalizeSettings, setSettingsDirectory} from './src/bridge/settingsRepository';
  export {readMonitorOutputPreferences, saveMonitorHudChoice, saveMonitorHudTemplate, saveMonitorEditorChanges, onMonitorOutputPreferencesChanged} from './src/bridge/monitorOutput';
  export {normalizeMonitorOutput, monitorHudChoiceContext, monitorEditorContext, switchMonitorHudTemplate, resetMonitorHudTemplate} from './src/bridge/monitorHudModel';
`},plugins:[{name:'memory-storage-and-inert-output',setup(b){
  b.onResolve({filter:/^\.\//},({path:request,importer})=>Object.hasOwn(ports,request)&&
    /[/\\](settingsRepository|monitorOutput)\.ts$/.test(importer)?{path:request,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},({path:request})=>({contents:ports[request],loader:'ts'}));
}}]});
const m=await importMonitorBundle(bundle,'hud-choice-receipt');
const initial=m.normalizeMonitorOutput({ymccTemplate:'B',ymcc:{font:'system',crosshair:'none'}});
const f=globalThis.hudChoiceFixture={document:m.normalizeSettings({rtss:{monitorOutput:initial,fixtureSentinel:'keep'},ui:{fixtureSentinel:13}}),writes:[],behavior:'ok'};
m.setSettingsDirectory(path.win32.dirname(fixturePath));
const cases=[],published=[];
const off=m.onMonitorOutputPreferencesChanged(value=>published.push(structuredClone(value)));
const choice={key:'crosshair',value:'dot'};
const scope=m.monitorHudChoiceContext(await m.readMonitorOutputPreferences());

// A change from another settings owner wins for unrelated fields, even though
// the dropdown was opened using the preceding preview's state.
f.document.rtss.monitorOutput.ymcc.font='mono';
f.document.rtss.monitorOutput.ymcc.dragRevision=11;
const beforeUnselected=structuredClone(f.document.rtss.monitorOutput.ymccTemplates.A);
const saved=await m.saveMonitorHudChoice(scope,choice);
assert.equal(saved.ymcc.crosshair,'dot');
assert.equal(saved.ymcc.font,'mono');
assert.equal(saved.ymcc.dragRevision,11);
assert.deepEqual(saved.ymccTemplates.A,beforeUnselected);
assert.equal(f.document.rtss.fixtureSentinel,'keep');
assert.equal(f.document.ui.fixtureSentinel,13);
assert.equal(published.length,1);
assert.equal(f.writes.length,1);
cases.push('Choice commits one field against current settings and preserves non-target edits');

for (const behavior of ['reject','mismatch']){
  f.behavior=behavior;
  await assert.rejects(m.saveMonitorHudChoice(scope,{key:'crosshair',value:'cross'}));
  assert.equal(published.length,1);
  assert.equal(f.document.rtss.monitorOutput.ymcc.crosshair,'dot');
  cases.push('No publication on '+behavior);
}
f.behavior='ok';
for (const replace of [p=>m.switchMonitorHudTemplate(p,'A',20),p=>m.resetMonitorHudTemplate(p,20),p=>({...p,output:'rtss'})]){
  f.document.rtss.monitorOutput=replace(saved);
  const count=f.writes.length;
  await assert.rejects(m.saveMonitorHudChoice(scope,{key:'crosshair',value:'cross'}),/模板或图片模式已更改/);
  assert.equal(f.writes.length,count);
  assert.equal(published.length,1);
}
cases.push('A switched, reset or inactive template rejects the old action before storage');

f.document.rtss.monitorOutput=structuredClone(saved);
const presetScope=m.monitorHudChoiceContext(saved);
const preset={key:'dataPreset',from:saved.ymcc.dataPreset,value:'detailed'};
const baseline=f.document.rtss.monitorOutput;
baseline.ymcc.fields.cpuTemp=false;
baseline.ymcc.dataPresetFields.detailed.clock=true;
baseline.ymcc.textScale=1.45;
const beforePreset=structuredClone(baseline);
const beforeWrite=f.writes.length;
await assert.rejects(m.saveMonitorHudChoice(presetScope,preset,()=>false),/编辑已失效/);
await assert.rejects(m.saveMonitorHudChoice(presetScope,{...preset,value:preset.from}),/数据预设已更改/);
assert.equal(f.writes.length,beforeWrite);
cases.push('Revoked and unchanged preset choices cannot enter storage');

const afterPreset=await m.saveMonitorHudChoice(presetScope,preset);
assert.equal(afterPreset.ymcc.dataPreset,'detailed');
assert.deepEqual(afterPreset.ymcc.fields,beforePreset.ymcc.dataPresetFields.detailed);
assert.deepEqual(afterPreset.ymcc.dataPresetFields[preset.from],beforePreset.ymcc.fields);
assert.deepEqual(afterPreset.ymccTemplates.A,beforePreset.ymccTemplates.A);
assert.equal(afterPreset.ymcc.textScale,1.45);
assert.equal(published.length,2);
await assert.rejects(m.saveMonitorHudChoice(presetScope,preset),/数据预设已更改/);
assert.equal(f.writes.length,beforeWrite+1);
cases.push('Preset commits scoped fields using current data and rejects the same old edit');

f.behavior='wrong-preset-fields';
await assert.rejects(m.saveMonitorHudChoice(presetScope,{key:'dataPreset',from:'detailed',value:preset.from}),/回执未确认|保存回读不一致/);
assert.equal(f.document.rtss.monitorOutput.ymcc.dataPreset,preset.from);
assert.equal(published.length,2);
cases.push('Matching the preset ID alone cannot confirm a mismatched field receipt');
f.behavior='ok';
{
  const context=m.monitorHudChoiceContext(await m.readMonitorOutputPreferences());
  const intent={key:'crosshair',value:'cross'};
  const queued=m.saveMonitorHudChoice(context,intent);intent.value='none';
  const committed=await queued;
  assert.equal(committed.ymcc.crosshair,'cross','queued choice followed a mutated caller object');
  cases.push('Queued discrete choice keeps the submitted value');
}
{
  const context=m.monitorEditorContext(await m.readMonitorOutputPreferences());
  const change={context,update:p=>{p.ymcc.textScale=1.2},matches:p=>p.ymcc.textScale===1.2};
  const batch=new Map([['textScale',change]]),writes=f.writes.length;
  const queued=m.saveMonitorEditorChanges(batch);
  change.update=p=>{p.ymcc.textScale=1.6};batch.clear();
  const {saved,changed}=await queued;
  assert.equal(saved.ymcc.textScale,1.2,'queued editor batch lost its submitted change');
  assert.deepEqual([...changed],['textScale']);assert.equal(f.writes.length,writes+1);
  cases.push('Queued editor batch owns its entries and callbacks');
}
{
  const context=m.monitorEditorContext(await m.readMonitorOutputPreferences());
  const change={context,update:p=>{p.ymcc.textScale=1.5},matches:p=>p.ymcc.textScale===1.5&&p.ymcc.font==='mono'};
  const batch=new Map([['textScale',change]]),publications=published.length;
  let enter,release;const entered=new Promise(resolve=>{enter=resolve}),wait=new Promise(resolve=>{release=resolve});
  f.behavior='wrong-editor-field';f.writeBarrier={enter,wait};
  const queued=m.saveMonitorEditorChanges(batch);
  const observation=queued.then(()=>{throw Error('write did not reach fixture barrier')},error=>{throw error});
  try{
    await Promise.race([entered,observation]);change.matches=()=>true;batch.clear();release();
    await assert.rejects(queued,/回执未确认|保存回读不一致/);
    assert.equal(published.length,publications);
  }finally{release();f.writeBarrier=null;f.behavior='ok';}
  cases.push('Changing original editor batch during receipt cannot make a mismatched write pass');
}
{
  const legacy = m.normalizeMonitorOutput({ymccTemplate:'B',ymcc:{visibility:'always',font:'mono'},
    ymccTemplates:{A:{visibility:'always',font:'system'}}});
  const disk = f.document;
  disk.rtss.monitorOutput = legacy;
  disk.extensions = {...disk.extensions,bootModes:{schema:1,revision:1,
    global:{performance:{},monitor:{preferences:m.switchMonitorHudTemplate(legacy,'A',1)}},
    scenes:{'xbox-steam':{overrides:{monitor:{preferences:{ymccTemplate:'A',ymccVisibility:'always',ymcc:{visibility:'always'}}}}}}}};
  for (const visibility of ['game-running','game-focused','always']) {
    const current = await m.readMonitorOutputPreferences();
    const committed = await m.saveMonitorHudChoice(m.monitorHudChoiceContext(current),{key:'visibility',value:visibility});
    assert.equal(committed.ymccVisibility,visibility);
    const restarted = JSON.parse(JSON.stringify(f.document));
    const boot = m.resolveBootMode(restarted.extensions.bootModes,'xbox-steam');
    assert.equal(boot.monitor.preferences.ymccTemplate,'A');
    for (const raw of [restarted.rtss.monitorOutput,restarted.extensions.bootModes.global.monitor.preferences,boot.monitor.preferences]) {
      assert.equal(raw.ymccVisibility,visibility);
      const normalized = m.normalizeMonitorOutput(raw);
      assert.equal(normalized.ymcc.visibility,visibility);
      for (const template of ['A','B']) assert.equal(raw.ymccTemplates[template].visibility,undefined);
      const selected = m.switchMonitorHudTemplate(normalized,'A');
      assert.equal(selected.ymcc.visibility,visibility);
      assert.equal(selected.ymcc.font,'system');
      assert.equal(m.resetMonitorHudTemplate(selected).ymcc.visibility,visibility);
    }
  }
  cases.push('Visibility persists in settings and boot global across reload, A/B switch and reset');
}
{
  const old = {ymccTemplate:'B',ymcc:{visibility:'game-running'},ymccTemplates:{A:{visibility:'always'}}};
  assert.equal(m.switchMonitorHudTemplate(m.normalizeMonitorOutput(old),'A').ymcc.visibility,'game-running');
  assert.equal(m.normalizeMonitorOutput({ymccTemplate:'A',ymccTemplates:{A:{visibility:'game-focused'}}}).ymccVisibility,'game-focused');
  assert.equal(m.normalizeMonitorOutput({...old,ymccVisibility:'always'}).ymcc.visibility,'always');
  cases.push('Legacy visibility migrates from active appearance and an explicit shared value takes precedence');
}
{
  // Legacy Win5 shape: B was changed to game-only, then selecting A copied
  // its old "always" default back to the flat display preferences.
  for(const from of ['A','B'])for(const timing of ['game-running','game-focused']){
    const to=from==='A'?'B':'A';
    const previous={ymccTemplate:from,ymccTemplateRevision:4,ymcc:{visibility:'always'},
      ymccTemplates:{A:{visibility:'always',scale:.9},B:{visibility:'always',scale:1.4}}};
    const current={...structuredClone(previous),ymccTemplate:to,ymccTemplateRevision:5};
    current.ymccTemplates[from].visibility=timing;
    const reset=()=>{
      f.document.rtss.monitorOutput=structuredClone(current);
      f.document.extensions.bootModes={schema:1,revision:6,global:{monitor:{preferences:structuredClone(current)}},
        activeSnapshot:{monitor:{preferences:structuredClone(previous)}}};
    };
    reset();
    const disk=structuredClone(f.document),prefs=await m.readMonitorOutputPreferences();
    assert.equal(prefs.ymccVisibility,timing,'lost the one changed legacy timing after a template switch');
    assert.equal(prefs.ymccTemplate,to);assert.deepEqual(f.document,disk,'a read wrote the inferred timing');
    const confirmed=f.document.extensions.bootModes.global.monitor.preferences;
    confirmed.ymccVisibility=confirmed.ymcc.visibility=timing;
    for(const bank of ['A','B'])delete confirmed.ymccTemplates[bank].visibility;
    assert.equal((await m.readMonitorOutputPreferences()).ymccVisibility,timing,'saving another boot preset made the live HUD permanent');
    reset();
    await m.saveMonitorHudChoice(m.monitorHudChoiceContext(prefs),{key:'visibility',value:'always'});
    assert.equal(f.document.extensions.bootModes.global.monitor.preferences.ymccVisibility,'always');
    assert.equal((await m.readMonitorOutputPreferences()).ymccVisibility,'always');
    reset();
    const switched=await m.saveMonitorHudTemplate(from,6,()=>true);
    assert.equal(switched.ymccVisibility,timing);
    assert.equal(f.document.extensions.bootModes.global.monitor.preferences.ymccVisibility,timing);
    assert.equal(f.document.extensions.bootModes.global.monitor.preferences.ymcc.visibility,timing);
    for(const bank of ['A','B']){
      const stored=f.document.extensions.bootModes.global.monitor.preferences.ymccTemplates[bank];
      assert(!Object.hasOwn(stored,'visibility'),'global retained obsolete '+bank+' display timing');
      assert.equal(stored.scale,current.ymccTemplates[bank].scale);
    }
    for(const kind of ['explicit','unresolved','no-history','no-switch','already-different','disagree','no-revision']){
      reset();
      const doc=f.document.extensions.bootModes;
      if(kind==='explicit')doc.global.monitor.preferences.ymccVisibility='always';
      if(kind==='unresolved')doc.unresolvedGlobal=['monitor'];
      if(kind==='no-history')delete doc.activeSnapshot;
      if(kind==='no-switch')doc.activeSnapshot.monitor.preferences.ymccTemplate=to;
      if(kind==='already-different')doc.activeSnapshot.monitor.preferences.ymccTemplates[from].visibility=timing;
      if(kind==='disagree')doc.global.monitor.preferences.ymccTemplates[from].visibility='always';
      if(kind==='no-revision')delete doc.activeSnapshot.monitor.preferences.ymccTemplateRevision;
      assert.equal((await m.readMonitorOutputPreferences()).ymccVisibility,'always',kind);
    }
  }
  cases.push('Legacy visibility requires one corroborated edit across a switch and honors an explicit correction');
}
{
  for (const raw of [undefined, {ymccTemplate:'B',ymcc:{visibility:'always',font:'mono'}},
      {ymccTemplate:'B',ymccTemplates:{B:{visibility:'always',scale:.8}}}]) {
    const global = m.normalizeMonitorOutput({ymccTemplate:'A',enabled:false,ymcc:{visibility:'always',scale:1.7,font:'mono'}});
    const before = structuredClone(global);
    f.document.rtss.monitorOutput = structuredClone(raw);
    f.document.extensions.bootModes = {schema:1,revision:6,global:{performance:{},monitor:{preferences:global}},
      scenes:{steam:{overrides:{monitor:{preferences:{ymccTemplate:'B',ymcc:{visibility:'always',scale:.7}}}}}}};
    const current = await m.readMonitorOutputPreferences();
    const saved = await m.saveMonitorHudChoice(m.monitorHudChoiceContext(current),{key:'visibility',value:'game-running'});
    assert.equal(saved.ymccVisibility,'game-running');
    const reopened = JSON.parse(JSON.stringify(f.document)), doc = reopened.extensions.bootModes;
    const prefs = doc.global.monitor.preferences;
    assert.equal(prefs.ymccTemplate,'A','visibility change replaced global template');
    assert.equal(prefs.enabled,false,'visibility change enabled the monitor');
    assert.equal(prefs.ymcc.scale,1.7,'visibility change replaced global scale');
    assert.deepEqual(prefs,{...before,ymccVisibility:'game-running',ymcc:{...before.ymcc,visibility:'game-running'}});
    assert.equal(doc.revision,7);
    assert.equal(m.normalizeMonitorOutput(m.resolveBootMode(doc,'steam').monitor.preferences).ymcc.visibility,'game-running');
  }
  cases.push('First visibility selection on a missing or sparse live preference does not replace global appearance');
}
{
  const global = m.normalizeMonitorOutput({ymccTemplate:'A',ymccVisibility:'game-running',ymcc:{scale:1.7}});
  f.document.rtss.monitorOutput = {ymccTemplate:'B',ymcc:{visibility:'always'}};
  f.document.extensions.bootModes = {schema:1,revision:6,global:{monitor:{preferences:global}}};
  const current = await m.readMonitorOutputPreferences();
  await m.saveMonitorHudChoice(m.monitorHudChoiceContext(current),{key:'crosshair',value:'dot'});
  const prefs = f.document.extensions.bootModes.global.monitor.preferences;
  assert.equal(prefs.ymccVisibility,'game-running');
  assert.equal(prefs.ymcc.visibility,'game-running');
  assert.equal(prefs.ymcc.scale,1.7);
  assert.equal(prefs.ymccTemplates.B.crosshair,'dot');
  assert.equal(prefs.ymcc.crosshair,global.ymcc.crosshair);
  assert.equal(m.switchMonitorHudTemplate(prefs,'B').ymcc.crosshair,'dot');
  cases.push('An edit to live B cannot promote default timing or overwrite global A');
}
{
  const global = m.normalizeMonitorOutput({ymccTemplate:'A',ymccVisibility:'game-running',ymcc:{scale:1.7,font:'mono'},
    ymccTemplates:{B:{scale:1.4,font:'system'}}});
  f.document.rtss.monitorOutput = m.normalizeMonitorOutput({ymccTemplate:'B',ymccVisibility:'always',
    ymcc:{scale:.6,font:'mono'},ymccTemplates:{A:{scale:.9,font:'system'}}});
  f.document.extensions.bootModes = {schema:1,revision:6,global:{monitor:{preferences:global}}};
  let revision=10;
  for (const bank of ['A','B','A']) {
    const applied=await m.saveMonitorHudTemplate(bank,++revision,()=>true);
    assert.equal(applied.ymccTemplate,bank);
    const actual=m.normalizeMonitorOutput(f.document.extensions.bootModes.global.monitor.preferences);
    assert.equal(actual.ymccTemplate,bank);
    assert.equal(actual.ymcc.visibility,'game-running');
    assert.equal(actual.ymcc.scale,global.ymccTemplates[bank].scale,'switch imported the live scene scale into global '+bank);
    assert.equal(actual.ymcc.font,global.ymccTemplates[bank].font);
  }
  cases.push('Switching A/B selects the saved global bank without recapturing an independent scene');
}
{
  const legacy = {ymccTemplate:'A',ymccTemplates:{A:{scale:1.5,visibility:'game-focused'},B:{scale:.8,visibility:'always'}}};
  f.document.rtss.monitorOutput = structuredClone(legacy);
  f.document.extensions.bootModes = {schema:1,revision:6,global:{performance:{},monitor:{preferences:structuredClone(legacy)}}};
  const selectBank = async (bank,revision) => {
    const ctx=m.monitorEditorContext(await m.readMonitorOutputPreferences());
    await m.saveMonitorEditorChanges(new Map([['template',{context:ctx,matches:p=>p.ymccTemplate===bank,
      update:p=>Object.assign(p,m.switchMonitorHudTemplate(p,bank,revision))}]]));
    const stored=JSON.parse(JSON.stringify(f.document.extensions.bootModes));
    const prefs=m.normalizeMonitorOutput(m.resolveBootMode(stored,'global').monitor.preferences);
    assert.equal(prefs.ymccTemplate,bank);
    assert.equal(prefs.ymcc.visibility,'game-focused');
    assert.equal(prefs.ymcc.scale,legacy.ymccTemplates[bank].scale);
  };
  await selectBank('B',30);await selectBank('A',31);
  cases.push('Switching in the editor migrates timing from the original legacy bank only once');
}
for (const action of ['crosshair','scale','template','visibility']) {
  for (const timing of ['game-running','game-focused']) {
    const prefs=m.normalizeMonitorOutput({ymccTemplate:'A',ymccVisibility:timing,ymcc:{scale:1.5}});
    f.document.extensions.bootModes={schema:1,revision:6,global:{monitor:{preferences:prefs}}};
    f.document.rtss.monitorOutput={enabled:true,ymccTemplate:'B',ymcc:{scale:.7}};
    const current=await m.readMonitorOutputPreferences();
    assert.equal(current.ymcc.visibility,timing);
    const expected=action==='visibility'?'always':timing;
    let committed;
    if(action==='scale'){
      const change={context:m.monitorEditorContext(current),matches:p=>p.ymcc.scale===1.1,update:p=>{p.ymcc.scale=1.1;}};
      committed=(await m.saveMonitorEditorChanges(new Map([['scale',change]]))).saved;
    }else if(action==='template'){
      committed=await m.saveMonitorHudTemplate('A',70,()=>true);
    }else{
      committed=await m.saveMonitorHudChoice(m.monitorHudChoiceContext(current),
        action==='visibility'?{key:'visibility',value:'always'}:{key:'crosshair',value:'dot'});
    }
    assert.equal(committed.ymcc.visibility,expected,action+' lost the inherited display policy');
    assert.equal(f.document.rtss.monitorOutput.ymccVisibility,expected);
    assert.equal((await m.readMonitorOutputPreferences()).ymcc.visibility,expected);
    const global=f.document.extensions.bootModes.global.monitor.preferences;
    assert.equal(global.ymccVisibility,expected,action+' did not preserve the intended global switch');
    assert.equal(global.ymcc.scale,1.5);
  }
  cases.push('First '+action+' edit after recovery keeps shared timing unless explicitly changed');
}
for(const bank of ['A','B'])for(const peer of ['game-focused','disabled']){
  const prior=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:bank,ymccVisibility:'game-running'});
  f.document.rtss.monitorOutput=prior;
  const current=await m.readMonitorOutputPreferences();
  const choice={key:'visibility',from:current.ymccVisibility,value:'always'};
  const context=m.monitorHudChoiceContext(current);
  f.document.rtss.monitorOutput=m.normalizeMonitorOutput({...prior,...(peer==='disabled'?{enabled:false}:{ymccVisibility:peer})});
  const disk=JSON.stringify(f.document),writes=f.writes.length,events=published.length;
  await assert.rejects(m.saveMonitorHudChoice(context,choice),/监控显示时机已变化/);
  assert.equal(JSON.stringify(f.document),disk);
  assert.equal(f.writes.length,writes);
  assert.equal(published.length,events);
  cases.push('Stale '+bank+' visibility cannot overwrite '+peer);
}
off();
console.log('YMCC_HUD_CHOICE_RECEIPT_RESULT '+JSON.stringify({cases,storageWrites:f.writes.length,published:published.length}));
console.log(`PASS ${cases.length} monitor HUD choice receipt cases`);

}finally{
 try{stop?.();}finally{for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;}
}
})(monitorMemoryTemp());
