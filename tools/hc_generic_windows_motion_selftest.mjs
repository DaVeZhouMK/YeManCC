import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {rebindGenericFixture,omitGenericFreshnessGuard} from './fixtures/hc_generic_windows/rebind.mjs';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),ws=path.resolve(repo,'../../..');
const self=fileURLToPath(import.meta.url),tools=path.dirname(self),temp=path.join(ws,'Temp');
const args=process.argv.slice(2),checkOnly=args[0]==='--wrapper-check';if(checkOnly)args.shift();
const allowed=['--smoke','--host-readiness','--skip-native-process','--drop-frame-proof','--ignore-native-publication','--skip-cpu-retirement','--charge-host-wait','--revoke-rollback','--generic-wrong-matrix','--generic-no-freshness','--generic-identity-smuggling'];
if(args.length>1||(args.length&&!allowed.includes(args[0])))throw Error('Unknown Generic Windows Motion arguments');
const generated=path.join(tools,'.generic-windows-motion-live-'+process.pid+'-'+randomBytes(8).toString('hex')+'.mjs');
for(const folder of [tools,temp])if(fs.realpathSync(folder).toLowerCase()!==folder.toLowerCase())throw Error('Redirected fixture path: '+folder);
let text=fs.readFileSync(path.join(repo,'tools/windows_native_owner_processing_selftest.mjs'),'utf8');text=text.replace("import{extract}from'./fixtures/", "import {rebindGenericFixture,omitGenericFreshnessGuard} from './fixtures/hc_generic_windows/rebind.mjs';\nimport{extract}from'./fixtures/");text=text.replace('WindowsNativeOwnerProcessing-20261018','GenericWindowsMotion-20261018');text=text.replace("freeze(fileURLToPath(import.meta.url));","fs.copyFileSync(fileURLToPath(import.meta.url),path.join(out,'generated-runner.mjs'),fs.constants.COPYFILE_EXCL);freeze(path.join(out,'generated-runner.mjs'));freeze("+JSON.stringify(self)+");freeze(path.join(repo,'tools/fixtures/hc_generic_windows/rebind.mjs'));freeze(path.join(repo,'tools/fixtures/hc_generic_windows/cases.inc')); ");
const mark=' const prior=JSON.parse(freeze(path.join(snapshot,\'RESULT.json\')).toString(\'utf8\')),tail=base.slice(base.indexOf(\'namespace candidate {\'));';if(!text.includes(mark))throw Error('Retained candidate pin anchor');text=text.replace(mark," base=rebindGenericFixture(base,source,b=>bindings.push(b));\n"+mark);
const testAnchor=" test=test.replace('// @@INDEPENDENT_ALIAS_AND_AXES_ORACLE@@',oracleCode);";if(!text.includes(testAnchor))throw Error('Oracle source anchor');const generic=JSON.parse(fs.readFileSync(path.join(ws,'Mainline/Deliverables/HC-Gyro-20261018-069983c4/FULL-CATALOG-LEDGER.json'),'utf8')).rows.filter(x=>x.route==='generic-fallback');const oracle=generic.map(x=>{const asus=x.sourceClass.endsWith('ASUS.ASUS');return{dmi:{manufacturer:asus?'ASUSTEK COMPUTER INC.':'UNLISTED MANUFACTURER',product:'GENERIC-NO-EXACT-MODEL',systemProduct:'',processor:'',systemVersion:''},expectedClass:x.sourceClass,expectedAxes:asus?[1,2,3,.1,.2,.9]:[1,3,2,.1,.9,.2]}});
if(process.env.YEMAN_GYRO_FIXTURE_ALL_APIS==='1'){const originals=[...oracle];oracle.length=0;for(const item of originals)for(const api of ['winrt','sensorapi'])oracle.push({...item,defaultApi:api});}
text=text.replace(testAnchor,` const genericOracle=${JSON.stringify(oracle)};test=test.replace('unsigned aliases=0,historicalRawReplays=0;', 'unsigned aliases=0,historicalRawReplays=0,genericSources=0,genericCommitted=0;');test=test.replace('{"models",coveredModels}', '{"models",coveredModels},{"genericClasses",genericSources},{"genericRoundtrips",genericCommitted}');test=test.replace(' unsigned sequence=0;', ' const json genericOracle=json::parse(R"GENERIC('+JSON.stringify(genericOracle)+')GENERIC");\\n unsigned sequence=0;');const ending=' candidate::closeNative();candidate::inputCaptureWindowsProcessingRetire(false);if(candidate::g_gm&&candidate::g_gm!=&candidate::mockGamepadHandle)';if(test.split(ending).length!==2)throw Error('Final generic case anchor');test=test.replace(ending,fs.readFileSync(path.join(repo,'tools/fixtures/hc_generic_windows/cases.inc'),'utf8').replace('  unsigned genericSources=0,genericCommitted=0;','')+'\\n'+ending);\n`+testAnchor);
const headerMark=" const pending=['windows_source_stream.h'";if(!text.includes(headerMark))throw Error('Header copy anchor');text=text.replace(headerMark," if(fs.existsSync(path.join(repo,'native/hc_generic_motion_catalog.h')))fs.writeFileSync(path.join(out,'hc_generic_motion_catalog.h'),freeze(path.join(repo,'native/hc_generic_motion_catalog.h')));\n"+headerMark);
const control=args[0]||'';
if(['--generic-wrong-matrix','--generic-no-freshness','--generic-identity-smuggling'].includes(control)){
 text=text.replace("'--revoke-rollback'].includes(control)","'--revoke-rollback','--generic-wrong-matrix','--generic-no-freshness','--generic-identity-smuggling'].includes(control)");
 const mutationAnchor=" const dll=path.join(repo,'deps/hc-runtime-upstream/HC-CANDIDATE-0.32.4.0-06c0b954-20260902/GamepadMotion.dll');";
 const mutationCode=` if(control==='--generic-wrong-matrix'){const p=path.join(out,'hc_generic_motion_catalog.h'),code=fs.readFileSync(p,'utf8');fs.writeFileSync(p,code.replaceAll(':gyro:x-z-y',':gyro:x-y-z').replaceAll(':accel:x-z-y',':accel:x-y-z'));}
 if(control==='--generic-no-freshness'||control==='--generic-identity-smuggling'){const p=path.join(out,'combined.cpp');let code=fs.readFileSync(p,'utf8');const name=control==='--generic-no-freshness'?'inputCaptureWindowsProcessingAdopt':'inputCaptureGenericHcMotionRecipe';const body=extract(code.slice(code.indexOf('namespace candidate {')),name);let changed=body.code;if(control==='--generic-no-freshness'){changed=omitGenericFreshnessGuard(changed);}else{const start=changed.indexOf('    if(!identity.attempted'),end=changed.indexOf('    MachineIdentity resolved=',start);if(start<0||end<start)throw Error('Identity control');changed=changed.slice(0,start)+changed.slice(end);}const at=code.indexOf('namespace candidate {');code=code.slice(0,at)+code.slice(at).replace(body.code,changed);fs.writeFileSync(p,code);}
`;
 if(text.split(mutationAnchor).length!==2)throw Error('Generic mutation boundary');text=text.replace(mutationAnchor,mutationCode+mutationAnchor);
}
const env={...process.env,TEMP:temp,TMP:temp,TMPDIR:temp,NODE_DISABLE_COMPILE_CACHE:'1'};
for(const key of Object.keys(env))if(/^(NODE_OPTIONS|NODE_V8_COVERAGE|NODE_COMPILE_CACHE)$/i.test(key))delete env[key];
// Keep the wrapper beside its relative imports only for the child lifetime.
fs.writeFileSync(generated,text,{flag:'wx'});
const owned=fs.lstatSync(generated);
try{
 const r=spawnSync(process.execPath,checkOnly?['--check',generated]:[generated,...args],{cwd:repo,env,windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:8e6});
 if(r.stdout)process.stdout.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr);if(r.error)console.error(r.error);process.exitCode=r.status??1;
}finally{
 const file=fs.lstatSync(generated);
 if(!file.isFile()||file.isSymbolicLink()||file.dev!==owned.dev||file.ino!==owned.ino||!fs.readFileSync(generated).equals(Buffer.from(text)))throw Error('Generated wrapper changed; refusing cleanup');
 fs.unlinkSync(generated);
}
if(checkOnly&&process.exitCode===0)console.log('PASS: generated wrapper syntax verified; temporary entry removed; no Native run');
