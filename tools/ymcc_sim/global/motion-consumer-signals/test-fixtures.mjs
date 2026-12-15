import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
import {CONFIGURATIONS,EXPECTED_MUTATIONS,SOURCE_FINISH_FLAGS,needsCapabilityGrid} from './contracts.mjs';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');const digest=hash('source');
export const clone=value=>structuredClone(value);
function assertionReport(){return{status:'pass',checks:340255,consumerChecks:114970,reviewedResourceChecks:406,capabilityChecks:225285,groups:{'legacy-consumer':114560,'reviewed-resource':406,'default-extra':4,'unified-actual-pair':242,'unified-other':2372,'private-final-effect':7,'private-refusal':98,'private-other':739,'capability-grid':221826,'capability-prior-regression':1},unifiedBindingCoverage:{registeredRecipes:96,controllerPreferredWindowsBlocked:4,actualSelectedConsumers:242,checks:3458,privateSelectedBoardCases:7,completeMotionDomain:false,physicalAcceptance:false},failures:[],aliases:63,imuClasses:9,legacyAliases:181,legacyConsumerCases:168,reviewedResourceModels:19,legacyFeatureAvailable:true,new9FeatureAvailable:true,capabilityCoverage:{available:true,executions:36960},evidenceGenerationCoverage:{available:true,pureCases:14,sequenceSteps:12,emittedEvents:7},realDevicesAccessed:false,realSleepExecuted:false,fullBusExecuted:false};}
export function reportFixture(){
 const sourceAtFinish={sha256:digest,...Object.fromEntries(SOURCE_FINISH_FLAGS.map(name=>[name,true]))};const controls=count=>Array.from({length:count},(_,i)=>({name:'control-'+i,unchanged:true,beforeSha256:digest,currentSha256:digest}));
 const report={schema:'hc-model-motion-consumer-evidence-v4',status:'pass',mode:'candidate',consumerOnlyControl:false,source:{path:'native/main.cpp',sha256:digest},sourceAtFinish,oracleSha256:digest,generatedCppSha256:digest,sourceChecks:{evidenceWriterChecks:{ordinaryUint64Pair:true,powerUsesCurrentGeneration:true,bindingUsesAtomicActiveGeneration:true,noNonatomicSensorGeneration:true,powerAssignments:2,bindingAssignments:2},cacheBoundHasOnlyCatalogFind:true,legacyCacheNoResolutionOrIO:true,capabilityControlChecks:controls(26),legacySourceChecks:controls(10)},boundaries:{fullBusExecuted:false,realSleepExecuted:false,realDevicesAccessed:false},configurations:CONFIGURATIONS.map(name=>({name,accepted:true,exitCode:0,executableSha256:digest,compileCommand:['cl.exe',name==='Release'?'/O2':'/Od'],report:assertionReport()})),mutations:EXPECTED_MUTATIONS.map(name=>({name,detected:true,childExitCode:1,evidence:'unused-in-pure-schema',configurations:CONFIGURATIONS.map(configuration=>({name:configuration,exitCode:1,checks:needsCapabilityGrid(name)?340255:114970,failedAssertions:1,groups:['expected-fault']}))}))};
 const rows=n=>Array.from({length:n},()=>({}));const expected={hcCommit:'a250b19a4b7e29dac3b383f2d1ac517d1af43e4e',models:rows(10),identities:rows(63),legacyIdentities:rows(181),legacy:{cases:rows(215),sourceChecks:rows(77)},reviewed:rows(19),genericFallbackPolicy:{machineIdentityMutable:false,physicalAcceptance:false}};return{report,expected};
}
export function motionContractScratch(t){
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));
 t.after(remove);
 return root;
}
export function fileFixture(t){
 const root=motionContractScratch(t);
 const {report,expected}=reportFixture(),raw=path.join(root,'raw');fs.mkdirSync(raw);report.out=raw;
 function write(relative,content){const file=path.join(raw,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);return file;}
 const asJson=value=>JSON.stringify(value);
 report.oracleSha256=hash(asJson(expected));write('expectations.json',asJson(expected));report.generatedCppSha256=hash('generated');write('motion_consumer.cpp','generated');
 function configFiles(folder,config){const exe='binary-'+folder;config.executableSha256=hash(exe);config.compileCommand=['cl.exe',config.name==='Release'?'/O2':'/Od'];write(path.join(folder,'motion_consumer.exe'),exe);write(path.join(folder,'compile.log'),'compile completed');write(path.join(folder,'run.log'),asJson(config.report));}
 for(const config of report.configurations)configFiles(config.name,config);
 for(const mutation of report.mutations){
  const dir=path.join('mutants',mutation.name),childRelative=path.join(dir,'evidence'),childRoot=path.join(raw,childRelative),input=write(path.join(dir,'main.mutant.cpp'),'mutant-'+mutation.name);const generated='generated-'+mutation.name;
  const child={schema:report.schema,status:'fail',mode:'candidate',consumerOnlyControl:!needsCapabilityGrid(mutation.name),error:'Semantic failures in candidate',out:childRoot,source:{path:input,sha256:hash(fs.readFileSync(input))},oracleSha256:hash(asJson(expected)),generatedCppSha256:hash(generated),sourceAtFinish:{...report.sourceAtFinish,sha256:hash(fs.readFileSync(input))},configurations:CONFIGURATIONS.map(name=>{const value=assertionReport();value.status='fail';value.failures=[{group:'expected-fault',label:mutation.name}];if(!needsCapabilityGrid(mutation.name)){value.checks=114970;value.capabilityCoverage={skipped:true};}return{name,accepted:false,exitCode:1,report:value};})};
  mutation.evidence=childRoot;for(const config of child.configurations)configFiles(path.join(childRelative,config.name),config);
  write(path.join(childRelative,'expectations.json'),asJson(expected));write(path.join(childRelative,'motion_consumer.cpp'),generated);write(path.join(childRelative,'source-bindings.json'),asJson(child));write(path.join(dir,'runner.log'),'semantic failure confirmed');
 }
 write('source-bindings.json',asJson(report));return{root,raw,report,expected,write,hash,readChild(name){return JSON.parse(fs.readFileSync(path.join(raw,'mutants',name,'evidence/source-bindings.json'),'utf8'));},saveChild(name,value){write(path.join('mutants',name,'evidence/source-bindings.json'),asJson(value));}};
}
