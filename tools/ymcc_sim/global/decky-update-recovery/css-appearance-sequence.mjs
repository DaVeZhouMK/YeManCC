/** Original CSS block copied from current run.mjs; assertions and order retained. */
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {spawnSync as actualSpawnSync} from 'node:child_process';
import {observeOnlyHarness,validateObserveOnlyFailure} from './observe-only-negative.mjs';
import {ownedToolDeclaration} from '../decky-persistent-lifecycle/owned-adapter.mjs';
import {verifyResourceFixtureTools,RESOURCE_FIXTURE_AUTHORITY_SOURCES} from './resource-fixture-tools.mjs';
import {verifyPackageFixtureTools,PACKAGE_FIXTURE_AUTHORITY_SOURCES} from './package-fixture-tools.mjs';
import {BUNDLED_AUTHORITY_SOURCES} from '../bundled-node-tool-authority.mjs';
export const CSS_BLOCK_PROVENANCE=Object.freeze({"runnerSha256":"fa8e2b697e27fff0e134bee67e204f9db5d0cf22f992363c79d3372bf743c135","blockSha256":"46464989e72186047d3de47075806e4d822a272eee7e3b1ade552ba188061604","begin":41626,"end":50315});
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const need=(ok,why)=>{if(!ok)throw Error('CSS_APPEARANCE_SEQUENCE_'+why);};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\ufeff/,''));
const key=file=>path.resolve(file).toLowerCase();
const inRoot=(root,file)=>{const r=path.relative(root,file);return r!==''&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
const seed=["tools/ymcc_sim/global/decky-update-recovery/run.mjs","tools/ymcc_sim/global/decky-update-recovery/observe-only-negative.mjs","tools/ymcc_sim/global/decky-update-recovery/appearance-library-fixture.ps1","tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/index.mjs","tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json","tools/ymcc_sim/global/decky-persistent-lifecycle/owned-adapter.mjs","tools/ymcc_sim/global/decky-persistent-lifecycle/owned-tools.json","tools/decky_package_maintenance_selftest.ps1","native/main.cpp","deps/json/json.hpp","native/steam_cssloader_launch.h","native/steam_cssloader_guard.h","native/steam_cssloader_mode.h","native/steam_cssloader_legacy_links.h","src/bridge/steamAppearance.ts","src/bridge/yeman.ts","src/views/SteamView.vue","PowerControl/YeManSteam.vbs","PowerControl/steam-appearance.ps1","PowerControl/steam-appearance/preset.ps1","PowerControl/steam-appearance/idle.ps1","PowerControl/steam-appearance/resident.ps1","PowerControl/steam-appearance/manifest.json","tools/steam_appearance_automatic_refresh_selftest.ps1","tools/steam_startup_observation_selftest.ps1","tools/steam_startup_observation_extract.mjs","tools/steam_startup_observation_selftest.cpp","tools/steam_cssloader_use_selftest.ps1","tools/steam_cssloader_use_selftest.cpp","tools/steam_cssloader_resume_selftest.ps1","tools/steam_cssloader_resume_extract.mjs","tools/steam_cssloader_resume_selftest.cpp","tools/steam_cssloader_exit_selftest.ps1","tools/steam_cssloader_exit_extract.mjs","tools/steam_cssloader_exit_selftest.cpp","tools/steam_cssloader_manual_observation_selftest.ps1","tools/steam_cssloader_manual_observation_extract.mjs","tools/steam_cssloader_manual_observation_selftest.cpp","tools/steam_appearance_manual_observation_selftest.ps1","tools/steam_appearance_content_update.mjs","tools/steam_appearance_use_service_selftest.mjs","tools/steam_appearance_load_failure_selftest.ps1","tools/steam_appearance_render_plan_selftest.ps1","tools/steam_cssloader_legacy_links_selftest.ps1","tools/steam_cssloader_legacy_links_selftest.cpp","tools/steam_css_addon_retired_selftest.mjs"];
// Enumerate only the existing appearance manifest and literal repository closure.
// This is a read-only declaration; neither a directory tool grant nor execution.
export function getCssAppearanceInputs(repo){
 repo=path.resolve(repo);const manifest=read(path.join(repo,'PowerControl/steam-appearance/manifest.json'));need(Array.isArray(manifest.files)&&manifest.files.length<=512,'APPEARANCE_MANIFEST');
 const pack=manifest.files.map(row=>{need(typeof row.path==='string'&&!row.path.includes('\\')&&!row.path.includes(':')&&!row.path.startsWith('/')&&row.path.split('/').every(p=>p&&p!=='.'&&p!=='..'),'MANIFEST_PATH');return 'PowerControl/steam-appearance/themes/'+row.path;});
 const rows=[...new Set([...seed,...pack,...PACKAGE_FIXTURE_AUTHORITY_SOURCES,...RESOURCE_FIXTURE_AUTHORITY_SOURCES,...BUNDLED_AUTHORITY_SOURCES])],seen=new Set();
 // The appearance script names a live link, but the fixture supplies its own.
 const incidental=new Set(['PowerControl/steam-appearance/backend.path','.ymcc-source-snapshot/manifest.json'].map(relative=>key(path.join(repo,relative))));
 const add=file=>{if(!incidental.has(key(file))&&fs.existsSync(file)&&fs.statSync(file).isFile()){need(inRoot(repo,file),'SOURCE_ESCAPE:'+file);const relative=path.relative(repo,file).replaceAll('\\','/');if(!rows.includes(relative))rows.push(relative);}};
 for(let i=0;i<rows.length;i++){
  const file=path.join(repo,rows[i]);need(fs.existsSync(file)&&key(fs.realpathSync(file))===key(file)&&!fs.lstatSync(file).isSymbolicLink(),'SOURCE_IDENTITY:'+rows[i]);if(seen.has(key(file)))continue;seen.add(key(file));
  if(rows[i]==='tools/ymcc_sim/global/decky-update-recovery/run.mjs'||!/\.(?:mjs|js|ts|tsx|vue|h|hpp|cpp|ps1|psm1)$/.test(file))continue;const text=fs.readFileSync(file,'utf8');
  if(/\.(?:cpp|h|hpp)$/.test(file)&&rows[i]!=='native/main.cpp')for(const m of text.matchAll(/^\s*#include\s+["<]([^">\r\n]+)[">]/gm)){const candidate=[path.resolve(path.dirname(file),m[1]),path.join(repo,'native',m[1]),path.join(repo,'deps/json',m[1])].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());if(candidate)add(candidate);}
  if(/\.(?:mjs|js|ts|tsx|vue)$/.test(file)){
   for(const m of text.matchAll(/(?:from\s*|import\s*(?:\(\s*)?|require\(\s*|new URL\(\s*)['"]((?:\.|@\/)[^'"\r\n]+)['"]/g)){const target=m[1].startsWith('@/')?path.join(repo,'src',m[1].slice(2)):path.resolve(path.dirname(file),m[1]);const resolved=[target,...['.mjs','.js','.ts','.tsx','.vue','.json','/index.mjs','/index.ts'].map(ext=>target+ext)].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile());if(resolved)add(resolved);}
   for(const m of text.matchAll(/(?:path\.join\((?:root|repo),\s*|readFileSync\(\s*)['"]([^'"\r\n]+)['"]/g)){if(!path.isAbsolute(m[1]))add(path.resolve(repo,m[1]));}
  }
  if(/\.(?:ps1|psm1)$/.test(file))for(const m of text.matchAll(/Join-Path\s+\$PSScriptRoot\s+['"]([^'"]+)['"]/g))add(path.resolve(path.dirname(file),m[1]));
 }
 need(rows.length<=3072,'SOURCE_LIMIT');return rows;
}
// Path-list shaping only. Standalone callers still enter through the tool verifiers below.
export function collectCssAppearanceArtifactInputs(paths){
 const inputs=[...new Set(paths)];need(inputs.length<=3072,'TOOL_LIMIT');return inputs;
}
export function getCssAppearanceTools(repo){
 const owned=ownedToolDeclaration(repo);need(!owned.blockedReason,'OWNED_TOOL_AUTHORITY:'+owned.blockedReason);
 return {artifactInputs:collectCssAppearanceArtifactInputs([...owned.artifactInputs,...verifyPackageFixtureTools().files.map(r=>r.path),...verifyResourceFixtureTools().files.map(r=>r.path)])};
}
function readCssLifecyclePositive(dir,stage){
 const result=read(path.join(dir,'result.json'));
 need(result?.ok===true&&Number.isSafeInteger(result.checks)&&result.checks>0&&
  result.physicalSleep===false&&result.realSteamOperations===0&&result.realCssOperations===0,stage+'_POSITIVE');
 return result;
}
function readCssLifecycleNegative(dir,file,expectedAssertion,stage){
 const result=read(path.join(dir,file));
 need(result?.detected===true&&result.compiled===true&&result.exitCode===1&&
  result.expectedAssertion===expectedAssertion&&result.realSteamOperations===0&&result.realCssOperations===0,stage+'_NEGATIVE');
 return result;
}
export function runCssAppearanceSequence({repo,work,powershell,deadlineMs}){
 const root=repo,out=work,report={realSteamActions:0,userSettingsWrites:0,hardwareWrites:0},appearancePack=read(path.join(root,'PowerControl/steam-appearance/manifest.json')),stages=[];
 // Prepare the exact existing semantic mutation before any stage starts.
 const controller=fs.readFileSync(path.join(root,'PowerControl/steam-appearance.ps1'),'utf8');const reapply=/\$applied=Invoke-AppearanceControl '(?:Refresh|Reconcile)'/g;const reapplyAnchors=[...controller.matchAll(reapply)];if(reapplyAnchors.length!==1)throw Error('Review unique production automatic reapply operation');const mutated=controller.replace(reapply,"$applied=Invoke-AppearanceControl 'Status'");if(mutated===controller)throw Error('Actual automatic reapply mutation anchor missing');
 const spawnSync=(program,args,options,stage=null)=>{
  need([key(powershell),key(process.execPath)].includes(key(program)),'UNDECLARED_EXECUTABLE');
  need(Number.isSafeInteger(options.timeout)&&options.timeout>0&&options.timeout<=90000,'ORIGINAL_STAGE_BUDGET');
  const index=stages.length,started=Date.now(),id=String(index+1).padStart(2,'0'),localBudgetMs=options.timeout,remaining=deadlineMs-started,actualTimeoutMs=Math.min(localBudgetMs,remaining);
  need(Number.isSafeInteger(actualTimeoutMs)&&actualTimeoutMs>0,'SHARED_DEADLINE_BEFORE_STAGE');
  const dispatch={index,...(stage?{stage}:{}),program,args,dispatchAt:new Date(started).toISOString(),localBudgetMs,actualTimeoutMs};
  fs.writeFileSync(path.join(out,'process-'+id+'.dispatch.json'),JSON.stringify(dispatch,null,2),{flag:'wx'});
  const raw=actualSpawnSync(program,args,{...options,encoding:null,timeout:actualTimeoutMs,cwd:options.cwd||root});
  const stdout=path.join(out,'process-'+id+'.stdout.raw'),stderr=path.join(out,'process-'+id+'.stderr.raw');fs.writeFileSync(stdout,raw.stdout||Buffer.alloc(0));fs.writeFileSync(stderr,raw.stderr||Buffer.alloc(0));
  stages.push({index,...(stage?{stage}:{}),program,args,pid:raw.pid??null,startedAt:new Date(started).toISOString(),elapsedMs:Date.now()-started,localBudgetMs,actualTimeoutMs,exitObserved:raw.status!==null,status:raw.status,signal:raw.signal??null,error:raw.error?{code:raw.error.code,message:raw.error.message}:null,stdout:{path:stdout,sha256:hash(stdout)},stderr:{path:stderr,sha256:hash(stderr)}});
  fs.writeFileSync(path.join(out,'STAGES.json'),JSON.stringify(stages,null,2));
  need(!raw.error&&!raw.signal&&Date.now()<deadlineMs,'STAGE_TIMEOUT_OR_PROCESS_ERROR');return {...raw,stdout:(raw.stdout||Buffer.alloc(0)).toString('utf8'),stderr:(raw.stderr||Buffer.alloc(0)).toString('utf8')};
 };
 fs.mkdirSync(out,{recursive:false});
 const automaticOut=path.join(out,'appearance-refresh');
 const automatic=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_appearance_automatic_refresh_selftest.ps1'),'-Out',automaticOut],{encoding:'utf8',windowsHide:true,timeout:45000});fs.writeFileSync(path.join(out,'appearance-refresh.log'),(automatic.stdout||'')+(automatic.stderr||''));if(automatic.status!==0)throw Error('Production automatic appearance Refresh failed');report.automaticAppearanceCases=JSON.parse(fs.readFileSync(path.join(automaticOut,'result.json'),'utf8').replace(/^\uFEFF/,'')).passed;
 const mutatedRoot=path.join(out,'appearance-observe-only-negative');for(const relative of ['preset.ps1','idle.ps1','resident.ps1','manifest.json',...appearancePack.files.map(row=>'themes/'+row.path)]){const source=path.join(root,'PowerControl/steam-appearance',relative),target=path.join(mutatedRoot,'steam-appearance',relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);}fs.writeFileSync(path.join(mutatedRoot,'steam-appearance.ps1'),mutated);
  const negativeHarness=path.join(out,'appearance-observe-only-harness.ps1'),negativeOut=path.join(out,'appearance-observe-only-result');fs.writeFileSync(negativeHarness,observeOnlyHarness());
  const negative=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',negativeHarness,'-taskTestSource',path.join(root,'tools/steam_appearance_automatic_refresh_selftest.ps1'),'-taskResultRoot',negativeOut,'-taskComponentRoot',mutatedRoot],{encoding:'utf8',windowsHide:true,timeout:45000},'observe-only');
  const negativeText=(negative.stdout||'')+(negative.stderr||'');fs.writeFileSync(path.join(out,'appearance-observe-only-negative.log'),negativeText);
  const negativeReceiptFile=path.join(negativeOut,'observe-only-business-failure.json');const observeProof=validateObserveOnlyFailure(negative,()=>fs.existsSync(negativeReceiptFile)?JSON.parse(fs.readFileSync(negativeReceiptFile,'utf8').replace(/^\uFEFF/,'')):null);
  const observeValidation={schemaVersion:1,status:'PASS',expectedRawStatus:'FAIL',proof:observeProof,sourceHashes:{[negativeReceiptFile]:hash(negativeReceiptFile),[negativeHarness]:hash(negativeHarness),[path.join(mutatedRoot,'steam-appearance.ps1')]:hash(path.join(mutatedRoot,'steam-appearance.ps1'))}};fs.writeFileSync(path.join(out,'appearance-observe-only-validation.json'),JSON.stringify(observeValidation,null,2)+'\n');report.automaticObserveOnlyRegressionDetected=true;report.automaticObserveOnlyRegression={...observeProof,raw:{path:negativeReceiptFile,sha256:hash(negativeReceiptFile)},originalSelftestAssertionsUnchanged:true};
 const nativeOut=path.join(out,'appearance-native'),native=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_startup_observation_selftest.ps1'),'-Out',nativeOut],{encoding:'utf8',windowsHide:true,timeout:45000});fs.writeFileSync(path.join(out,'appearance-native.log'),(native.stdout||'')+(native.stderr||''));if(native.status!==0)throw Error('Production CSS/native callbacks failed');report.nativeAppearanceCases=JSON.parse(fs.readFileSync(path.join(nativeOut,'result.json'),'utf8')).checks;
 const resumeOut=path.join(out,'appearance-resume'),resume=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_cssloader_resume_selftest.ps1'),'-Out',resumeOut],{encoding:'utf8',windowsHide:true,timeout:45000});fs.writeFileSync(path.join(out,'appearance-resume.log'),(resume.stdout||'')+(resume.stderr||''));if(resume.status!==0)throw Error('Production committed CSS resume failed');
 const readyReport=readCssLifecyclePositive(resumeOut,'READY');
 readCssLifecycleNegative(resumeOut,'negative-result.json','actual committed Ready admits one CSS-only event','READY_DISPATCH');
 readCssLifecycleNegative(resumeOut,'account-stale-result.json','resume invalidates old shared mode before any CSS ensure can apply','READY_ACCOUNT_STALE');
 report.cssResumeCases=readyReport.checks;
 const exitOut=path.join(out,'appearance-exit-recovery'),exitRun=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_cssloader_exit_selftest.ps1'),'-Out',exitOut],{encoding:'utf8',windowsHide:true,timeout:45000});fs.writeFileSync(path.join(out,'appearance-exit-recovery.log'),exitRun.stdout||'');if(exitRun.status!==0)throw Error('CSS abnormal exit recovery failed: '+exitRun.stderr);
 const exitReport=readCssLifecyclePositive(exitOut,'EXIT');
 need(exitReport.ownedInertProcesses===true&&Number.isSafeInteger(exitReport.ownedCreated)&&exitReport.ownedCreated>0&&
  exitReport.ownedClosed===exitReport.ownedCreated&&exitReport.ownedRemaining===0,'EXIT_OWNERSHIP');
 const exitNegative=readCssLifecycleNegative(exitOut,'negative-result.json','abnormal process HANDLE exit schedules bounded recovery','EXIT_DISPATCH');
 report.nativeAppearanceExit=exitReport;report.nativeAppearanceExitNegative=exitNegative;
 for(const [label,script] of [['manual-native','steam_cssloader_manual_observation_selftest.ps1'],['manual-read-only','steam_appearance_manual_observation_selftest.ps1']]){
  const destination=path.join(out,'appearance-'+label),execution=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools',script),'-Out',destination],{encoding:'utf8',windowsHide:true,timeout:90000});fs.writeFileSync(path.join(out,'appearance-'+label+'.log'),(execution.stdout||'')+(execution.stderr||''));if(execution.status!==0)throw Error('CSS '+label+' regression failed');report['css-'+label]=JSON.parse(fs.readFileSync(path.join(destination,'result.json'),'utf8').replace(/^\uFEFF/,'')).passed;
 }
 const manualServiceFile=path.join(out,'appearance-manual-service.json'),manualService=spawnSync(process.execPath,[path.join(root,'tools/steam_appearance_use_service_selftest.mjs'),manualServiceFile],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});fs.writeFileSync(path.join(out,'appearance-manual-service.log'),(manualService.stdout||'')+(manualService.stderr||''));if(manualService.status!==0)throw Error('CSS manual service regression failed');report.cssManualService=JSON.parse(fs.readFileSync(manualServiceFile,'utf8')).passed;
 const loadFailureOut=path.join(out,'appearance-module-load'),loadFailure=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_appearance_load_failure_selftest.ps1'),'-Out',loadFailureOut],{encoding:'utf8',windowsHide:true,timeout:60000});fs.writeFileSync(path.join(out,'appearance-module-load.log'),(loadFailure.stdout||'')+(loadFailure.stderr||''));if(loadFailure.status!==0)throw Error('Production appearance module load/error contract failed');report.cssModuleLoadCases=JSON.parse(fs.readFileSync(path.join(loadFailureOut,'result.json'),'utf8').replace(/^\uFEFF/,'')).passed;
 const plansOut=path.join(out,'appearance-plans'),plans=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_appearance_render_plan_selftest.ps1'),'-Out',plansOut],{encoding:'utf8',windowsHide:true,timeout:30000});fs.writeFileSync(path.join(out,'appearance-plans.log'),(plans.stdout||'')+(plans.stderr||''));if(plans.status!==0)throw Error('Production patch CSS render plans failed');report.cssRenderPlanCases=JSON.parse(fs.readFileSync(path.join(plansOut,'result.json'),'utf8').replace(/^\uFEFF/,'')).passed;
 const retiredOut=path.join(out,'css-links-'+crypto.randomBytes(3).toString('hex')),retired=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tools/steam_cssloader_legacy_links_selftest.ps1'),'-Out',retiredOut],{encoding:'utf8',windowsHide:true,timeout:30000});fs.writeFileSync(path.join(out,'appearance-retired-links.log'),(retired.stdout||'')+(retired.stderr||''));if(retired.status!==0)throw Error('CSS linked-preset retirement failed');report.retiredLinkCases=9;
 const retiredUi=spawnSync(process.execPath,[path.join(root,'tools/steam_css_addon_retired_selftest.mjs')],{encoding:'utf8',windowsHide:true,timeout:15000,cwd:root});fs.writeFileSync(path.join(out,'appearance-retired-ui.json'),retiredUi.stdout||'');if(retiredUi.status!==0)throw Error('CSS addon retired UI failed: '+retiredUi.stderr);report.retiredAddonCases=10;

 need(stages.length===12,'COMPLETE_ORIGINAL_12_STAGE_SEQUENCE');
 fs.writeFileSync(path.join(out,'CSS-REPORT.json'),JSON.stringify(report,null,2));
 return {report,stages,originalCssBlock:CSS_BLOCK_PROVENANCE};
}
