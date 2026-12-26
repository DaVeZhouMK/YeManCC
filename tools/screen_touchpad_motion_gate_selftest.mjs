import fs from 'node:fs';
import path from 'node:path';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import assert from 'node:assert/strict';
import {repo,hash,displayOwnerDirectory,bootFixtureOutputFile} from './boot_modes_fixture/harness.mjs';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';

const args=process.argv.slice(2);
const controls=args[0]==='--negative-controls';
if(controls)args.shift();
assert(args.length===0||args.length===2&&args[0]==='--out'&&path.isAbsolute(args[1]));
const tools=displayOwnerDirectory(import.meta.dirname);
const native=displayOwnerDirectory(path.join(repo,'native'));
const files=[path.join(tools,'screen_touchpad_motion_gate_selftest.cpp'),path.join(tools,'screen_touchpad_cursor_r1_simulation.cpp'),
 ...['screen_touchpad_cursor.h','screen_touchpad_cursor_visibility.h','screen_touchpad_display_policy.h'].map(name=>path.join(native,name))];
function synthetic(destination){
 const child=trackChild();
 return withHwinfoFixtureOutput(null,'native-scratch',dir=>{
  const {vc,env}=monitorWorkspaceMsvc(dir);
  const cursor=fs.readFileSync(files[2],'utf8');
  assert(cursor.includes('cursorResetDeckMotion'),'motion admission header required');
  const sources=files.map(file=>{
   const pinned=hash(file);
   const copy=path.join(dir,path.basename(file));
   fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL);
   assert.equal(hash(copy),pinned);
   return {file,sha256:pinned};
  });
  const execute=(tool,args,expected=0)=>{
   const r=child.run(tool,args,{cwd:dir,env,timeout:90000,maxBuffer:2*1024**2,windowsHide:true,encoding:'utf8'});
   if(r.error||r.status!==expected)throw Error((r.error??r.status)+' '+(r.stdout+r.stderr).slice(-2500));
   return r.stdout;
  };
  const exe=path.join(dir,'motion.exe');
  const build=()=>{
  execute(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/W4','/DNDEBUG','/DUNICODE','/D_UNICODE',
   '/DYMCC_SYNTHETIC_MOTION_ONLY=1','/DYMCC_TEST_MOTION_GATE=1',
   '/DYMCC_TEST_CONTACT_SHAPE_BRIDGE='+Number(cursor.includes('cursorDeckContactShapeBridgeShows')),
   '/I'+dir,'/I'+path.join(repo,'deps/json'),path.basename(files[0]),'/Femotion.exe','/Fomotion.obj',
   '/link','/NODEFAULTLIB:user32.lib','/NODEFAULTLIB:gdi32.lib']);
  const imports=execute(path.join(path.dirname(vc),'dumpbin.exe'),['/imports',exe]);
  assert(/^\s*KERNEL32\.dll\s*$/im.test(imports),'missing imports');
  assert(!/^\s*(USER32|GDI32|DWMAPI|WIN32U|DINPUT8|XINPUT[^\s]*)\.dll\s*$/im.test(imports),'unexpected graphics or input import');
  };
  build();
  const report=path.join(dir,'simulation.json');
  execute(exe,['-','-',report,'synthetic']);
  const result=JSON.parse(fs.readFileSync(report,'utf8'));
  for(const item of sources)assert.equal(hash(item.file),item.sha256,'input changed');
  assert(result.ok===true&&result.failures===0&&result.syntheticOnly===true&&result.fieldReplay===null);
  assert(result.policy==='direct-Mouse-only'&&result.cases.length===40&&result.cases.every(c=>c.ok===true));
  assert.equal(new Set(result.cases.map(c=>c.name)).size,result.cases.length);
  assert(['realWindowsCreated','realHooksRegistered','realUser32Calls','realGdiCalls','realInputInjected','hardwareCalls'].every(k=>result[k]===0));
  const receipt={pass:true,syntheticOnly:true,fieldReplay:'NOT_RUN',checks:result.cases.length,executableSha256:hash(exe),sources};
  if(controls){
   const header=path.join(dir,path.basename(files[2]));
   receipt.negativeControls=[];
   for(const [name,anchor,changed,expected] of [
     ['unexpected-query','if(!mouse) {','if(!mouse) { CURSORINFO probe{sizeof(probe)};GetCursorInfo(&probe);','Deck-left-DOWN-stays-idle'],
     ['retained-mouse','if(!mouse) {','if(!mouse) { if(any)return;','DualSense-right-switch-removes-Mouse-bitmap'],
     ['report-poll','if(afterDeckReport)return;','if(afterDeckReport){CURSORINFO probe{sizeof(probe)};GetCursorInfo(&probe);return;}','Deck-right-virtual-frame-cannot-schedule-Mouse']
   ]){
    assert.equal(cursor.split(anchor).length,2,'changed negative control anchor');
    fs.writeFileSync(header,cursor.replace(anchor,changed));
    build();
    const failure=path.join(dir,name+'.json');
    execute(exe,['-','-',failure,'synthetic'],1);
    const negative=JSON.parse(fs.readFileSync(failure,'utf8'));
    assert(!negative.ok&&!negative.error&&negative.cases.length===result.cases.length);
    assert(negative.cases.some(c=>c.name===expected&&c.ok===false),'missing rejection '+name);
    receipt.negativeControls.push({name,expected,failures:negative.failures});
   }
   for(const item of sources)assert.equal(hash(item.file),item.sha256,'input changed');
  }
  if(destination){
   const data=JSON.stringify({receipt,result});
   assert(Buffer.byteLength(data)<1024**2);
   fs.writeFileSync(bootFixtureOutputFile(destination,'RESULT.json'),data,{flag:'wx'});
  }
  console.log(JSON.stringify(receipt));
 },{logCleanup:()=>{},retainScratch:child.pending});
}
if(args.length)withFreshFixtureOutput(args[1],synthetic,{boundedOutput:true});
else synthetic(null);
