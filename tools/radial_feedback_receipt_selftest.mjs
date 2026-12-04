import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
assert(process.argv.length===3&&path.isAbsolute(process.argv[2]),'Specify a new absolute evidence directory');
const out=path.resolve(process.argv[2]),relative=path.relative(root,out);
assert(relative.startsWith('..'+path.sep)||path.isAbsolute(relative),'Evidence must be outside the source tree');
assert(!/["%&|<>^\r\n]/.test(out+root),'Unsupported tool path');
fs.mkdirSync(out);
const setup='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const source=path.join(root,'tools/radial_feedback_receipt_selftest.cpp');
const sources=Object.fromEntries([source,...['native/radial_overlay.h','native/key_feedback_wire.h'].map(file=>path.join(root,file))].map(file=>[file,sha(file)]));
const nativeMain=path.join(root,'native/main.cpp');
function windowShowHandler(){
 const source=fs.readFileSync(nativeMain,'utf8');
 const handlers=[...source.matchAll(/^    ipc_on\("window\.show",[\s\S]*?^    \}\);\r?$/gm)];
 assert.equal(handlers.length,1,'Expected a unique window.show handler');
 return handlers[0][0];
}
const showHandler=windowShowHandler();
fs.writeFileSync(path.join(out,'window_show.inc'),showHandler+'\n');
const overlay=path.join(root,'native/radial_overlay.h');
function nativePadHandler(){
 const matches=[...fs.readFileSync(overlay,'utf8').matchAll(/^ void pad\([\s\S]*?^ \}\r?$/gm)];
 assert.equal(matches.length,1,'Expected a unique Overlay::pad definition');
 return matches[0][0];
}
const padHandler=nativePadHandler();
fs.writeFileSync(path.join(out,'radial_pad.inc'),padHandler+'\n');
const compiler=path.join(out,'build.cmd'),exe=path.join(out,'receipt.exe');
fs.writeFileSync(compiler,calibrationToolchainPreamble(setup)+[
 `cl /nologo /EHsc /std:c++20 /utf-8 /O2 /MT /DNOMINMAX /DUNICODE /D_UNICODE /I"${out}" /I"${path.join(root,'deps/json')}" /I"${path.join(root,'deps/webview2/build/native/include')}" "${source}" /Fe:"${exe}" /Fo:"${path.join(out,'receipt.obj')}" /sourceDependencies "${path.join(out,'dependencies.json')}" /link user32.lib gdi32.lib ole32.lib shell32.lib`,
 'exit /b %errorlevel%','',
].join('\r\n'));
function run(command,args,log,timeout){
 const child=spawnSync(command,args,{cwd:out,encoding:'utf8',windowsHide:true,timeout});
 fs.writeFileSync(path.join(out,log),(child.stdout||'')+(child.stderr||''));
 if(child.error)throw child.error;
 assert.equal(child.status,0,`${log}: ${child.stderr||child.stdout}`);
 return child.stdout.trim();
}
run(process.env.ComSpec||'cmd.exe',['/d','/c',compiler],'compile.log',90000);
const result=run(exe,[],'run.log',20000);
assert.match(result,/^RADIAL_FEEDBACK_RECEIPT_OK \d+$/);
assert(Object.entries(sources).every(([file,hash])=>sha(file)===hash),'Selected sources changed');
assert.equal(windowShowHandler(),showHandler,'Selected window.show handler changed');
assert.equal(nativePadHandler(),padHandler,'Selected Overlay::pad definition changed');
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({pass:true,result,sources,windowShowHandler:{file:nativeMain,sha256:createHash('sha256').update(showHandler).digest('hex')},padHandler:{file:overlay,sha256:createHash('sha256').update(padHandler).digest('hex')},executableSha256:sha(exe),scope:'Native Overlay; exact Overlay::pad with recorded outgoing packets and exact window.show with modeled presentation; no WebView, hardware, audio device, Shell or installed YMCC'},null,2));
console.log(result);
