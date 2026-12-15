import {planEnabledMaintenance} from './lib/hc_active_integration_scope.mjs';
import {buildControllerConfigurationArtifacts} from './lib/hc_controller_configuration_catalog.mjs';
import {checkStoredModelMethodRegistry,planModelMethodChanges} from './lib/hc_model_method_consumption.mjs';
import {checkPerformanceMetadata} from './lib/hc_performance_metadata.mjs';
import {buildMotionArtifacts} from './lib/hc_motion_catalog.mjs';
// Read-only maintenance/upgrade planning. Never loads HC, edits policy or promotes a binary.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2),opt={};for(let i=0;i<args.length;i+=2){if(!['--out','--chains','--candidate-catalog','--controller-contract','--performance-metadata','--method-policy','--method-registry'].includes(args[i])||!args[i+1])throw Error('Usage --out evidence-directory [--chains manifest.json] [--candidate-catalog catalog.json]');opt[args[i].slice(2)]=path.resolve(args[i+1]);}if(!opt.out)throw Error('--out required');
const inside=(root,p)=>{const r=path.relative(root,p);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};if(inside(repo,opt.out))throw Error('MAINTENANCE_EVIDENCE_OUTSIDE_REPO_REQUIRED');fs.mkdirSync(opt.out,{recursive:true});
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'')),sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');const chainsPath=opt.chains??path.join(repo,'capabilities/EXECUTION-CHAINS.json'),catalogPath=path.join(repo,'capabilities/hc-device-catalog.json'),chains=read(chainsPath),catalog=read(catalogPath),errors=[],inputs=new Map([[chainsPath,sha(chainsPath)],[catalogPath,sha(catalogPath)]]);
const need=(ok,code)=>{if(!ok)errors.push(code);};need(chains.schemaVersion===1,'CHAINS_SCHEMA');need(typeof chains.goalComplete==='boolean','CHAINS_COMPLETION_STATE_REQUIRED');
const domains=new Map();for(const d of chains.domains??[]){need(typeof d.id==='string'&&!domains.has(d.id),'DUPLICATE_DOMAIN:'+d.id);domains.set(d.id,d);}need(['fan','lighting','battery','controller','oem-input','motion','performance','lifecycle-and-dependencies','remaining-model-methods'].every(id=>domains.has(id)),'REQUIRED_DOMAINS_MISSING');
const issues=new Map();for(const issue of chains.issues??[]){need(!issues.has(issue.id)&&domains.has(issue.domain),'INVALID_ISSUE:'+issue.id);issues.set(issue.id,issue);}
if(chains.goalComplete)need([...domains.values()].every(d=>d.status==='complete')&&[...issues.values()].every(i=>i.status==='closed'),'INCOMPLETE_CATALOG_CANNOT_CLAIM_COMPLETE');
for(const d of domains.values()){
 for(const ref of [...(d.consumers??[]),...(d.metadata??[]),...(d.currentConsumers??[])]){const p=path.resolve(repo,ref.file);if(!inside(repo,p)||!fs.existsSync(p)||!fs.statSync(p).isFile()){errors.push('CONSUMER_MISSING:'+d.id+':'+ref.file);continue;}inputs.set(p,sha(p));need(typeof ref.anchor==='string'&&ref.anchor.length>0&&fs.readFileSync(p,'utf8').includes(ref.anchor),'CONSUMER_ANCHOR_MISSING:'+d.id+':'+ref.file);}
 for(const id of d.remainingIssues??[])need(issues.has(id)&&issues.get(id).domain===d.id,'UNTRACKED_ROUTE_ISSUE:'+d.id+':'+id);
}
const methodPolicyPath=opt['method-policy']??path.join(repo,'capabilities/hc-model-method-policy.json'),methodRegistryPath=opt['method-registry']??path.join(repo,'capabilities/MODEL-METHOD-CONSUMPTION.json');
let methodPolicy=null,methodRegistry=null,methodSnapshot=null;
for(const p of [methodPolicyPath,methodRegistryPath])need(fs.existsSync(p),'METHOD_REQUIRED_MAINTENANCE_INPUT_MISSING:'+p);
if(fs.existsSync(methodPolicyPath)&&fs.existsSync(methodRegistryPath)){methodPolicy=read(methodPolicyPath);methodRegistry=read(methodRegistryPath);inputs.set(methodPolicyPath,sha(methodPolicyPath));inputs.set(methodRegistryPath,sha(methodRegistryPath));methodSnapshot=checkStoredModelMethodRegistry({catalog,policy:methodPolicy,registry:methodRegistry});errors.push(...methodSnapshot.errors);}
const methodModulePath=path.join(repo,'tools/lib/hc_model_method_consumption.mjs');need(fs.existsSync(methodModulePath),'METHOD_CONSUMPTION_MODULE_MISSING');if(fs.existsSync(methodModulePath))inputs.set(methodModulePath,sha(methodModulePath));
const lighting=catalog.domains?.lighting;need(lighting?.rows?.length===lighting?.registeredClasses&&lighting?.rows?.length>0,'LIGHTING_REGISTRATION_MISMATCH');
const battery=catalog.domains?.battery;need(battery?.rows?.length===battery?.registeredRules&&battery?.rows?.length>0,'BATTERY_REGISTRATION_MISMATCH');
const motion=catalog.domains?.motion;
try{
 const motionModulePath=path.join(repo,'tools/lib/hc_motion_catalog.mjs'),motionPolicyPath=path.join(repo,'capabilities/hc-motion-policy.json');
 inputs.set(motionModulePath,sha(motionModulePath));inputs.set(motionPolicyPath,sha(motionPolicyPath));
 const expectedMotion=buildMotionArtifacts({repo,catalog}).metadata;
 need(JSON.stringify(motion)===JSON.stringify(expectedMotion),'MOTION_REGISTRATION_MISMATCH');
 for(const table of expectedMotion.tables)for(const file of [table.file,...(table.sourceDependencies??[]).map(ref=>ref.file)]){const p=path.join(repo,file);inputs.set(p,sha(p));}
}catch(error){errors.push('MOTION_REGISTRATION_MISMATCH:'+String(error.message));}
const controllerInput=catalog.domains?.controller;
const controllerPolicyPath=path.join(repo,'capabilities/hc-controller-input-policy.json');
const controllerPolicy=read(controllerPolicyPath);inputs.set(controllerPolicyPath,sha(controllerPolicyPath));
const providers=controllerPolicy.providers;
need(Array.isArray(providers)&&providers.length>0&&controllerInput?.registeredInputProviders===providers.length&&
 controllerInput.rows?.length===providers.length&&controllerInput.sourceAliases===providers.flatMap(p=>p.sourceAliases).length&&
 providers.every((provider,i)=>{
  const row=controllerInput.rows[i];
  return row?.id===provider.id&&row.kind===provider.kind&&row.requiresConnectedMask===provider.requiresConnectedMask&&
   JSON.stringify(row.sourceAliases)===JSON.stringify(provider.sourceAliases);
 })&&controllerInput.frozenControllerSources?.length===29&&controllerInput.allControllerConsumersConnected===false,
 'CONTROLLER_INPUT_REGISTRATION_MISMATCH');
const performancePath=opt['performance-metadata']??path.join(repo,'capabilities/hc-performance-metadata.json');
const performanceMetadata=read(performancePath);inputs.set(performancePath,sha(performancePath));
errors.push(...checkPerformanceMetadata({metadata:performanceMetadata,catalog}));
const performanceCheckPath=path.join(repo,'tools/lib/hc_performance_metadata.mjs');inputs.set(performanceCheckPath,sha(performanceCheckPath));
const performanceFactsPath=path.join(repo,'capabilities/upstream/f2e58468/performance-source-facts.json');inputs.set(performanceFactsPath,sha(performanceFactsPath));
const controllerFeedback=catalog.domains?.controllerFeedback;
need(controllerFeedback?.registeredProviders===3&&controllerFeedback.rows?.length===3&&controllerFeedback.rows[2].kind==='Neptune'&&controllerFeedback.rows[2].gameOnly===true&&controllerFeedback.gameOutputCallbackBound===false&&controllerFeedback.allControllerFeedbackConnected===false&&controllerFeedback.physicalAcceptance===false,'CONTROLLER_FEEDBACK_SCOPE_OR_REGISTRATION_MISMATCH');
need(controllerFeedback?.hostRawOutputObservationBound===true&&controllerFeedback.hostClassicMotorDecodeConnected===true&&controllerFeedback.nativeMotorReceiptConnected===true&&controllerFeedback.gameFeedbackForwardingProven===false&&controllerFeedback.gameMotorReceiptProfiles?.length===3&&controllerFeedback.gameMotorReceiptProfiles[0].profileIdentity==='dualsense-edge'&&controllerFeedback.gameMotorReceiptProfiles[0].nativeReceiptOnly===true&&controllerFeedback.gameMotorReceiptProfiles[1].profileIdentity==='steam-deck-composite'&&controllerFeedback.gameMotorReceiptProfiles[1].token===2&&controllerFeedback.gameMotorReceiptProfiles[1].physicalAcceptance===false&&controllerFeedback.gameMotorReceiptProfiles[2].profileIdentity==='xbox-elite-v2'&&controllerFeedback.gameMotorReceiptProfiles[2].token===3&&controllerFeedback.gameMotorReceiptProfiles[2].physicalAcceptance===false,'CONTROLLER_GAME_MOTOR_RECEIPT_SCOPE_MISMATCH');
// Verify actual generated configuration data and register its source/provider/consumer inputs for upgrade planning.
try{
 const modulePath=path.join(repo,'tools/lib/hc_controller_configuration_catalog.mjs'),policyPath=path.join(repo,'capabilities/hc-controller-configuration-policy.json');
 inputs.set(modulePath,sha(modulePath));inputs.set(policyPath,sha(policyPath));
 const configuration=buildControllerConfigurationArtifacts({repo,catalog});need(JSON.stringify(catalog.domains?.controllerConfiguration)===JSON.stringify(configuration.metadata),'CONTROLLER_CONFIGURATION_METADATA_STALE');
 for(const [file,expected]of Object.entries(configuration.artifacts)){const p=path.join(repo,file);need(fs.existsSync(p)&&fs.readFileSync(p,'utf8')===expected,'CONTROLLER_CONFIGURATION_GENERATED_STALE:'+file);if(fs.existsSync(p))inputs.set(p,sha(p));}
 for(const file of [configuration.metadata.provider.file,'capabilities/HcControllerConfigurationCapabilityCatalog.h','native/msi_native_rear_keyboard_runtime.h','native/msi_native_rear_keyboard.h','native/msi_rear_sd_preparation_receipt.h',...configuration.metadata.sources.map(r=>'deps/handheldcompanion-runtime/source/'+r.file)]){const p=path.join(repo,file);need(fs.existsSync(p),'CONTROLLER_CONFIGURATION_INPUT_MISSING:'+file);if(fs.existsSync(p))inputs.set(p,sha(p));}
}catch(error){errors.push(String(error.message));}
const controllerMotion=catalog.domains?.controllerMotion;
need(controllerMotion?.registeredProtocols===2&&controllerMotion.registeredModelBindings===4&&controllerMotion.rows?.length===4&&controllerMotion.allControllerMotionConnected===false,'CONTROLLER_MOTION_REGISTRATION_MISMATCH');
if(controllerMotion?.protocolSource){const p=path.join(repo,controllerMotion.protocolSource.file);need(fs.existsSync(p)&&sha(p)===controllerMotion.protocolSource.sha256,'CONTROLLER_MOTION_PROTOCOL_PROOF');if(fs.existsSync(p))inputs.set(p,sha(p));}
const controllerContractPath=opt['controller-contract']??path.join(repo,'capabilities/CONTROLLER-CONSUMPTION.json');
const controller=read(controllerContractPath);inputs.set(controllerContractPath,sha(controllerContractPath));
need(controller.schemaVersion===1&&controller.goalComplete===false&&['physical-source','buttons-axes-backbuttons','controller-motion-calibration','game-feedback-and-physical-actuators','virtual-submission','physical-visibility-return'].every(id=>controller.stages?.some(s=>s.id===id)),'CONTROLLER_CONSUMPTION_STAGES_MISSING');
for(const stage of controller.stages??[])for(const ref of stage.consumers??[]){const p=path.resolve(repo,ref.file);const valid=inside(repo,p)&&fs.existsSync(p)&&typeof ref.anchor==='string'&&fs.readFileSync(p,'utf8').includes(ref.anchor);need(valid,'CONTROLLER_CONSUMER_MISSING:'+stage.id+':'+ref.file);if(valid)inputs.set(p,sha(p));}
const controllerInventory=controller.sourceInventory;
const controllerIndexPath=path.join(repo,'deps/handheldcompanion-runtime/source-files.sha256');
const controllerIndex=fs.readFileSync(controllerIndexPath,'utf8');inputs.set(controllerIndexPath,sha(controllerIndexPath));
need(controllerInventory?.sourceIndexSha256===sha(controllerIndexPath),'CONTROLLER_SOURCE_INDEX_PROOF_MISMATCH');
const frozenControllers=new Map(controllerIndex.split(/\r?\n/).map(line=>line.match(/^([a-fA-F0-9]{64})\s+(Controllers\/.+\.cs)$/)).filter(Boolean).map(match=>[match[2],match[1].toLowerCase()]));
need(controllerInventory?.fileCount===29&&controllerInventory.files?.length===frozenControllers.size&&new Set(controllerInventory.files?.map(f=>f.file)).size===frozenControllers.size,'CONTROLLER_SOURCE_INVENTORY_INCOMPLETE');
for(const row of controllerInventory?.files??[]){const file=path.resolve(repo,'deps/handheldcompanion-runtime/source',row.file);const valid=inside(path.join(repo,'deps/handheldcompanion-runtime/source/Controllers'),file)&&frozenControllers.get(row.file)===row.sha256&&fs.existsSync(file)&&sha(file)===row.sha256;need(valid,'CONTROLLER_FROZEN_SOURCE_MISMATCH:'+row.file);if(valid)inputs.set(file,sha(file));}
const currentIds=new Set(catalog.devices.map(d=>d.deviceId));for(const r of lighting?.rows??[])need(currentIds.has(r.deviceId),'LIGHTING_UNREGISTERED_DEVICE:'+r.deviceId);
for(const row of catalog.sourceFiles){const p=path.join(repo,'deps/handheldcompanion-runtime/source/Devices',row.file);need(fs.existsSync(p)&&sha(p)===row.sha256,'FROZEN_INPUT_CHANGED:'+row.file);if(fs.existsSync(p))inputs.set(p,sha(p));}
const changes=[];const affected=new Set();let candidate=null;
if(opt['candidate-catalog']){
 const candidatePath=opt['candidate-catalog'];candidate=read(candidatePath);inputs.set(candidatePath,sha(candidatePath));need(candidate.schemaVersion===1&&Array.isArray(candidate.devices),'CANDIDATE_SCHEMA');
 const proposed=new Map();const aliases=new Map();for(const d of candidate.devices??[]){need(typeof d.deviceId==='string'&&!proposed.has(d.deviceId),'CANDIDATE_DUPLICATE_DEVICE:'+d.deviceId);proposed.set(d.deviceId,d);for(const a of d.aliases??[]){need(!aliases.has(a)||aliases.get(a)===d.deviceId,'CANDIDATE_ALIAS_CONFLICT:'+a);aliases.set(a,d.deviceId);}}
 const before=new Map(catalog.devices.map(d=>[d.deviceId,d]));for(const id of new Set([...before.keys(),...proposed.keys()])){const a=before.get(id),b=proposed.get(id);if(!a||!b){changes.push({deviceId:id,change:a?'removed-device':'added-device'});for(const d of domains.keys())affected.add(d);continue;}for(const field of ['aliases','sourceSha256','methods','declared','parameters','inheritance'])if(JSON.stringify(a[field])!==JSON.stringify(b[field])){changes.push({deviceId:id,field,change:'source-or-contract-difference'});for(const d of domains.keys())affected.add(d);}}
 for(const domain of new Set([...Object.keys(catalog.domains??{}),...Object.keys(candidate.domains??{})]))if(JSON.stringify(catalog.domains?.[domain])!==JSON.stringify(candidate.domains?.[domain])){changes.push({domain,change:'operation-policy-or-provider-difference'});affected.add(['controllerMotion','controllerFeedback','controllerConfiguration'].includes(domain)?'controller':domains.has(domain)?domain:'remaining-model-methods');}
 if(catalog.runtimeAliasSource?.sha256!==candidate.runtimeAliasSource?.sha256||catalog.sourceBaseline!==candidate.sourceBaseline){changes.push({change:'lineage-difference'});affected.add('lifecycle-and-dependencies');}
}
let methodUpgradePlan=null;if(candidate&&methodPolicy){try{methodUpgradePlan=planModelMethodChanges({before:catalog,candidate,policy:methodPolicy});for(const id of methodUpgradePlan.affectedDomains)affected.add(id);}catch(error){errors.push(String(error.message));}}
let enabledPlan={requiredExistingConsumerTests:[],requiredAdditionalConsumerChecks:[],scopeDisposition:null};
try{
 const scopePath=path.join(repo,'capabilities/ACTIVE-INTEGRATION-SCOPE.json'),decisionsPath=path.join(repo,'capabilities/USER-SCOPE-DECISIONS.json'),modulePath=path.join(repo,'tools/lib/hc_active_integration_scope.mjs');
 for(const file of [scopePath,decisionsPath,modulePath])inputs.set(file,sha(file));
 enabledPlan=planEnabledMaintenance({scope:read(scopePath),decisions:read(decisionsPath),domains:[...domains.values()],affectedDomains:[...affected]});
}catch(error){errors.push(String(error.message));}
const tests=enabledPlan.requiredExistingConsumerTests;
const additionalConsumerChecks=enabledPlan.requiredAdditionalConsumerChecks;
const result={schemaVersion:1,status:errors.length?'FAIL':'PASS',goalComplete:chains.goalComplete&&errors.length===0,hardwareIo:false,hcAssemblyLoaded:false,sourceOrPolicyModified:false,errors,domains:chains.domains.map(d=>({id:d.id,status:d.status,priority:d.priority,consumerReferences:d.consumers?.length??0,remainingIssues:d.remainingIssues??[]})),routeIssues:[...issues.values()],sourceInputs:[...inputs].map(([file,sha256])=>({path:path.relative(repo,file).replaceAll('\\','/'),sha256})),modelMethodClassification:methodSnapshot,methodUpgradePlan,upgradePlan:{candidateProvided:!!candidate,candidateIsUnverifiedInput:!!candidate,changes,affectedDomains:[...affected],requiredExistingConsumerTests:tests,requiredAdditionalConsumerChecks:additionalConsumerChecks,scopeDisposition:enabledPlan.scopeDisposition,steps:['Review source/binary lineage and frozen input differences','Generate candidate mappings in an isolated directory','Review changed registrations/providers/dependencies and resolve route issues','Execute actual positive and negative consumers; preserve before failures','Bind source + DLL/PDB/payload identities to evidence','Use normal approved build/export; field acceptance remains version-specific'],automaticBinaryReplacement:false},performanceBoundary:'local selector/dispatch timings do not establish whole-process CPU savings'};
for(const [p,h]of inputs)if(sha(p)!==h)throw Error('MAINTENANCE_INPUT_CHANGED_DURING_REVIEW');fs.writeFileSync(path.join(opt.out,'result.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({status:result.status,errors,domains:domains.size,routeIssues:issues.size,candidateDifferences:changes.length,goalComplete:false,hardwareIo:false}));if(errors.length)process.exitCode=1;
