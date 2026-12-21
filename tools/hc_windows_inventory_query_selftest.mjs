import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';import {closeBrace} from './fixtures/hc_remaining_model_capabilities/expectations.mjs';import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const runner=fileURLToPath(import.meta.url),repo=path.resolve(path.dirname(runner),'..'),ws=path.resolve(repo,'../../..');
const args=process.argv.slice(2);
const outputIndex=args.indexOf('--out');
let requested;
if(outputIndex!==-1){
 requested=args[outputIndex+1];
 if(!requested||requested.startsWith('--'))throw Error('Missing evidence directory');
 args.splice(outputIndex,2);
}
const control=args[0]??'';
if(!['','--ignore-cache-owner','--ignore-query-scope','--stale-export'].includes(control)||args.length>1)throw Error('Unknown control');
await withMotionOutput(ws,requested,async(out,retained)=>{
const sha=b=>createHash('sha256').update(b).digest('hex'),inputs=[],bindings=[],freeze=p=>{const b=fs.readFileSync(p);inputs.push({path:p,sha256:sha(b)});return b;};const result={schema:1,status:'running',control,configurations:[],sourceBindings:bindings,newProductDlls:[],hardwareIo:false,normalAppStarted:false};const save=()=>fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(result,null,2)+'\n');save();
try{
 const source=freeze(path.join(repo,'native/main.cpp')).toString('utf8');if(retained)fs.writeFileSync(path.join(out,'main.cpp.snapshot'),source,{flag:'wx'});
 let base=freeze(path.join(repo,'tools/fixtures/hc_windows_inventory/harness.cpp')).toString('utf8').replace('int main(','int inventoryBaselineMain(');
 const meta='static InputCaptureSensorMeta inputCaptureSensorMetaSnapshot(){return fixtureMeta;}';if(!base.includes(meta))throw Error('Boundary metadata hook');base=base.replace(meta,'static std::function<void()> fixtureMetaHook;\nstatic InputCaptureSensorMeta inputCaptureSensorMetaSnapshot(){if(fixtureMetaHook)fixtureMetaHook();return fixtureMeta;}');
 let fixture=freeze(path.join(repo,'tools/fixtures/hc_windows_inventory_query/harness.cpp')).toString('utf8');
 const types=source.match(/^struct WindowsInventoryPermit \{[\s\S]*?^static .* g_windowsSensorInventory;$/m)?.[0];
 if(!types)throw Error('Inventory cache owner');
 bindings.push({symbol:'WindowsInventoryPermit:cache',sha256:sha(types)});
 base=base.replace('// @@INVENTORY_TYPES@@',()=>types)
  .replace('// @@CACHED_STATUS@@','// @@TICKET_FUNCTION@@\n// @@QUERY_FUNCTION@@');
 fixture=fixture.replace('// @@TICKET_FUNCTION@@','').replace('// @@QUERY_FUNCTION@@','')
  .replace('struct Machine {std::string deviceClass="fixture-model";};static Machine g_machineIdentity;','');
 for(const [marker,name]of [['PROVIDER','inputCaptureSensorProviderKey'],['JSON','inputCaptureWindowsInventoryJson'],['OBSERVE','inputCaptureObserveWindowsInventory'],['SCHEDULE','inputCaptureScheduleWindowsInventory']]){const entry=extract(source,name);bindings.push({...entry,code:undefined});base=base.replace('// @@'+marker+'_FUNCTION@@',entry.code);}
 const actor=extract(source,'inputCaptureSensorThreadProc'),start=actor.code.indexOf('if(!shutdown && !inputCaptureSensorStopRequested())',actor.code.indexOf('// Metadata census runs after')),open=actor.code.indexOf('{',start),end=closeBrace(actor.code,open)+1;const tail=actor.code.slice(start,end);if(start<0||open<0||end<=open||!actor.code.slice(0,start).includes('g_sensorThreadMailbox.complete(ticket,success);'))throw Error('Actor acknowledgement placement');bindings.push({symbol:'inputCaptureSensorThreadProc:inventoryTail',sha256:sha(tail)});base=base.replace('// @@ACTOR_TAIL@@',tail);fixture=fixture.replace('// @@BASE_FIXTURE@@',base);
 for(const [marker,name]of [['TICKET','inputCaptureWindowsInventoryTicket'],['QUERY','inputCaptureWindowsSensorStatus'],['EXPORT','exportWindowsSensorEvidence']]){const entry=extract(source,name);bindings.push({...entry,code:undefined});let code=entry.code;
  if(control==='--ignore-query-scope'&&marker==='QUERY'){const re=/const bool stable=sameScope\(initial,final\)&&ymcc::windows_motion::current\(initial.binding\)&&\s*ymcc::windows_motion::current\(final.binding\);/;if(!re.test(code))throw Error('Query scope mutation anchor');code=code.replace(re,'const bool stable=true;');}
  if(control==='--stale-export'&&marker==='EXPORT'){if(!code.includes('return {};'))throw Error('Export mutation anchor');code=code.replace('return {};','return yemancc_data_dir()+L"\\\\windows-sensor-evidence.json";');}
  fixture=fixture.replace('// @@'+marker+'_FUNCTION@@',code);
 }
 const anchors=[['IPC',/ipc_on\("gyro\.windowsSensors\.get",\s*\[\]\(const json&\)\s*->\s*json\s*\{\s*return inputCaptureWindowsSensorStatus\(\);\s*\}\);/],['PACKAGE',/const auto windowsSensorEvidence=exportWindowsSensorEvidence\(\);\s*if\(!windowsSensorEvidence\.empty\(\)\)addFile\(windowsSensorEvidence\);\s*else availability\["files"\]\.push_back\(\{\{"name","windows-sensor-evidence\.json"\},\{"present",false\},\s*\{"missingReason","current-windows-sensor-snapshot-not-saved"\}\}\);/],['MANIFEST',/manifest << "windowsSensorEvidence=windows-sensor-evidence\.json;readOnly=true;metadataAndExplicitRawProbeEvidence=true;queryDoesNotEnumerate=true;hostAndGameConsumptionNotProven=true\\n";/]];
 for(const [marker,re]of anchors){const found=source.match(re);if(!found)throw Error('Exact '+marker+' block');bindings.push({symbol:marker+':executedBlock',sha256:sha(found[0]),code:found[0]});fixture=fixture.replace('// @@'+marker+'_BLOCK@@',found[0]);}
 if(fixture.includes('@@'))throw Error('Unresolved fixture marker');
 for(const name of ['sensor_inventory.h','sensor_inventory_cache.h','sensor_thread_mailbox.h','windows_motion_submission.h'])fs.writeFileSync(path.join(out,name),freeze(path.join(repo,'native',name)));
 fs.writeFileSync(path.join(out,'json.hpp'),freeze(path.join(repo,'deps/json/json.hpp')));freeze(runner);freeze(path.join(repo,'tools/fixtures/legion_motion_consumer/extract_main.mjs'));freeze(path.join(repo,'tools/fixtures/hc_remaining_model_capabilities/expectations.mjs'));freeze(path.join(repo,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs'));
 if(control==='--ignore-cache-owner'){const p=path.join(out,'sensor_inventory_cache.h'),original=fs.readFileSync(p,'utf8'),re=/owner\.get\(\)!=current\.binding\.activeBinding\.get\(\)\|\|\s*owner\.owner_before\(current\.binding\.activeBinding\)\|\|current\.binding\.activeBinding\.owner_before\(owner\)/;if(!re.test(original))throw Error('Cache owner mutation anchor');fs.writeFileSync(p,original.replace(re,'owner.get()!=current.binding.activeBinding.get()'));}
 fs.writeFileSync(path.join(out,'query.cpp'),fixture);
 for(const [configuration,flags]of [['Release','/O2 /MT'],['Checked','/Od /RTC1 /MTd']]){
  const dir=path.join(out,configuration);fs.mkdirSync(dir);const exe=path.join(dir,'query.exe'),cmd=path.join(dir,'build.cmd');fs.writeFileSync(cmd,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`cl /nologo /std:c++17 /EHsc /utf-8 ${flags} /Fo"${path.join(dir,'query.obj')}" /Fe"${exe}" "${path.join(out,'query.cpp')}"\r\nexit /b %errorlevel%\r\n`);
  const build=spawnSync('cmd.exe',['/d','/c',cmd],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:4e6});fs.writeFileSync(path.join(dir,'build.log'),(build.stdout||'')+(build.stderr||'')+(build.error?.stack||''));if(build.status!==0)throw Error('Build '+configuration+' failed: '+((build.stdout||'')+(build.stderr||'')).slice(0,1600));
  const report=path.join(dir,'REPORT.json'),run=spawnSync(exe,[report],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:4e6});fs.writeFileSync(path.join(dir,'run.log'),(run.stdout||'')+(run.stderr||'')+(run.error?.stack||''));if(!fs.existsSync(report))throw Error('No executable report');const data=JSON.parse(fs.readFileSync(report,'utf8'));result.configurations.push({configuration,exitCode:run.status,...data});if(control){if(run.status!==1||data.status!=='fail'||!data.failures.length||data.failures.some(x=>!x.startsWith('query/')))throw Error('Control must fail query executable assertions only');}else if(run.status!==0||data.status!=='pass')throw Error('Executable '+configuration+' failed: '+JSON.stringify(data.failures).slice(0,1600));
 }
 result.inputIntegrity=inputs.map(x=>({...x,unchanged:sha(fs.readFileSync(x.path))===x.sha256}));result.sharedWholeFileDrift=result.inputIntegrity.filter(x=>!x.unchanged);if(result.sharedWholeFileDrift.some(x=>!x.path.endsWith(path.join('native','main.cpp'))))throw Error('Frozen nonshared input changed');const current=fs.readFileSync(path.join(repo,'native/main.cpp'),'utf8');for(const b of bindings.filter(x=>!x.symbol.includes(':')))if(extract(current,b.symbol).sha256!==b.sha256)throw Error('Tested method drift '+b.symbol);
 result.status=control?'negative-control-detected':'pass';save();console.log(JSON.stringify({status:result.status,out:retained?out:null,configurations:result.configurations.map(x=>({name:x.configuration,checks:x.checks,failures:x.failures}))},null,2));
}catch(error){result.status='fail';result.error=error.stack;save();console.error(error.stack);if(retained)console.error(out);process.exitCode=1;}
});
