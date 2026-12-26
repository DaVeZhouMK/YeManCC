// Offline. Exercise production Neptune ownership, Windows packet intake and
// HID transport. Deliberately never link hid.lib or cfgmgr32.lib.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {calibrationToolchainPreamble,calibrationFixtureChildEnvironment,withMotionOutput}
  from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
assert(process.argv.length===2 || (process.argv.length===4 && process.argv[2]==='--out'),'Usage: node tools/neptune_source_runtime_selftest.mjs [--out FRESH_DIRECTORY]');
await withMotionOutput(path.resolve(repo,'../../..'),process.argv[3],async out=>{
const sources={};
const sha=b=>createHash('sha256').update(b).digest('hex');
function load(file){
  const bytes=fs.readFileSync(path.join(repo,file));
  sources[file]=sha(bytes);
  return bytes;
}
const src=load('native/main.cpp').toString('utf8').replaceAll('\r\n','\n');
function fragment(from,until,source=src){
  const i=source.indexOf(from),end=source.indexOf(until,i+from.length);
  assert(i>=0&&i===source.lastIndexOf(from)&&end>i,'Missing/ambiguous production span: '+from);
  return source.slice(i,end);
}
const start=load('native/virtual_controller_start_runtime.h').toString('utf8');
const stop=load('native/virtual_controller_stop_runtime.h').toString('utf8');
const handoff=start.indexOf('neptuneVisibility::beforeTarget(');
assert(handoff>start.indexOf('hidHideApplyPhysicalTransaction(g_inputHostRunId)') &&
  handoff<start.indexOf('inputHostRequestLocked("PREPARE_TARGET"'));
assert(stop.includes('neptuneVisibility::stop()') && stop.includes('neptune-post-hide-source-unproven'));
assert(src.includes('neptuneVisibility::pump();') && src.includes('if (!neptuneVisibility::stop()) debts|=Debt::OemIo;'));
assert.match(src,/hidHideInvalidateRawInputIdentityCache\("raw-input-device-change"\);\s*if\(w==GIDC_ARRIVAL\)\{\s*if\(g_machineIdentity.family==YmccFamily::ValveSteamDeck\)neptuneVisibility::arrived\(\);/);
const spans={
  DECK_TARGET:fragment('    if(hello && !dualCandidate && neptuneVisibility::supportedTarget(requestedPersona) && physicalSourceOnlineAtStart &&','    // OneX capability adapter',start),
  RETURN:fragment('    if(!inputHostStopHoldsPhysicalVisibility(reason))neptuneVisibility::stop();',
    '    if (transportUsable && targetMayExist) {',stop),
  OEM:fragment('struct OemHidReadSession {','struct RogOemKeySession : OemHidReadSession'),
  INGRESS:fragment('namespace neptuneIngress {','#include "sony_dual_ui.h"'),
  START:fragment('static bool inputHostAdmitSelectedPhysicalSource() {','    // HC parity: ControllerManager keeps'),
  WAKE:fragment('static bool inputHostWakePhysicalHandshakeReady() {','    // GP-MSIG3E-3-R1'),
  EMPTY:fragment('static bool inputHostCanCreateTargetWithoutPhysicalSource() {','    // Keep the existing XInput mask'),
  SLOT:fragment('    const bool deckVirtual = !externalPriority','    g_xinputAdmittedMask = admittedMask;'),
  ADMIT:fragment('    const bool neptuneSignature =','    out.resolved = true;'),
  RAW:fragment('    if (ymcc::neptune_source::collection(resolved.vendorId','\n}\n\nstatic bool hidHideGetPhysicalIdentities'),
  PADS:fragment('static void queueNeptunePadFeedback(ymcc::neptune_source::PadFeedback event) {','using FeedbackSetState='),
  STOP:fragment('    if(target.deckMotor){','    if(target.msi) {'),
  MOTOR:fragment('    const bool deckManual=!game','else if(source){\n        const auto& record=*source;')
};
for(const file of ['native/sleep_power_state.h','native/sleep_power_observation.h','native/legion_motion_message_clock.h',
  'native/neptune_visibility_reader.h','native/neptune_visibility_start.h','native/neptune_digital_table.h',
  'native/neptune_source_runtime.h','native/neptune_shortcut_source.h','native/neptune_gamepad.h','native/neptune_input_protocol.h',
  'native/touch_haptic_dispatch.h','native/virtual_output_status.h','capabilities/SteamDeckCapability.h',
  'capabilities/HcControllerFeedbackCapabilityCatalog.h','capabilities/HcControllerFeedbackCapabilityCatalog.generated.h']){
  fs.writeFileSync(path.join(out,path.basename(file)),load(file));
}
let cpp=load('tools/fixtures/neptune_source_runtime_fixture.cpp').toString('utf8');
for(const [key,code] of Object.entries(spans)){
  const marker='@@'+key+'@@';
  assert.equal(cpp.split(marker).length,2);
  cpp=cpp.replace(marker,()=>code);
}
fs.writeFileSync(path.join(out,'fixture.cpp'),cpp);
const vcvars=process.env.YMCC_VCVARS64 || 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';
const cmd=calibrationToolchainPreamble(vcvars)+'cl /nologo /std:c++20 /W4 /WX /EHsc /utf-8 /O2 /MT fixture.cpp /Fe:fixture.exe\r\nexit /b %errorlevel%\r\n';
fs.writeFileSync(path.join(out,'build.cmd'),cmd);
const run=(stage,exe,args)=>{
  const res=spawnSync(exe,args,{cwd:out,encoding:'utf8',timeout:90000,windowsHide:true,env:calibrationFixtureChildEnvironment(out)});
  fs.writeFileSync(path.join(out,stage+'.log'),(res.stdout||'')+(res.stderr||''));
  if(res.error)throw res.error;
  assert.equal(res.status,0,stage+' failed: '+res.stdout+res.stderr);
  return res.stdout.trim();
};
run('build','cmd.exe',['/d','/c','build.cmd']);
const result=JSON.parse(run('run',path.join(out,'fixture.exe'),[]));
assert(result.checks>0&&result.passed);
for(const [file,digest] of Object.entries(sources))assert.equal(sha(fs.readFileSync(path.join(repo,file))),digest,file+' changed during run');
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({...result,sources,spans:Object.fromEntries(Object.entries(spans).map(([k,v])=>[k,sha(v)])),hardwareIo:false,scope:'production fragments and headers, synthetic raw HID input, simulated device APIs, no full process'},null,2));
console.log(JSON.stringify(result));
});
