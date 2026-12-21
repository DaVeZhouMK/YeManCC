// Offline ports for the production Guide handler, its source admission, and Game Bar IPC.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {calibrationToolchainPreamble,calibrationFixtureChildEnvironment,makeFreshCalibrationFixtureOutput}
  from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
assert(process.argv.length===4&&process.argv[2]==='--out','--out NEW_DIRECTORY');
const out=makeFreshCalibrationFixtureOutput(path.resolve(repo,'../../..'),process.argv[3]);
const sources={},result={};
function load(file){
  const bytes=fs.readFileSync(path.join(repo,file));
  sources[file]=createHash('sha256').update(bytes).digest('hex');
  return bytes.toString('utf8').replaceAll('\r\n','\n');
}
const write=(name,data)=>fs.writeFileSync(path.join(out,name),data);
function span(text,from,until){
  const i=text.indexOf(from),end=text.indexOf(until,i+from.length);
  assert(i>=0&&i===text.lastIndexOf(from)&&end>i,'missing/ambiguous span '+from);
  return text.slice(i,end);
}
const main=load('native/main.cpp');
for(const name of ['native/win5_menu_shortcut_policy.h','native/gpd_menu_fse.h','deps/json/json.hpp'])
  write(path.basename(name),load(name));
const guideSource=load('native/win5_menu_shortcut_source.h');
write('sample.inc',span(guideSource,'struct RogGuidePending {','static Win5MenuSample g_win5MenuSample;'));
write('consume.inc',span(main,'static void win5MenuShortcutConsume() {','\n}')+'\n}\n');
write('publish.inc',span(main,'enum class Win5GuideProbe :','\n};')+'\n};\n'+
  span(guideSource,'static bool rogGuidePendingDown(','static void win5MenuPublishSample(')+
  span(guideSource,'static void win5MenuPublishSample(','\n}')+'\n}\n');
write('ownership.inc',span(main,'    bool rogGuideOwned = false;\n    if (live &&',
  '    {\n        std::lock_guard<std::mutex> lock(g_inputCaptureGamepadSnapshotMx);')+
  span(main,'    if (!publishUi && g_win5MenuSample.pending.neutral && g_xinputSpecialButton) {',
  '    oemVirtualPublishController(shortcutControllerSample);'));
write('registry.inc',span(main,'static std::optional<DWORD> readGameBarFlag','    ipc_on("registry.read"')+
  load('tools/fixtures/win5_menu_registry_port.inc')+
  span(main,'    ipc_on_queued_power("registry.gameBarController.write"','    ipc_on_queued_power("gpuSchedule.setOverride"')+'}\n');
const vcvars=process.env.YMCC_VCVARS64||'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';
function run(stage,exe,args){
  const res=spawnSync(exe,args,{cwd:out,encoding:'utf8',timeout:90000,windowsHide:true,env:calibrationFixtureChildEnvironment(out)});
  write(stage+'.log',(res.stdout||'')+(res.stderr||''));
  if(res.error)throw res.error;
  assert.equal(res.status,0,stage+' failed: '+res.stdout+res.stderr);
  return res.stdout.trim();
}
for(const fixture of ['shortcut','binding','registry']){
  write(fixture+'.cpp',load('tools/fixtures/win5_menu_'+fixture+'_fixture.cpp'));
  write('build.cmd',calibrationToolchainPreamble(vcvars)+'cl /nologo /std:c++20 /utf-8 /EHsc /O2 /W4 /WX /MT '+fixture+'.cpp /Fe:'+fixture+'.exe\r\nexit /b %errorlevel%\r\n');
  run(fixture+'-build','cmd.exe',['/d','/c','build.cmd']);
  result[fixture]=run(fixture,path.join(out,fixture+'.exe'),[]);
}
for(const [file,digest] of Object.entries(sources))
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(repo,file))).digest('hex'),digest,file+' changed');
write('result.json',JSON.stringify({result,sources,hardwareIo:false,registryIo:false},null,2));
console.log(JSON.stringify(result));
