import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {nativeCompilerInputClosure,offlineNativeCompilerPreamble} from './compiler_inputs.mjs';
const root=path.resolve('Build-fixture-compiler-closure/source');
const inert=path.join(root,'native/main.inert.cpp');
const row=rel=>({path:rel,snapshot:path.join(root,rel),sha256:'a'.repeat(64)});
function input(){return {records:['native/main.cpp','native/dsu_server.cpp','native/virtual_start_protection.h','native/custom-steam-library/steam_artwork_lab.cpp','tools/input_coordinator_lifecycle_selftest.mjs'].map(row),buildLog:['注意: 包含文件: '+inert,'Note: including file: '+path.join(root,'native/virtual_start_protection.h'),'注意: 包含文件: C:\\WindowsSdk\\shared.h'].join('\r\n'),snapshotRoot:root,generatedFiles:[inert],requiredSources:['native/main.cpp','native/dsu_server.cpp','tools/input_coordinator_lifecycle_selftest.mjs']};}
test('actual headers, two primary sources and generator stay bound; unrelated TU stays archived',()=>{const j=nativeCompilerInputClosure(input());assert.deepEqual(j.records.map(x=>x.path),['native/main.cpp','native/dsu_server.cpp','native/virtual_start_protection.h','tools/input_coordinator_lifecycle_selftest.mjs']);assert.deepEqual(j.copiedButUncompiled.map(x=>x.path),['native/custom-steam-library/steam_artwork_lab.cpp']);});
test('an additional actually included TU cannot disappear through suffix filtering',()=>{const i=input();i.buildLog+='\nNote: including file: '+path.join(root,'native/custom-steam-library/steam_artwork_lab.cpp');assert.equal(nativeCompilerInputClosure(i).copiedButUncompiled.length,0);});
test('missing consumed header record rejects',()=>{const i=input();i.records=i.records.filter(x=>!x.path.endsWith('.h'));assert.throws(()=>nativeCompilerInputClosure(i),/UNBOUND_SNAPSHOT_COMPILER_INPUT/);});
test('missing primary source rejects',()=>{const i=input();i.records=i.records.filter(x=>x.path!=='native/main.cpp');assert.throws(()=>nativeCompilerInputClosure(i),/REQUIRED_NATIVE_SOURCE_MISSING/);});
test('missing compiler observations rejects',()=>{const i=input();i.buildLog='compile succeeded';assert.throws(()=>nativeCompilerInputClosure(i),/COMPILER_INCLUDE_OBSERVATIONS_REQUIRED/);});
test('missing transformed native body rejects',()=>{const i=input();i.buildLog='Note: including file: C:\\WindowsSdk\\shared.h';assert.throws(()=>nativeCompilerInputClosure(i),/COMPILED_NATIVE_BODY_NOT_OBSERVED/);});
test('unbound generated input rejects',()=>{const i=input();i.buildLog+='\nNote: including file: '+path.resolve('unowned-generated.inc');assert.throws(()=>nativeCompilerInputClosure(i),/UNBOUND_EXTERNAL_COMPILER_INPUT/);});
test('duplicate snapshot record rejects',()=>{const i=input();i.records.push(i.records[0]);assert.throws(()=>nativeCompilerInputClosure(i),/DUPLICATE_SNAPSHOT_RECORD/);});
test('offline compilation accepts exact manifest entries, not a C drive exception or a G directory prefix',()=>{
 const i=input(),old='C:\\WindowsSdk\\shared.h',header='G:\\Work\\SDK\\shared.h';
 i.externalToolFiles=[header];
 assert.throws(()=>nativeCompilerInputClosure(i),/UNBOUND_EXTERNAL_COMPILER_INPUT/);
 i.buildLog=i.buildLog.replace(old,header.toUpperCase());
 assert.ok(nativeCompilerInputClosure(i).observedIncludePaths.includes(header.toLowerCase()));
 i.buildLog+='\nNote: including file: G:\\Work\\SDK\\unpinned.h';
 assert.throws(()=>nativeCompilerInputClosure(i),/UNBOUND_EXTERNAL_COMPILER_INPUT/);
});
test('offline preamble uses only the selected toolchain and rejects missing or mismatched pins',t=>{
 const root='G:\\Work',vcRoot=path.join(root,'MSVC'),sdkRoot=path.join(root,'SDK'),sdkVersion='10.0.26100.0',bin=path.join(vcRoot,'bin/Hostx64/x64'),system='C:\\Windows\\System32';
 t.mock.method(fs,'realpathSync',file=>file);
 const toolFiles=[...['cl.exe','link.exe','c1xx.dll','c2.dll'].map(n=>path.join(bin,n)),path.join(system,'where.exe'),path.join(system,'chcp.com'),path.join(vcRoot,'include/vcruntime.h'),path.join(vcRoot,'lib/x64/libcmt.lib'),path.join(sdkRoot,'Include',sdkVersion,'ucrt/crtdbg.h'),path.join(sdkRoot,'Include',sdkVersion,'um/Windows.h'),path.join(sdkRoot,'Lib',sdkVersion,'ucrt/x64/ucrt.lib'),path.join(sdkRoot,'Lib',sdkVersion,'um/x64/WindowsApp.lib')];
 const toolPins={'cl.exe':{path:toolFiles[0]},'link.exe':{path:toolFiles[1]}};
 const options={selection:{vcRoot,sdkRoot,sdkVersion},workspaceRoot:root,shellPin:{path:path.join(system,'cmd.exe')},toolFiles,toolPins};
 const script=offlineNativeCompilerPreamble(options);
 assert.ok(script.includes(`set "PATH=${bin};${system}"`)&&script.includes('set "_CL_="'));
 assert.ok(!script.includes('vcvars')&&!script.includes('%INCLUDE%')&&!script.includes('%PATH%'));
 assert.throws(()=>offlineNativeCompilerPreamble({...options,toolFiles:toolFiles.slice(1)}),/OFFLINE_NATIVE_REQUIRED_TOOL_PIN_MISSING/);
 assert.throws(()=>offlineNativeCompilerPreamble({...options,toolPins:{...toolPins,'link.exe':{path:path.join(system,'link.exe')}}}),/OFFLINE_NATIVE_COMPILER_PIN_MISMATCH/);
 assert.throws(()=>offlineNativeCompilerPreamble({...options,selection:{...options.selection,vcRoot:'C:\\MSVC'}}),/OFFLINE_NATIVE_TOOL_ROOT_OUTSIDE_WORKSPACE/);
});
