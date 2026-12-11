// Real monitor bridge + unified settings repository. Only storage is simulated.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';

const root=path.resolve(import.meta.dirname,'..'),workspace='G:/YeManCC-Work';
assert(process.argv.length===2,'Evidence directory is retired; this fixture writes its result to stdout');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile());return physical;}
await withHwinfoFixtureOutput(null,'hud-choice-receipt',async out=>{
const require=createRequire(path.join(root,'package.json')),esbuild=workspaceFile(require.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));Object.assign(process.env,scoped);let stop;
try{
const {build,stop:stopBuild}=require(esbuild);stop=stopBuild;
const fixturePath=path.win32.join(out,'yeman-settings.json');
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
  export {normalizeSettings, setSettingsDirectory} from './src/bridge/settingsRepository';
  export {readMonitorOutputPreferences, saveMonitorHudChoice, saveMonitorEditorChanges, onMonitorOutputPreferencesChanged} from './src/bridge/monitorOutput';
  export {normalizeMonitorOutput, monitorHudChoiceContext, monitorEditorContext, switchMonitorHudTemplate, resetMonitorHudTemplate} from './src/bridge/monitorHudModel';
`},plugins:[{name:'memory-storage-and-inert-output',setup(b){
  b.onResolve({filter:/^\.\//},({path:request,importer})=>Object.hasOwn(ports,request)&&
    /[/\\](settingsRepository|monitorOutput)\.ts$/.test(importer)?{path:request,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},({path:request})=>({contents:ports[request],loader:'ts'}));
}}]});
const m=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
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
off();
console.log('YMCC_HUD_CHOICE_RECEIPT_RESULT '+JSON.stringify({cases,storageWrites:f.writes.length,published:published.length}));
console.log(`PASS ${cases.length} monitor HUD choice receipt cases`);

}finally{
 try{stop?.();}finally{for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;}
}
});
