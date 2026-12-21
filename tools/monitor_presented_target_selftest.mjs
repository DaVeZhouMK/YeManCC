import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {monitorPrefix,runMonitorBuild} from './fixtures/monitor_linked_build.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const before=process.env.YMCC_PRESENTED_TARGET_BEFORE ? resolveHwinfoInput(process.env.YMCC_PRESENTED_TARGET_BEFORE) : null;
await withHwinfoFixtureOutput(process.env.YMCC_PRESENTED_TARGET_OUT,'presented-target',out=>{
assert.equal(fs.readdirSync(out).length,0,'Presented target output must be empty');
const removedBuildFiles=[];
const builds=[];
const pinInputs=()=>Object.fromEntries(['native/main.cpp','native/monitor_presented_target.h','native/monitor_parse_reuse.h','native/monitor_hw_text.h','native/monitor_temperature.h','native/monitor_gpu_memory_evidence.h','native/monitor_frame_output.h','native/monitor_lossless_output.h','native/monitor_rtss_frame.h','tools/monitor_presented_target_selftest.mjs','tools/monitor_presented_target_selftest.cpp','tools/monitor_lossless_window_selftest.cpp','tools/fixtures/monitor_lossless_window_seam.h','tools/monitor_memory_publication_selftest.mjs','native/monitor_frame_time.h','native/monitor_freshness.h','tools/fixtures/hwinfo_fixture_output.mjs',
 'tools/fixtures/monitor_linked_build.mjs','tools/fixtures/monitor_workspace_msvc.mjs','tools/fixtures/baseline_build_storage.mjs','tools/boot_modes_fixture/harness.mjs','deps/json/json.hpp'].map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(root+'/'+file)).digest('hex')]));
const sourceHashes=pinInputs(),source=fs.readFileSync(root+'/native/main.cpp','utf8');
assert.equal(crypto.createHash('sha256').update(source).digest('hex'),sourceHashes['native/main.cpp']);
const cut=(s,a,b)=>{const x=s.indexOf(a),y=s.indexOf(b,x);assert(x>=0&&y>x,a);return s.slice(x,y)};
let prefix=monitorPrefix(out);
prefix='#include "'+root+'/deps/json/json.hpp"\nusing json=nlohmann::json;\n#include "'+root+'/native/monitor_parse_reuse.h"\n#include "'+root+'/native/monitor_frame_output.h"\n#include "'+root+'/native/monitor_presented_target.h"\n'+prefix;
prefix=prefix.replace('static void monitorTestBarrierPause(int){}',String.raw`
static std::vector<BYTE>* targetRaceView=nullptr;
static size_t targetRaceOffset=0;
static std::optional<double> targetRaceReading;
static unsigned targetClassifiedRows=0;
static void monitorTestBarrierPause(int stage){
 if(stage!=3||!targetRaceView)return;
 auto* target=targetRaceView->data()+targetRaceOffset;
 if(targetRaceReading){
  memcpy(target,&*targetRaceReading,sizeof(double));
  targetRaceReading.reset();
 }else{
  memset(target,0,128);
  memcpy(target,"PresentMon [steamwebhelper.exe]",sizeof("PresentMon [steamwebhelper.exe]")-1);
 }
 targetRaceView=nullptr;
}
`);
const results={};for(const side of before?['before','after']:['after']){
 const main=side==='before'?fs.readFileSync(before,'utf8'):source,dir=out+'/'+side;fs.mkdirSync(dir);
 let cpp=prefix;if(side==='before')cpp=cpp.replace(cut(source,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('),cut(main,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('));
 const rowLoop='for (uint32_t i = 0; i < before.readingCount; ++i) {';
 assert.equal(cpp.split(rowLoop).length,2,'Expected one primary HWiNFO classification loop');
 cpp=cpp.replace(rowLoop,rowLoop+'\n            ++targetClassifiedRows;');
 const start=main.indexOf('            frameOutput.bind(game.pid,game.processCreated,nowMs);'),end=main.indexOf('            if (game.pid && game.processCreated)',start);assert(start>=0&&end>start);
 const branch=main.slice(start,end).replace('ymcc::monitorlossless::findOutput(', 'ymcc::monitorlossless::targetFindOutput(').replace('if (!collectionPowerCurrent()) continue;', 'if (!collectionPowerCurrent()) return;');
 const topCall=cut(main,'            (void)nativeMonitorTopPayloadText(hw, ac, hasBattery, batteryPercent, remain,','            monitorWriteSnapshotGuarded(MONITOR_TOP_JSON,');
 const controlBinding=topCall.match(/^ +(.+),\r?\n +game\.processCreated, gameNameUtf8\(\), &monitorTopText(?:, original\.is_null\(\)\?nullptr:&original)?\);/m)?.[1];
 assert(controlBinding,'Expected the Displayed control PID expression from the top monitor call');
 const shared=(main.includes('bool displayedTargetMatches = fps &&') || main.includes('auto displayedTarget = fps &&')) ?
   cut(main,'        const bool hasDisplayed = hw.displayedSensorIndex','        if (top) {') : '';
 if(side==='after')assert(shared.includes('match(hw.displayedTargetCaption.data(), game.name)'));
 cpp+='\n'+fs.readFileSync(root+'/tools/monitor_presented_target_selftest.cpp','utf8')
  .replace('// TARGET_WORKER_HARDWARE_BRANCH',(shared?'const bool fps=true, top=false;\n'+shared:'')+branch)
  .replace('return /* TOP_CONTROL_PID */ 0;', (shared?'const bool top=true;\n'+shared:'')+'return /* TOP_CONTROL_PID */ 0;')
  .replace('/* TOP_CONTROL_PID */ 0',controlBinding);
 if(side==='after')cpp='#define YMCC_TEST_LS_GAME_FRAMES 1\n'+cpp;
 if(side==='after'&&process.argv.includes('--live-background'))cpp='#define YMCC_CHECK_LIVE_BACKGROUND 1\n'+cpp;
 const {run,removed,finish}=runMonitorBuild(dir,'target',cpp);
 builds.push({side,finish});
 for(const entry of removed)removedBuildFiles.push({side,name:path.basename(entry.path),bytes:entry.bytes,sha256:entry.sha256});
 assert(fs.existsSync(dir+'/RESULT.json'),`Target fixture exited ${run.status} before writing the result`);results[side]=JSON.parse(fs.readFileSync(dir+'/RESULT.json','utf8'));
 console.log(JSON.stringify({side,checks:results[side].checks,failed:results[side].cases.filter(c=>!c.ok).length,nativeExit:run.status}));
 if(side==='before'){assert.equal(run.status,1);assert(results[side].cases.some(c=>!c.ok&&c.name.includes('known foreign process')))}else{assert.equal(run.status,0,run.stdout+run.stderr);assert(results[side].ok)}
}
assert.deepEqual(pinInputs(),sourceHashes,'Selected monitor fixture inputs changed during execution');
for(const {side,finish} of builds)results[side].executable=finish();

fs.writeFileSync(out+'/TARGET-BINDING.json',JSON.stringify({ok:true,results,sourceHashes,removedBuildFiles,scope:'Actual HWiNFO parser + actual ordinary worker hardware admission + real Output on bounded synthetic shared-memory layouts. Joined window cases compile the original output proof against simulated Win32 leaves; no installed control, physical overlay or Xbox FSE exercise.'},null,2));
const complete=results.after.cases.filter(row=>row.name.startsWith('joined '));
const treeBytes=directory=>fs.readdirSync(directory,{withFileTypes:true}).reduce((total,item)=>{
 const file=path.join(directory,item.name);return total+(item.isDirectory()?treeBytes(file):fs.statSync(file).size);
},0);
console.log(JSON.stringify({joined:complete,sourceHashes,scratchBytes:treeBytes(out)}));
});
