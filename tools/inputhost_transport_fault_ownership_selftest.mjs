import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync}from'node:child_process';import{fileURLToPath}from'node:url';
import {withMotionOutput,calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const base=path.resolve(repo,'../../../Build/Validation/VirtualInput-BugPriority-R103-20261016/common-ownership');const before=path.join(base,'main.cpp.before');
const args=process.argv.slice(2);
const currentOnly=args[0]==='--current-only';
if(currentOnly)args.shift();
assert(args.length<=1&&(!args.length||(args[0]&&!args[0].startsWith('--'))),'Usage: [--current-only] [fresh-output]');
if(!currentOnly&&!fs.existsSync(before))throw Error('Missing R103 main.cpp.before; use --current-only for independent current checks');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const main=path.join(repo,'native/main.cpp');
const header=path.join(repo,'native/virtual_controller_stop_runtime.h');
const inputs=[main,header,fileURLToPath(import.meta.url),...(currentOnly?[]:[before])].map(file=>({file,data:fs.readFileSync(file)}));
const read=i=>inputs[i].data.toString('utf8').replaceAll('\r\n','\n');
assert(read(0).includes('#include "virtual_controller_stop_runtime.h"'));
const mask=s=>s.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '));
function block(s,marker){const pos=s.indexOf(marker);assert(pos>=0);assert.equal(s.indexOf(marker,pos+marker.length),-1);const open=s.indexOf('{',pos),masked=mask(s);let d=1,end=open+1;while(d&&end<s.length){if(masked[end]==='{')++d;if(masked[end]==='}')--d;++end;}assert.equal(d,0);return {code:s.slice(pos,end),line:s.slice(0,pos).split('\n').length};}
function decl(s,marker){const pos=s.indexOf(marker);assert(pos>=0);assert.equal(s.indexOf(marker,pos+marker.length),-1);const end=s.indexOf(';',pos)+1;assert(end>pos);return {code:s.slice(pos,end),line:s.slice(0,pos).split('\n').length};}
function extract(i,stop){
 const s=read(i),t=read(stop);
 return {file:inputs[i].file,fileSha256:sha(inputs[i].data),stopFile:inputs[stop].file,stopSha256:sha(inputs[stop].data),
  fault:block(s,'if (transportUnusable) {'),
  target:decl(t,'const bool targetMayExist = hadPreparedTarget'),
  release:decl(t,'const bool releaseProven = !targetMayExist'),
  ready:decl(s,'const bool hostFrameReady = g_inputHostProcess && g_inputHostPrepared'),
  ...(i===0?{transport:decl(s,'const bool transportUnusable = g_inputHostTransportFault'),
   prepared:decl(t,'const bool hadPreparedTarget = g_inputHostPrepared'),
   possible:decl(t,'const bool prepareCreationPossible = g_inputHostPrepareMayHaveReachedHost')}:{})};
}
const current=extract(0,1);
const snippets=currentOnly?[current]:[extract(3,3),current];
const production=(name,s)=>`namespace ${name}{
static bool g_inputHostPrepared=false,g_inputHostNeutralized=false,g_inputHostTransportFault=false;
static void* g_inputHostProcess=nullptr;
static std::atomic<bool> g_inputHostFaultHoldsStart{false};
static std::string g_inputHostReleaseDisposition,g_inputHostLifecycle;
struct Result{bool prepared,target,release,writer;};
static Result run(bool prepared,bool transport,bool process,bool pin,bool localReleaseAck,bool shutdownAck,bool hostExitConfirmed,
                  [[maybe_unused]] bool g_inputHostPrepareMayHaveReachedHost=false,bool hold=false){
 g_inputHostPrepared=prepared;g_inputHostNeutralized=true;g_inputHostTransportFault=transport;
 g_inputHostProcess=process?reinterpret_cast<void*>(1):nullptr;
 g_inputHostFaultHoldsStart.store(hold);
 bool fault=false;
 ${s.transport?.code??'const bool transportUnusable=g_inputHostTransportFault||g_inputHostProcess==nullptr;'}
 ${s.fault.code}
 ${s.prepared?.code??'const bool hadPreparedTarget=g_inputHostPrepared;'}
 ${s.possible?.code??''}
 const bool msiSdPinnedOwnership=pin;
 ${s.target.code}
 ${s.release.code}
 ${s.ready.code}
 (void)fault;
 return {g_inputHostPrepared,targetMayExist,releaseProven,hostFrameReady};
}}`;
const history=()=>`#include <atomic>\n#include <string>\n#include <iostream>\n${production('Old',snippets[0])}\n${production('Current',snippets[1])}\nint main(){unsigned cases=0,checks=0,oldWitnesses=0,currentFailures=0,healthyChanges=0,notPreparedChanges=0,pinnedReleaseChanges=0;for(bool prepared:{false,true})for(bool transport:{false,true})for(bool process:{false,true})for(bool pin:{false,true})for(bool local:{false,true})for(bool shutdown:{false,true})for(bool exited:{false,true}){++cases;auto old=Old::run(prepared,transport,process,pin,local,shutdown,exited);auto cur=Current::run(prepared,transport,process,pin,local,shutdown,exited);const bool unusable=transport||!process;const bool expectedTarget=prepared||pin;const bool expectedRelease=!expectedTarget||(local&&shutdown&&exited);if(old.release&&!expectedRelease)++oldWitnesses;checks+=4;if(cur.prepared!=prepared||cur.target!=expectedTarget||cur.release!=expectedRelease||(unusable&&cur.writer))++currentFailures;if(!unusable&&(old.prepared!=cur.prepared||old.target!=cur.target||old.release!=cur.release||old.writer!=cur.writer))++healthyChanges;if(!prepared&&(old.prepared!=cur.prepared||old.target!=cur.target||old.release!=cur.release||old.writer!=cur.writer))++notPreparedChanges;if(pin&&old.release!=cur.release)++pinnedReleaseChanges;}std::cout<<"{\\"cases\\":"<<cases<<",\\"checks\\":"<<checks<<",\\"oldFalseReleaseWitnesses\\":"<<oldWitnesses<<",\\"currentFailures\\":"<<currentFailures<<",\\"healthyChanges\\":"<<healthyChanges<<",\\"neverPreparedChanges\\":"<<notPreparedChanges<<",\\"msiPinnedReleaseChanges\\":"<<pinnedReleaseChanges<<",\\"realHostOrSdkExecuted\\":false}"<<'\\n';return oldWitnesses>0&&currentFailures==0&&healthyChanges==0&&notPreparedChanges==0&&pinnedReleaseChanges==0?0:1;}`;
const independent=`#include <atomic>
#include <string>
#include <iostream>
${production('Current',current)}
int main(){
 unsigned cases=0, failures=0;
 for(unsigned mask=0;mask<512;++mask){
  const auto bit=[mask](unsigned n){return (mask&(1u<<n))!=0;};
  const bool prepared=bit(0),transport=bit(1),process=bit(2),pin=bit(3),local=bit(4);
  const bool shutdown=bit(5),exited=bit(6),possible=bit(7),hold=bit(8);
  const auto actual=Current::run(prepared,transport,process,pin,local,shutdown,exited,possible,hold);
  const bool target=prepared||pin||possible;
  const bool released=!target||(local&&shutdown&&exited);
  const bool writable=prepared&&process&&!transport&&!hold;
  ++cases;
  failures+=(actual.prepared!=prepared);
  failures+=(actual.target!=target);
  failures+=(actual.release!=released);
  failures+=(actual.writer!=writable);
 }
 std::cout<<R"({"cases":)"<<cases<<R"(,"checks":)"<<cases*4<<R"(,"currentFailures":)"<<failures<<R"(,"realHostOrSdkExecuted":false})";
 return failures?1:0;
}`;
const fixture=currentOnly?independent:history();
await withMotionOutput(path.resolve(repo,'../../..'),args[0],async out=>{
 if(/[%"!&|<>^\r\n]/.test(out))throw Error('Invalid compiler output path');
fs.writeFileSync(path.join(out,'source-bindings.json'),JSON.stringify(snippets.map(x=>({...x,fault:{...x.fault,sha256:sha(x.fault.code)},target:{...x.target,sha256:sha(x.target.code)},release:{...x.release,sha256:sha(x.release.code)},ready:{...x.ready,sha256:sha(x.ready.code)}})),null,2));
fs.writeFileSync(path.join(out,'fixture.cpp'),fixture);
const profiles=[];
 const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',{boundInheritedPath:true});
 const options={cwd:out,maxBuffer:1024*1024,encoding:'utf8',windowsHide:true};
 for(const mode of ['Release','Checked']){
  const flags=mode==='Release'?'/MT /O2 /DNDEBUG':'/MTd /Od /D_DEBUG';
  const command=preamble+`cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX ${flags} fixture.cpp /Fo${mode}.obj /Fe${mode}.exe\r\nexit /b %errorlevel%\r\n`;
  fs.writeFileSync(path.join(out,mode+'.cmd'),command);
  const built=spawnSync('cmd.exe',['/d','/c',mode+'.cmd'],{...options,timeout:60000});
  fs.writeFileSync(path.join(out,mode+'-build.log'),(built.stdout||'')+(built.stderr||''));
  if(built.error)throw built.error;
  if(built.status!==0)throw Error(mode+' compile failed: '+(built.stdout||built.stderr));
  const run=spawnSync(path.join(out,mode+'.exe'),[],{...options,timeout:10000});
  fs.writeFileSync(path.join(out,mode+'-run.log'),(run.stdout||'')+(run.stderr||''));
  if(run.error)throw run.error;
  const result=JSON.parse(run.stdout.trim());
  profiles.push({mode,exit:run.status,result});
 }
const stable=inputs.every(x=>sha(fs.readFileSync(x.file))===sha(x.data));const pass=stable&&profiles.every(({exit,result:r})=>exit===0&&r?.cases===(currentOnly?512:128)&&r.checks===r.cases*4&&r.currentFailures===0&&r.realHostOrSdkExecuted===false);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({pass,currentOnly,profiles,sourceStable:stable,inputs:inputs.map(({file,data})=>({file,sha256:sha(data)})),scope:'Actual extracted fault block + actual stop target/proven-release and writer-ready expressions; inert flags, no lifecycle/driver execution; prior accepted PREPARE is independent oracle',fieldCauseProven:false,productSdkDeviceExecuted:false},null,2)+'\n');console.log(JSON.stringify({pass,currentOnly,profiles,sourceStable:stable},null,2));if(!pass)process.exitCode=1;
});
