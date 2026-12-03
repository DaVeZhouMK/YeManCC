import fs from 'node:fs';import path from 'node:path';import{fileURLToPath}from'node:url';
import {assertR3Native,LIFECYCLE_VERSION,verifyCompilerLedgers} from '../controller-coordinator-pipe/r3-contract.mjs';
import {resolveR3ManifestPin} from '../controller-coordinator-pipe/r3-source-equivalence.mjs';
import {currentPreparedProfileActive} from '../controller-coordinator-pipe/r3-current-prepared.mjs';
import {currentLifecyclePreparedSources,currentLifecyclePreparedArtifacts,currentLifecyclePreparedRegistration} from '../controller-coordinator-pipe/r3-current-run.mjs';
import {current29LifecycleRegistration} from '../controller-coordinator-pipe/r3-terminal22-qualified-observe.mjs';
import {frozen29LifecycleRegistration} from './frozen29.mjs';
export const MODULE='tools/ymcc_sim/global/controller-coordinator-lifecycle',REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..'),WORKSPACE=path.resolve(REPO,'../../..');
export const CURRENT29_LIFECYCLE_DECLARATION_ENV='YMCC_SIM_CURRENT29_LIFECYCLE_PREPARATIONS';
export const FROZEN29_LIFECYCLE_DECLARATION_ENV='YMCC_SIM_FROZEN29_LIFECYCLE_PREPARATIONS';
export const FROZEN29_LIFECYCLE_DECLARATION_SHA_ENV='YMCC_SIM_FROZEN29_LIFECYCLE_DECLARATION_SHA256';
export const FROZEN29_LIFECYCLE_MANIFEST_SHA_ENV='YMCC_SIM_FROZEN29_LIFECYCLE_MANIFEST_SHA256';
const current29EntryInputs=[MODULE+'/adapter.mjs',MODULE+'/run.mjs','native/main.cpp',
 'tools/ymcc_sim/global/controller-coordinator-pipe/r3-terminal22-qualified-observe.mjs',
 'tools/ymcc_sim/global/controller-coordinator-pipe/r3-terminal29-lifecycle-batch-input.mjs',
 'tools/ymcc_sim/global/controller-coordinator-pipe/r3-current-run.mjs',
 'tools/ymcc_sim/global/controller-coordinator-pipe/r3-managed-input-contract.mjs',
 'tools/fixtures/input_coordinator_lifecycle/settings_mutex_isolation.mjs',
 'tools/fixtures/input_coordinator_lifecycle/current29_lifecycle_receipt.mjs',
 'tools/ymcc_sim/global/source-snapshot.mjs','tools/ymcc_sim/global/runner.mjs'];
export function configuredCurrent29Lifecycle(){
 const file=process.env[CURRENT29_LIFECYCLE_DECLARATION_ENV];
 const frozen=[FROZEN29_LIFECYCLE_DECLARATION_ENV,FROZEN29_LIFECYCLE_DECLARATION_SHA_ENV,FROZEN29_LIFECYCLE_MANIFEST_SHA_ENV].map(key=>process.env[key]);
 if(frozen.some(value=>value!==undefined)){
  if(file!==undefined||frozen.some(value=>!value))throw Error('EXPLICIT_FROZEN_LIFECYCLE_REQUIRES_ALL_THREE_PINS_WITHOUT_CURRENT');
  return frozen29LifecycleRegistration(REPO,...frozen);
 }
 return file===undefined?null:current29LifecycleRegistration(REPO,file);
}
export function contracts(){const pin=JSON.parse(fs.readFileSync(path.join(REPO,MODULE,'precompiled-fixtures.json')));if(!Array.isArray(pin.fixtures)||pin.fixtures.length!==5)throw Error('R3_FIVE_NATIVE_LIFECYCLE_POLARITIES_REQUIRED');return pin.fixtures.map(p=>{if(path.isAbsolute(p.manifest)||p.manifest.split(/[\\/]/).includes('..'))throw Error('MANIFEST_PATH');const manifest=resolveR3ManifestPin(p),value=JSON.parse(fs.readFileSync(manifest));assertR3Native(value);return{pin:p,manifest,value};});}
export function sources(){if(currentPreparedProfileActive(REPO))return currentLifecyclePreparedSources(REPO);for(const c of contracts())verifyCompilerLedgers(c.value,null);return [...new Set([...contracts()[0].value.sources.map(x=>x.path),MODULE+'/adapter.mjs',MODULE+'/run.mjs',MODULE+'/precompiled-fixtures.json',MODULE+'/README.md','tools/fixtures/input_coordinator_lifecycle/msi_return_observation.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-contract.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-contract.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-contract.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-scenarios.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-branch-evidence.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-ownership-evidence.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-prerequisite-root.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-source-equivalence.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-scenarios.json','tools/input_coordinator_fixture_manifest.mjs','tools/ymcc_sim/global/runner.mjs','tools/ymcc_sim/global/execution-completion/index.mjs'])];}
export function artifacts(){if(currentPreparedProfileActive(REPO))return currentLifecyclePreparedArtifacts(REPO);const c=contracts();return [...new Set([process.execPath,...c.flatMap(x=>[x.manifest,...x.value.generated.map(r=>r.path)]),...c[0].value.sources.map(x=>x.snapshot)])];}
export function getControllerCoordinatorLifecycleAdapters({readSources=sources,readArtifacts=artifacts}={}){let registration;try{
 const explicit=readSources===sources&&readArtifacts===artifacts?configuredCurrent29Lifecycle():null;
 if(explicit)registration={evidenceInputs:explicit.manifestSha?[...current29EntryInputs.filter(input=>input!=='native/main.cpp'),MODULE+'/frozen29.mjs']:current29EntryInputs,artifactInputs:explicit.artifactInputs,
  args:['--evidence-dir','{outDir}/coordinator',explicit.manifestSha?'--frozen29-preparations':'--current29-preparations',explicit.input.path,'--declaration-sha256',explicit.input.sha256,
   ...(explicit.manifestSha?['--manifest-sha256',explicit.manifestSha]:[])]};
 else registration=readSources===sources&&readArtifacts===artifacts&&currentPreparedProfileActive(REPO)
  ?currentLifecyclePreparedRegistration(REPO)
  :{evidenceInputs:readSources(),artifactInputs:readArtifacts()};
}catch(error){registration={evidenceInputs:[MODULE+'/adapter.mjs',MODULE+'/run.mjs',MODULE+'/precompiled-fixtures.json',MODULE+'/README.md','tools/fixtures/input_coordinator_lifecycle/msi_return_observation.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-contract.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-contract.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-contract.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-scenarios.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-branch-evidence.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-reviewed-ownership-evidence.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-prerequisite-root.json','tools/ymcc_sim/global/controller-coordinator-pipe/r3-source-equivalence.mjs','tools/ymcc_sim/global/controller-coordinator-pipe/r3-scenarios.json'],artifactInputs:[],blockedReason:'COORDINATOR_LIFECYCLE_PREREQUISITE_UNAVAILABLE: '+String(error?.message??error).slice(0,2048)};}return[{id:'controller.coordinator-lifecycle',lifecycleVersion:LIFECYCLE_VERSION,domain:'controller',title:'Actual complete native coordinator: start/stop/rollback, partial-start exceptions and request-stage storm refusal',kind:'node',path:MODULE+'/run.mjs',args:['--evidence-dir','{outDir}/coordinator'],timeoutMs:90000,profiles:['desktop','full'],scope:'behavioral-mock',...registration,resultFiles:['coordinator/result.json'],boundary:'Source-bound precompiled full native translation unit. Exact production settings IPC, lifecycle owner, start/stop/clear, fake child/event handles and explicit device/log/clock substitutions. No normal app Main, real SDK, driver, hardware, OS sleep or game consumption.'}];}
