import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {parseArgs,verifyReport,verifyExecution,runDisplayFeed,displayFeedJobEnvironment} from './run.mjs';import {getMonitorDisplayFeedAdapters,REPO,CASE_ID} from './adapter.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
const spec=JSON.parse(fs.readFileSync(new URL('./spec.json',import.meta.url),'utf8')),report=()=>({suite:spec.suite,passed:spec.expectedNames.length,cases:[...spec.expectedNames],scope:spec.originalScope}),raw=()=>({exitCode:0,signal:null,error:null,stdout:JSON.stringify(report()),stderr:'',report:report(),boundary:{exitCode:0,denied:[],networkAttempts:0,compilerProcesses:1,builds:[{outputs:1}],outputRedirects:2}});
function negative(fault){return{...raw(),exitCode:1,stdout:'',report:null,stderr:'AssertionError [ERR_ASSERTION]: Values are not equal\n    at file:///private/tools/'+path.basename(spec.script)+':'+fault.originalLine+':9 {\n  actual: '+fault.expectedActual+',\n  expected: '+fault.expectedExpected+',\n}',boundary:{...raw().boundary,exitCode:1}};}
test('descriptor selects only the original pure consumers and six pinned tools',()=>{const[a]=getMonitorDisplayFeedAdapters();assert.equal(a.id,CASE_ID);assert.equal(a.artifactInputs.length,6);for(const file of[spec.script,...spec.buildInputs,spec.observer])assert(a.evidenceInputs.includes(file));assert(!a.evidenceInputs.some(file=>file.includes('native/main.cpp')||file.includes('fan_api_response_contract_selftest')));assert.deepEqual(a.resultFiles,['display-feed/result.json']);});
test('exact registered case report and matching stdout reach the endpoint',()=>{assert.equal(verifyExecution(raw(),spec).checks,spec.expectedNames.length);});
test('missing, duplicate, reordered or truncated scenarios cannot pass',()=>{for(const cases of[spec.expectedNames.slice(1),[...spec.expectedNames.slice(0,-1),spec.expectedNames[0]],[...spec.expectedNames].reverse()])assert.throws(()=>verifyReport({...report(),cases},spec));assert.throws(()=>verifyReport({...report(),passed:spec.expectedNames.length-1},spec));});
test('wrong scope, unknown fields and borrowed or duplicate stdout reports are refused',()=>{assert.throws(()=>verifyReport({...report(),scope:'physical'},spec));assert.throws(()=>verifyReport({...report(),hardware:true},spec));for(const stdout of['',JSON.stringify(report())+'\n'+JSON.stringify(report()),JSON.stringify({...report(),passed:spec.expectedNames.length-1})])assert.throws(()=>verifyExecution({...raw(),stdout},spec));});
test('each source fault needs its exact original assertion line and values without a report',()=>{for(const fault of spec.faults){assert.equal(verifyExecution(negative(fault),spec,{fault}).fault,fault.id);for(const patch of[{report:report()},{exitCode:0},{stderr:'Error: compiler failed'},{stderr:negative(fault).stderr.replace(':'+fault.originalLine+':',':999:')},{stderr:negative(fault).stderr.replace('actual: '+fault.expectedActual,'actual: 9')}])assert.throws(()=>verifyExecution({...negative(fault),...patch},spec,{fault}));}});
test('timeout, signal, absent boundary or denied IO invalidates a valid-looking report',()=>{for(const patch of[{error:'ETIMEDOUT'},{signal:'SIGTERM'},{boundary:null},{boundary:{...raw().boundary,denied:['outside']}},{boundary:{...raw().boundary,networkAttempts:1}},{boundary:{...raw().boundary,compilerProcesses:0}}])assert.throws(()=>verifyExecution({...raw(),...patch},spec));});
test('only one observed compile and matching natural process exit are accepted',()=>{for(const boundary of[{...raw().boundary,exitCode:1},{...raw().boundary,builds:[]},{...raw().boundary,builds:[{outputs:2}]},{...raw().boundary,outputRedirects:0}])assert.throws(()=>verifyExecution({...raw(),boundary},spec));});
test('CLI and direct runner reject evidence outside the G workspace and redirected output',async t=>{
 const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));t.after(remove);
 const fresh=path.join(root,'fresh'),outside='D:/never-create-'+path.basename(root);
 assert.equal(parseArgs(['--evidence-dir',fresh]).root,fresh);
 for(const args of [[],['--evidence-dir','relative'],['--evidence-dir',REPO],['--bad',fresh],['--evidence-dir',fresh,'extra'],['--evidence-dir',root]])assert.throws(()=>parseArgs(args));
 assert.throws(()=>parseArgs(['--evidence-dir',outside]),/inside G:/);
 await assert.rejects(runDisplayFeed(outside),/inside G:/);
 const target=path.join(root,'target'),alias=path.join(root,'alias');fs.mkdirSync(target);fs.symlinkSync(target,alias,'junction');
 const identity=fs.lstatSync(alias,{bigint:true});
 try{
  const redirected=path.join(alias,'fresh');
  assert.throws(()=>parseArgs(['--evidence-dir',redirected]),/ordinary directories/);
  await assert.rejects(runDisplayFeed(redirected),/ordinary directories/);
  assert.deepEqual(fs.readdirSync(target),[]);
 }finally{
  displayOwnerDirectory(path.dirname(alias));
  const current=fs.lstatSync(alias,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);
  assert.equal(path.relative(target,fs.realpathSync.native(alias)),'');fs.unlinkSync(alias);
 }
 const env=displayFeedJobEnvironment(root,{Tmp:'D:/foreign',TMPDIR:'C:/foreign',NODE_V8_COVERAGE:'C:/coverage',Node_Compile_Cache:'D:/cache',Node_Path:'C:/modules',PSModuleAnalysisCachePath:'C:/ps-cache'});
 for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])assert.equal(env[key],root);
 assert.equal(env.NODE_DISABLE_COMPILE_CACHE,'1');assert.equal(env.PSModuleAnalysisCachePath,path.join(root,'ps-module-analysis-cache'));
 assert(!Object.keys(env).some(key=>['NODE_OPTIONS','NODE_PATH','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'].includes(key.toUpperCase())));
});
