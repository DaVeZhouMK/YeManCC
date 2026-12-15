import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const workspace=path.resolve(repo,'../../..');
const isChild=(root,target)=>{const rel=path.relative(root,target);return rel!==''&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${path.sep}`);};
assert.equal(process.argv.length,3,'Provide an empty USBIP fixture directory inside the workspace');
const raw=process.argv[2],out=path.resolve(raw);
assert(isChild(workspace,out)&&out!==repo&&!isChild(repo,out),'USBIP output must stay inside the workspace and outside the mainline');
assert(!/["%&!^<>|?*\x00-\x1f]/.test(raw)&&!raw.replace(/^[A-Za-z]:[\\/]/,'').split(/[\\/]/).some(part=>
  /[ .]$|:|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part)), 'Unsafe USBIP output spelling');
function checkedDir(dir,create=false){
  const parent=path.dirname(dir);
  if(parent!==dir)checkedDir(parent,create);
  let info=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!info&&create){fs.mkdirSync(dir);info=fs.lstatSync(dir);}
  assert(info?.isDirectory()&&!info.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='', `Redirected or invalid fixture directory: ${dir}`);
  return info;
}
checkedDir(workspace);
checkedDir(out,true);
assert.deepEqual(fs.readdirSync(out),[],'Use an empty fixture output directory');
fs.writeFileSync(path.join(out,'.usbip-native-output.claim'),'',{flag:'wx'});
function buildEnv(dir){
  const env={...process.env,TEMP:dir,TMP:dir,TMPDIR:dir,ESBUILD_TEMP_DIR:dir};
  for(const key of Object.keys(env))if(['CL','_CL_','LINK','_LINK_','VS_UNICODE_OUTPUT'].includes(key.toUpperCase()))delete env[key];
  return env;
}
const files=['native/main.cpp','native/gamepad_driver_setup.h','native/sleep_power_revocation.h','native/input_host_shared_power.h','native/sleep_power_remote_contract.h','native/gamepad_driver_setup_notice.h','native/process_efficiency.h','native/process_efficiency_inventory.h','tools/usbip_upgrade_robustness_native_selftest.cpp','tools/usbip_upgrade_robustness_native_selftest.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs'];const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(repo,f))).digest('hex');const sourceHashes=Object.fromEntries(files.map(f=>[f,sha(f)]));const main=fs.readFileSync(path.join(repo,'native/main.cpp'),'utf8');const start=main.indexOf('static std::atomic<bool> g_gamepadSetupReadQueued{false};'),end=main.indexOf('#include "external_controller_priority_runtime.h"',start);assert(start>=0&&end>start);fs.writeFileSync(path.join(out,'usbip_setup_async_consumer.inc'),main.slice(start,end));
const snapshotBegin=main.indexOf('static json gamepadDriverSetupSnapshot() {'),snapshotEnd=main.indexOf('static bool gamepadDriverSetupPollAndPublish()',snapshotBegin);assert(snapshotBegin>=0&&snapshotEnd>snapshotBegin);fs.writeFileSync(path.join(out,'usbip_snapshot_consumer.inc'),main.slice(snapshotBegin,snapshotEnd));
const handlerBegin=main.indexOf('    ipc_on("gamepad.driverSetup.get",'),handlerEnd=main.indexOf('    // HC ControllerPage semantics:',handlerBegin);assert(handlerBegin>=0&&handlerEnd>handlerBegin);fs.writeFileSync(path.join(out,'usbip_read_handler.inc'),main.slice(handlerBegin,handlerEnd));
function exact(from,to){const a=main.indexOf(from),b=main.indexOf(to,a+from.length);assert(a>=0&&b>a);return main.slice(a,b);}
fs.writeFileSync(path.join(out,'usbip_power_permit.inc'),exact('struct PowerWriteAdmissionRejected :','struct HardwareWriteLease')+exact('class PowerPolicyWriteScope {','static PowerPolicyWriteScope requireMediaReadPermit('));
function build(name,negative){const dir=path.join(out,name);fs.mkdirSync(dir);checkedDir(dir);const env=buildEnv(dir);if(negative){const original=fs.readFileSync(path.join(repo,'native/gamepad_driver_setup.h'),'utf8');const line='if (wait==WAIT_OBJECT_0) refreshUsbipUpgradeLocked();';assert.equal(original.split(line).length,2);fs.writeFileSync(path.join(dir,'gamepad_driver_setup.h'),original.replace(line,'/* specified negative: lost final read */'));}const exe=path.join(dir,'fixture.exe'),cmd=path.join(dir,'compile.cmd');const offline=process.env.YMCC_OFFLINE_CL;if(offline)assert(path.isAbsolute(offline)&&!/["%\r\n]/.test(offline)&&fs.existsSync(offline));fs.writeFileSync(cmd,(offline?'@echo off\r\n':calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat'))+`${offline?'"'+offline+'"':'cl'} /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /I"${dir}" /I"${out}" /I"${repo}/native" /I"${repo}/deps/json" "${repo}/tools/usbip_upgrade_robustness_native_selftest.cpp" /Fo"${dir}/fixture.obj" /Fe"${exe}"\r\nexit /b %errorlevel%\r\n`);const c=spawnSync('cmd.exe',['/d','/c',cmd],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:90000});fs.writeFileSync(path.join(dir,'compile.log'),c.stdout+c.stderr);assert.equal(c.status,0,c.stdout+c.stderr);const r=spawnSync(exe,[path.join(dir,'cases')],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:15000});fs.writeFileSync(path.join(dir,'run.log'),r.stdout+r.stderr);if(negative){assert.equal(r.status,1,r.stderr);assert.match(r.stderr,/final stage between first read/);}else assert.equal(r.status,0,r.stdout+r.stderr);return r;}
// Win32 lstat() reports dev=0 for this path while fstat() exposes the volume ID.
// Compare device IDs within the same stat kind, and bind path to handle by file ID and timestamps.
const sameLeaf=(a,b,crossKind=false)=>b.isFile()&&!b.isSymbolicLink()&&b.nlink===1n&&
  ((crossKind&&process.platform==='win32')||a.dev===b.dev)&&a.ino===b.ino&&a.size===b.size&&
  a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs&&a.birthtimeNs===b.birthtimeNs;
function retireBuilds(receipt){
  const artifacts=[];
  try {
    // Validate and fingerprint every leaf before removing any of them.
    for(const mode of ['positive','negative-final-read'])for(const name of ['fixture.exe','fixture.obj']){
      const dir=path.join(out,mode),file=path.join(dir,name);
      checkedDir(dir);const before=fs.lstatSync(file,{bigint:true});
      assert(sameLeaf(before,before)&&path.relative(file,fs.realpathSync.native(file))==='',`Unexpected build leaf: ${file}`);
      const fd=fs.openSync(file,'r'),hash=crypto.createHash('sha256'),buffer=Buffer.alloc(256*1024);
      let bytes;
      try {
        const opened=fs.fstatSync(fd,{bigint:true});
        assert(sameLeaf(before,opened,true),`Build leaf replaced: ${file}`);
        while((bytes=fs.readSync(fd,buffer))>0)hash.update(buffer.subarray(0,bytes));
        assert(sameLeaf(opened,fs.fstatSync(fd,{bigint:true})),`Build leaf changed while hashing: ${file}`);
      } finally {fs.closeSync(fd);}
      const row={name:`${mode}/${name}`,bytes:Number(before.size),sha256:hash.digest('hex'),retired:false};
      receipt.buildArtifacts.push(row);artifacts.push({file,before,row});
    }
    for(const {file,before,row} of artifacts){
      checkedDir(path.dirname(file));assert(sameLeaf(before,fs.lstatSync(file,{bigint:true})),`Build leaf changed before cleanup: ${file}`);
      fs.unlinkSync(file);row.retired=true;
    }
  } catch(error) {
    receipt.status='FAIL';receipt.buildCleanupError=String(error);process.exitCode=1;
  }
}
build('positive',false);build('negative-final-read',true);for(const f of files)assert.equal(sha(f),sourceHashes[f],'Source changed: '+f);const result=JSON.parse(fs.readFileSync(path.join(out,'positive/cases/usbip-robustness-native.json'),'utf8'));result.sourceHashes=sourceHashes;result.negativeControl='Removing the final post-exit read fails at the reproduced race';result.buildArtifacts=[];retireBuilds(result);fs.writeFileSync(path.join(out,'usbip-robustness-native.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({status:result.status,checks:result.checks.length,negativeRejected:true,hardwareIo:false}));
