import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
import {assertHudPresets} from '../../../fixtures/monitor_hud_presets.mjs';
import {buildNewContract,verifyMetadata,ORIGINAL_ASSERTION} from './metadata.mjs';import {parseArgs,verifyWorker,runFanMonitor,fanMonitorJobEnvironment} from './run.mjs';import {getFanMonitorConsumerAdapters,CASE_ID,REPO} from './adapter.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8')),policy=JSON.parse(fs.readFileSync(new URL('./approved-metadata-v2.json',import.meta.url),'utf8'));
function mock(){return{HUD_METRICS:structuredClone(policy.metrics),HUD_DATA_PRESETS:structuredClone(policy.order),HUD_DEFAULT_DATA_PRESET:policy.defaultPreset,hudDataPresetFields:id=>Object.fromEntries(policy.metrics.map(metric=>[metric.id,policy.presets[id].includes(metric.id)]))};}
function raw(){return{passed:true,status:'PASS',originalNative:{checks:21,concurrentBoundedReads:100000,caseNames:[...spec.nativeCaseNames]},originalFrontend:{status:'INCOMPATIBLE_METADATA_40_VS_39',passed:false},newContract:{checks:32,originalAssertionsRecoverable:true,approvedDetailedFields:39,metadataControls:4,caseNames:[...spec.newContractCaseNames]},negative:{expectedCase:spec.fault.expectedCase,exitCode:1},scope:{productChanges:0,hardwareIo:false,physicalAcceptance:false}};}
test('descriptor executes the native and frontend fan consumers with explicit compatibility scope',()=>{const[a]=getFanMonitorConsumerAdapters();assert.equal(a.id,CASE_ID);for(const file of [spec.originalNativeScript,spec.originalDataScript,'native/monitor_fan_receipt.h','src/bridge/monitorData.ts','src/bridge/monitorHudModel.ts'])assert(a.evidenceInputs.includes(file));assert(a.artifactInputs.length<640);assert.deepEqual(a.resultFiles,['fan-monitor/result.json']);});
test('new versioned metadata pins every field, stable ID and readiness declaration',()=>{
 const model=mock();
 verifyMetadata(model,policy);
 assert.equal(policy.metrics.length,40);
 assert.equal(policy.presets.detailed.length,39);
 assert.deepEqual(policy.excludedDetailed,['clock']);
 assertHudPresets({...model,detectHudDataPreset:fields=>Object.keys(policy.presets).find(id=>
   policy.metrics.every(metric=>fields[metric.id]===policy.presets[id].includes(metric.id)))});
});
test('same count with a different field cannot authorize the new metadata contract',()=>{const m=mock(),original=m.hudDataPresetFields;m.hudDataPresetFields=id=>{const fields=original(id);if(id==='detailed'){fields.fanSpeed=false;fields.cpuPeakBar=true;}return fields;};assert.throws(()=>verifyMetadata(m,policy),/approved full field vector/);});
test('changed labels, ready flags, defaults and missing metadata remain rejected',()=>{for(const mode of ['label','ready','default','missing']){const m=mock();if(mode==='label')m.HUD_METRICS[0].label='wrong';else if(mode==='ready')m.HUD_METRICS[0].ready=false;else if(mode==='default')m.HUD_DEFAULT_DATA_PRESET='minimal';else m.HUD_METRICS.pop();assert.throws(()=>verifyMetadata(m,policy));}});
test('the original script can be recovered byte for byte from the separate new contract',()=>{const source=fs.readFileSync(path.join(REPO,spec.originalDataScript),'utf8'),result=buildNewContract(source,policy);assert(source.includes(ORIGINAL_ASSERTION));assert.equal(result.adapted.replace(result.prefix,'').replace(result.replacement,ORIGINAL_ASSERTION),source);assert.equal(result.originalAssertionsRecoverable,true);assert.equal(result.prefix.split('\n').length,2);});
test('missing or repeated old metadata anchors fail rather than silently changing a different assertion',()=>{const source="const root='fixture';"+ORIGINAL_ASSERTION;for(const text of [source.replace(ORIGINAL_ASSERTION,''),source+ORIGINAL_ASSERTION,source+"const root='again';"])assert.throws(()=>buildNewContract(text,policy));});
test('native completion requires every original case and the bounded concurrent read endpoint',()=>{assert.deepEqual(verifyWorker(raw(),spec),{nativeChecks:21,newVersionedContractChecks:32,metadataControls:4});for(const mode of ['count','case','endpoint']){const r=raw();if(mode==='count')r.originalNative.checks=20;else if(mode==='case')r.originalNative.caseNames.pop();else r.originalNative.concurrentBoundedReads=99999;assert.throws(()=>verifyWorker(r,spec),/NATIVE_INCOMPLETE/);}});
test('the incompatible original FAIL must remain separate from the complete new v2 report',()=>{for(const mode of ['legacy-green','legacy-hidden','new-count','new-case','unrecoverable','no-controls']){const r=raw();if(mode==='legacy-green')r.originalFrontend.passed=true;else if(mode==='legacy-hidden')r.originalFrontend.status='PASS';else if(mode==='new-count')r.newContract.checks--;else if(mode==='new-case')r.newContract.caseNames.pop();else if(mode==='unrecoverable')r.newContract.originalAssertionsRecoverable=false;else r.newContract.metadataControls=0;assert.throws(()=>verifyWorker(r,spec),/VERSIONED_CONTRACT_INCOMPLETE/);}});
test('different consumer faults or physical/product scope upgrades cannot pass',()=>{for(const mode of ['fault','exit','product','hardware','physical']){const r=raw();if(mode==='fault')r.negative.expectedCase='unrelated';else if(mode==='exit')r.negative.exitCode=0;else if(mode==='product')r.scope.productChanges=1;else if(mode==='hardware')r.scope.hardwareIo=true;else r.scope.physicalAcceptance=true;assert.throws(()=>verifyWorker(r,spec),/SCOPE_OR_FAULT/);}});
test('CLI and direct runner require fresh G-workspace evidence with no redirected ancestors',async t=>{
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));t.after(remove);
 const fresh=path.join(root,'fresh'),outside='D:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--bad',root],['--evidence-dir','relative'],['--evidence-dir',root],['--evidence-dir',path.join(REPO,'fresh-monitor')],['--evidence-dir',root,'extra']])assert.throws(()=>parseArgs(args));
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runFanMonitor(outside),/inside G:/);
 const target=path.join(root,'target'),alias=path.join(root,'alias');fs.mkdirSync(target);fs.symlinkSync(target,alias,'junction');
 const identity=fs.lstatSync(alias,{bigint:true});
 try{
  const redirected=path.join(alias,'fresh');
  assert.throws(()=>parseArgs(['--evidence-dir',redirected]),/ordinary directories/);
  await assert.rejects(runFanMonitor(redirected),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  displayOwnerDirectory(path.dirname(alias));
  const current=fs.lstatSync(alias,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);
  assert.equal(path.relative(target,fs.realpathSync.native(alias)),'');fs.unlinkSync(alias);
 }
 const env=fanMonitorJobEnvironment(root,{temp:'C:/foreign',Tmp:'D:/foreign',TMPDIR:'D:/foreign',node_options:'--inspect',NODE_V8_COVERAGE:'C:/coverage',Node_Compile_Cache:'D:/cache',Node_Path:'C:/modules',PSModuleAnalysisCachePath:'C:/ps-cache'});
 for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],root);
 assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');assert.equal(env.PSModuleAnalysisCachePath,path.join(root,'ps-module-analysis-cache'));
 assert(!Object.keys(env).some(key=>['NODE_OPTIONS','NODE_PATH','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'].includes(key.toUpperCase())));
});
