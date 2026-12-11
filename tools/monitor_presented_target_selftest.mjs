import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const before=process.env.YMCC_PRESENTED_TARGET_BEFORE ? resolveHwinfoInput(process.env.YMCC_PRESENTED_TARGET_BEFORE) : null;
await withHwinfoFixtureOutput(process.env.YMCC_PRESENTED_TARGET_OUT,'presented-target',async(out,env)=>{
assert.equal(fs.readdirSync(out).length,0,'Presented target output must be empty');
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|VSCMD_DEBUG)$/i.test(key))delete env[key];
const pinInputs=()=>Object.fromEntries(['native/main.cpp','native/monitor_presented_target.h','native/monitor_hw_text.h','native/monitor_temperature.h','native/monitor_gpu_memory_evidence.h','native/monitor_frame_output.h','native/monitor_lossless_output.h','tools/monitor_presented_target_selftest.mjs','tools/monitor_presented_target_selftest.cpp','tools/monitor_lossless_window_selftest.cpp','tools/fixtures/monitor_lossless_window_seam.h','tools/monitor_memory_publication_selftest.mjs','native/monitor_frame_time.h','native/monitor_freshness.h','tools/fixtures/hwinfo_fixture_output.mjs',
 'tools/fixtures/hc_reviewed_calibration/toolchain.mjs','deps/json/json.hpp'].map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(root+'/'+file)).digest('hex')]));
const sourceHashes=pinInputs(),source=fs.readFileSync(root+'/native/main.cpp','utf8');
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),sourceHashes['native/main.cpp']);
const cut=(s,a,b)=>{const x=s.indexOf(a),y=s.indexOf(b,x);assert(x>=0&&y>x,a);return s.slice(x,y)};
const prev=process.env.YMCC_MONITOR_MEMORY_OUT;
try{process.env.YMCC_MONITOR_MEMORY_OUT=out+'/generator';fs.mkdirSync(out+'/generator');await import('./monitor_memory_publication_selftest.mjs');}
finally{if(prev===undefined)delete process.env.YMCC_MONITOR_MEMORY_OUT;else process.env.YMCC_MONITOR_MEMORY_OUT=prev;}
let prefix=fs.readFileSync(out+'/generator/memory-publication.cpp','utf8');prefix=prefix.slice(0,prefix.indexOf('struct Row{'));
prefix='#include "'+root+'/deps/json/json.hpp"\nusing json=nlohmann::json;\n#include "'+root+'/native/monitor_parse_reuse.h"\n#include "'+root+'/native/monitor_frame_output.h"\n#include "'+root+'/native/monitor_presented_target.h"\n'+prefix;
prefix=prefix.replace('static void monitorTestBarrierPause(int){}','static std::vector<BYTE>* targetRaceView=nullptr;static size_t targetRaceOffset=0;static void monitorTestBarrierPause(int stage){if(stage==3&&targetRaceView){memset(targetRaceView->data()+targetRaceOffset,0,128);memcpy(targetRaceView->data()+targetRaceOffset,"PresentMon [steamwebhelper.exe]",sizeof("PresentMon [steamwebhelper.exe]")-1);targetRaceView=nullptr;}}');
const results={};for(const side of before?['before','after']:['after']){
 const main=side==='before'?fs.readFileSync(before,'utf8'):source,dir=out+'/'+side;fs.mkdirSync(dir,{recursive:true});
 let cpp=prefix;if(side==='before')cpp=cpp.replace(cut(source,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('),cut(main,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('));
 const start=main.indexOf('            frameOutput.bind(game.pid,game.processCreated,nowMs);'),end=main.indexOf('            if (game.pid && game.processCreated)',start);assert(start>=0&&end>start);
 const branch=main.slice(start,end).replace('ymcc::monitorlossless::findOutput(', 'ymcc::monitorlossless::targetFindOutput(');cpp+='\n'+fs.readFileSync(root+'/tools/monitor_presented_target_selftest.cpp','utf8').replace('// TARGET_WORKER_HARDWARE_BRANCH',branch);fs.writeFileSync(dir+'/target.cpp',cpp);
 const bat=dir+'/build.cmd';fs.writeFileSync(bat,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE /DYMCC_LOSSLESS_WINDOW_LIBRARY /I"${root}/native" /I"${root}/tools" "${dir}/target.cpp" "${root}/tools/monitor_lossless_window_selftest.cpp" /Fo"${dir}/" /Fe"${dir}/target.exe" user32.lib\r\nexit /b %ERRORLEVEL%\r\n`);
 const compiled=spawnSync('cmd.exe',['/d','/s','/c','""'+bat+'""'],{cwd:dir,env,encoding:'utf8',windowsHide:true,windowsVerbatimArguments:true,timeout:90000,maxBuffer:3e6});fs.writeFileSync(dir+'/compile.log',(compiled.stdout||'')+(compiled.stderr||''));assert.equal(compiled.status,0,(compiled.stdout||'')+(compiled.stderr||''));
 const run=spawnSync(dir+'/target.exe',[dir+'/RESULT.json'],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});fs.writeFileSync(dir+'/run.log',(run.stdout||'')+(run.stderr||''));results[side]=JSON.parse(fs.readFileSync(dir+'/RESULT.json','utf8'));
 console.log(JSON.stringify({side,checks:results[side].checks,failed:results[side].cases.filter(c=>!c.ok).length,nativeExit:run.status}));
 if(side==='before'){assert.equal(run.status,1);assert(results[side].cases.some(c=>!c.ok&&c.name.includes('known foreign process')))}else{assert.equal(run.status,0,run.stdout+run.stderr);assert(results[side].ok)}
}
assert.deepEqual(pinInputs(),sourceHashes,'Selected monitor fixture inputs changed during execution');
fs.writeFileSync(out+'/TARGET-BINDING.json',JSON.stringify({ok:true,results,sourceHashes,scope:'Actual HWiNFO parser + actual ordinary worker hardware admission + real Output on bounded synthetic shared-memory layouts. Joined window cases compile the original output proof against simulated Win32 leaves; no installed control, physical overlay or Xbox FSE exercise.'},null,2));
const complete=results.after.cases.filter(row=>row.name.startsWith('joined '));
const treeBytes=directory=>fs.readdirSync(directory,{withFileTypes:true}).reduce((total,item)=>{
 const file=path.join(directory,item.name);return total+(item.isDirectory()?treeBytes(file):fs.statSync(file).size);
},0);
console.log(JSON.stringify({joined:complete,sourceHashes,scratchBytes:treeBytes(out)}));
});
