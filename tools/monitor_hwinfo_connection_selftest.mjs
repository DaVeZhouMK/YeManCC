// Executes the actual HWiNFO parser, mapping selector and manager proof reader.
// Only named-mapping Win32 calls are memory terminals. No live HW or app writes.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {resolveHwinfoInput, withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),args=process.argv.slice(2),arg=(k,d)=>args.includes(k)?args[args.indexOf(k)+1]:d;
const explicitOutput=arg('--out',process.env.YMCC_HWINFO_CONNECTION_OUT);
const baseline=arg('--baseline-native','');
const legacyFailure=args.includes('--expect-baseline-failure');
const expectedFailureCase=arg('--expect-baseline-case');
const expectFailure=legacyFailure || Boolean(expectedFailureCase);
assert(!args.includes('--expect-baseline-case') || (expectedFailureCase && !expectedFailureCase.startsWith('--')),
  '--expect-baseline-case needs the exact name of the expected failing case');
assert(!(legacyFailure && expectedFailureCase),'Choose one historical failure expectation');
assert(!args.includes('--out')||explicitOutput,'--out needs a workspace directory');
assert(!expectFailure||baseline,'historical negative control requires --baseline-native');
function runFixture(evidenceOut){
if(evidenceOut)for(const name of ['native-result.json','verification.json'])assert(!fs.existsSync(path.join(evidenceOut,name)),`Refusing to overwrite existing HWiNFO receipt: ${name}`);
return withHwinfoFixtureOutput(undefined,'connection',(out,env)=>{
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
const sources={},readNative=name=>{const file=baseline&&fs.existsSync(path.join(baseline,name))?path.join(baseline,name):path.join(root,'native',name);const bytes=fs.readFileSync(resolveHwinfoInput(file));sources['native/'+name]=crypto.createHash('sha256').update(bytes).digest('hex');return bytes.toString('utf8');};
const frozen=path.join(out,'frozen');fs.mkdirSync(frozen+'/native',{recursive:true});fs.mkdirSync(frozen+'/deps/json',{recursive:true});const seen=new Set();
function freeze(name){if(seen.has(name))return;seen.add(name);const text=readNative(name);fs.writeFileSync(frozen+'/native/'+name,text);for(const m of text.matchAll(/#include\s+"([^"\n]+\.h)"/g))if(fs.existsSync(root+'/native/'+m[1]))freeze(m[1]);}
for(const name of ['monitor_hwinfo_manager.h','monitor_hwinfo_recovery.h','monitor_frame_time.h','monitor_gpu_selection.h','monitor_memory_network.h','monitor_voltage.h','monitor_text_fold.h','monitor_low_slots.h','monitor_parse_reuse.h','monitor_presented_target.h','monitor_hw_text.h'])freeze(name);
fs.copyFileSync(root+'/deps/json/json.hpp',frozen+'/deps/json/json.hpp');sources['deps/json/json.hpp']=crypto.createHash('sha256').update(fs.readFileSync(root+'/deps/json/json.hpp')).digest('hex');
const main=readNative('main.cpp');const cut=(a,b)=>{const i=main.indexOf(a),j=main.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return main.slice(i,j);};
const structure=cut('struct NativeMonitorHw {','\n};')+'\n};';const parser=cut('static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO(');const wrapper=cut('static bool monitorReadHWiNFO(','// Remains the sole CPU sampling entry');
const fixture=fs.readFileSync(root+'/tools/monitor_hwinfo_connection_selftest.cpp','utf8');sources['tools/monitor_hwinfo_connection_selftest.cpp']=crypto.createHash('sha256').update(fixture).digest('hex');sources['tools/monitor_hwinfo_connection_selftest.mjs']=crypto.createHash('sha256').update(fs.readFileSync(import.meta.filename)).digest('hex');
let generated=fixture.replace('// ACTUAL_NATIVE_MONITOR_STRUCTURE',structure).replace('// ACTUAL_NATIVE_MONITOR_PARSER',parser).replace('// ACTUAL_NATIVE_MONITOR_MAPPING_READER',wrapper);
fs.writeFileSync(out+'/connection.cpp',generated);
const command=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE /I"${frozen}/native" /I"${frozen}/deps/json" "${out}/connection.cpp" /Fo"${out}/connection.obj" /Fe"${out}/connection.exe" /link advapi32.lib shell32.lib\r\nexit /b %ERRORLEVEL%\r\n`;
fs.writeFileSync(out+'/compile.cmd',command);const build=spawnSync('cmd.exe',['/d','/s','/c','""'+out+'/compile.cmd""'],{encoding:'utf8',windowsHide:true,windowsVerbatimArguments:true,timeout:90000,cwd:out,env});fs.writeFileSync(out+'/compile.log',(build.stdout??'')+(build.stderr??''));assert.equal(build.status,0,build.stdout+build.stderr);
const run=spawnSync(out+'/connection.exe',[out+'/native-result.json'],{encoding:'utf8',windowsHide:true,timeout:10000,cwd:out,env});fs.writeFileSync(out+'/run.log',(run.stdout??'')+(run.stderr??''));const result=JSON.parse(fs.readFileSync(out+'/native-result.json','utf8'));
if(evidenceOut)fs.copyFileSync(out+'/native-result.json',evidenceOut+'/native-result.json',fs.constants.COPYFILE_EXCL);
const failures = result.cases.filter(test => !test.ok).map(test => test.name);
if (expectFailure) {
  assert.equal(run.status, 3);
  assert.equal(result.error, '');
  if (expectedFailureCase) {
    assert.deepEqual(failures, [expectedFailureCase], 'Only the specified historical case may fail');
  } else {
    for (const name of ['collector skips invalid first mapping', 'collector skips stale first mapping',
      'collector continues after map-view failure', 'manager skips stale first mapping',
      'manager skips invalid first mapping']) assert(failures.includes(name), name);
  }
} else {
  assert.equal(run.status, 0, JSON.stringify(result));
  assert.equal(result.ok, true);
}
const verification={ok:expectFailure?!result.ok:result.ok,baselineExpected:expectFailure,cases:result.cases.length,failures,sourceHashes:sources,scope:'Actual production parser and mapping/proof readers; mapping API ports only are memory terminals. No hardware/process/config operations.',liveHardware:false};
if(evidenceOut)fs.writeFileSync(evidenceOut+'/verification.json',JSON.stringify(verification,null,2),{flag:'wx'});
const summary = {ok: true, baselineExpected: expectFailure, cases: verification.cases, failures: verification.failures};
if (evidenceOut) {
  console.log(JSON.stringify({...summary, out: evidenceOut}));
} else {
  console.log(JSON.stringify({...summary, verification, nativeResult: result}));
}
});
}
if(explicitOutput)withHwinfoFixtureOutput(explicitOutput,'connection-receipt',runFixture);
else runFixture(null);
