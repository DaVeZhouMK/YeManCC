// Actual complete parsers/publishers/classifiers using old/current substring search.
// Deterministic operation counters and optional existing binary captures; no live hardware.
// Timing experiments are separate and never a brittle regression threshold.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {adaptCurrentGpuCases,runFoldedCorpus} from './fixtures/monitor_folded_corpus.mjs';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const beforeFold=resolveHwinfoInput(process.env.YMCC_FOLD_SEARCH_BEFORE??'tools/fixtures/monitor_text_fold_search_before_20261017.h');
const raw=process.env.YMCC_FOLD_SEARCH_RAW?resolveHwinfoInput(process.env.YMCC_FOLD_SEARCH_RAW):null;
runFoldedCorpus(process.env.YMCC_FOLD_SEARCH_OUT,'fold-search',({task,out,generated,run,bytes:runBytes,save})=>{
const captures=process.env.YMCC_FOLD_SEARCH_CAPTURES?JSON.parse(fs.readFileSync(resolveHwinfoInput(process.env.YMCC_FOLD_SEARCH_CAPTURES),'utf8').replace(/^\uFEFF/,'')):[];
assert(Array.isArray(captures));
fs.writeFileSync(task+'/HISTORICAL-CAPTURES.json',JSON.stringify(captures.map(file=>resolveHwinfoInput(file))),{flag:'wx'});
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j);};
const base=fs.readFileSync('tools/monitor_gpu_active_slots_selftest.mjs','utf8').replaceAll('\r\n','\n');let harness=cut(base,'const harness=String.raw`','\n`;\nconst results=').slice('const harness=String.raw`'.length).replace('constexpr bool modern=MODERN;','constexpr bool modern=true;');
const gpuOld=fs.readFileSync('native/monitor_gpu_selection.h','utf8'),memoryOld=fs.readFileSync('native/monitor_memory_network.h','utf8');const families=[...new Set([...gpuOld.matchAll(/name=="([^"\n]+)"/g),...memoryOld.matchAll(/name=="([^"\n]+)"/g)].map(m=>m[1]))];
const names=[...new Set([...families,...families.map(n=>n.toUpperCase()),...families.map(n=>n+' extra'),...families.map(n=>'prefix '+n),'','GPU','GPU power limit','GPU Power Rated','GPU Power maximum','GPU Power capability','GPU Power TGP','GPU Power TBP','GPU powers','Total Graphics Power','CPU Package Power','Core 0 Usage','Drive Write Activity','Physical Memory','Physical memory-used','Current DL rateX','Current DL rate\0ignored','GPU Power\0limit','gPu MeMoRy AlLoCaTeD','\u00e9GPU Power','GPU \u00e9Power'])];
const units=['W','watts','MB','MiB','GB','%','V','mV','C','MHz','KB/s','MB/s','Mb/s','bad',''];fs.writeFileSync(task+'/CORPUS.json',JSON.stringify({names,units,scope:'All exact GPU and memory/network family names from frozen source plus case/prefix/suffix/exclusion/unit negatives; synthetic strings.'},null,2));
const added=String.raw`
 json corpusCases=json::object();std::ifstream corpusIn(argv[3]);json corpus;corpusIn>>corpus;std::size_t corpusIndex=0;
 const auto memoryValue=[](ymcc::monitormemory::Memory m){return json::array({m.used,m.available,m.total,m.load});};
 for(const auto& n:corpus["names"])for(const auto& u:corpus["units"]){
  const std::string name=n,unit=u;
  for(unsigned mode=0;mode<4;++mode){
   const double value=mode==0?50:mode==1?0:mode==2?-1:std::numeric_limits<double>::quiet_NaN();const bool readable=mode!=3;
   const MonitorFoldedText low{std::string_view(name)},unitLow{std::string_view(unit)};
   ymcc::monitorgpu::Readings g;const bool consumedGpu=g.add(2,low,unitLow,value,readable,identity);
   ymcc::monitormemory::Readings memory(true,4096);const bool consumedMemory=memory.add(1,low,unitLow,value,readable,unit);
   ymcc::monitormemory::Memory ram,vram;double down=-1,up=-1;memory.finish(ram,vram,down,up,[](uint32_t i){return i;});const auto d3d=memory.diagnosticD3D(1);
   json direct={{"gpuConsumed",consumedGpu},{"memoryConsumed",consumedMemory},{"gpus",all(g)},{"ram",memoryValue(ram)},{"vram",memoryValue(vram)},{"network",{down,up}},{"d3d",{d3d.dedicated,d3d.dynamic}}};
   if(mode==0){auto b=buffer({{name,unit,value,2}});NativeMonitorHw h;assert(parse(b,h));direct["top"]=top(h);direct["native"]=all(h.gpuReadings);}
   corpusCases[std::to_string(corpusIndex++)]=std::move(direct);
  }
 }
 check("complete exact-label/variant/unit/invalid-value corpus runs",corpusIndex>5000);
 json gateCases=json::array();
 for(uint32_t group:std::vector<uint32_t>{0,4095,4096})for(unsigned demand=0;demand<4;++demand){const MonitorFoldedText n{std::string_view("GPU D3D Memory Dedicated")},u{std::string_view("MB")};ymcc::monitormemory::Readings r(bool(demand&1),4096);const bool consumed=r.add(group,n,u,0,true,"MB",bool(demand&2));const auto d=r.diagnosticD3D(group);gateCases.push_back({consumed,d.dedicated,d.dynamic});}
 check("D3D demand and group bounds exercised",gateCases.size()==12);
 json rawReplay=json::object();
 {std::ifstream rawIn;if(argc==5)rawIn.open(argv[4],std::ios::binary);
  if(argc==5){assert(rawIn);std::vector<BYTE> raw((std::istreambuf_iterator<char>(rawIn)),std::istreambuf_iterator<char>());NativeMonitorHw initial;assert(parse(raw,initial));
   rawReplay["bytes"]=raw.size();rawReplay["top"]=top(initial);rawReplay["gpus"]=all(initial.gpuReadings);rawReplay["frames"]={initial.fps,initial.fps1,initial.frametimeMs,initial.fpsSensor,initial.producerPollTime,initial.producerPeriodMs};
   foldedBytes=equalCalls=prefixCalls=findCalls=0;allocations=0;trackAllocations=true;double sum=0;
   for(unsigned i=0;i<200;++i){put(raw,12,1700000000ULL+i);NativeMonitorHw hw;assert(parse(raw,hw));sum+=hw.packagePower+hw.gpuReadings.size();}
   trackAllocations=false;rawReplay["work"]={{"calls",200},{"foldedBytes",foldedBytes},{"equalCalls",equalCalls},{"prefixCalls",prefixCalls},{"findCalls",findCalls},{"heapAllocations",allocations},{"checksum",sum}};
  }
 }
 json historicalReplay=json::array();
 {std::ifstream capturesIn("__CAPTURES__");json paths;capturesIn>>paths;
  for(const auto& path:paths){
   std::ifstream rawIn(path.get<std::string>(),std::ios::binary);assert(rawIn);
   std::vector<BYTE> raw((std::istreambuf_iterator<char>(rawIn)),std::istreambuf_iterator<char>());NativeMonitorHw initial;
   const bool accepted=parse(raw,initial);assert(accepted);
   auto actualTop=top(initial);auto gpus=all(initial.gpuReadings);
   foldedBytes=equalCalls=prefixCalls=findCalls=0;allocations=0;trackAllocations=true;double sum=0;
   for(unsigned i=0;i<32;++i){put(raw,12,1700000000ULL+i);NativeMonitorHw hw;assert(parse(raw,hw));sum+=hw.packagePower+hw.gpuReadings.size();}
   trackAllocations=false;
   historicalReplay.push_back({{"path",path},{"accepted",accepted},{"top",actualTop},{"gpus",gpus},
    {"fps",{initial.fps,initial.fps1,initial.frametimeMs,initial.fpsSensor,initial.producerPollTime,initial.producerPeriodMs}},
    {"work",{{"calls",32},{"foldedBytes",foldedBytes},{"equalCalls",equalCalls},{"prefixCalls",prefixCalls},{"findCalls",findCalls},{"heapAllocations",allocations},{"checksum",sum}}}});
  }
 }
 json classificationWork=json::object();
 const auto measure=[&](const std::string& name,const std::vector<Row>&rows){auto b=buffer(rows,1000);NativeMonitorHw warm;assert(parse(b,warm));foldedBytes=equalCalls=prefixCalls=findCalls=0;allocations=0;trackAllocations=true;double checksum=0;for(unsigned i=0;i<200;++i){put(b,12,1700000000ULL+i);NativeMonitorHw h;assert(parse(b,h));checksum+=h.packagePower+h.gpuReadings.size();}trackAllocations=false;classificationWork[name]={{"calls",200},{"rows",rows.size()},{"foldedBytes",foldedBytes},{"equalCalls",equalCalls},{"prefixCalls",prefixCalls},{"findCalls",findCalls},{"heapAllocations",allocations},{"checksum",checksum}};};
 measure("archived-original-values",archived);
 measure("CPU-and-drive-only",{{"CPU Package Power","W",30},{"Core 0 Usage","%",15},{"Drive Write Activity","%",10},{"CPU (Tctl/Tdie)","C",65}});
 measure("GPU-memory-voltage-temperature",{{"GPU Memory Allocated","MB",2048,2},{"GPU Memory Available","MB",6144,2},{"GPU Core Voltage","V",.9,2},{"GPU Temperature","C",70,2}});
 measure("RAM-and-network",{{"Physical Memory Used","MB",2048},{"Physical Memory Available","MB",6144},{"Physical Memory Load","%",25},{"Current DL rate","KB/s",1000,3},{"Current UP rate","KB/s",0,3}});
`.replaceAll('__TASK__',task).replaceAll('__CAPTURES__',task+'/HISTORICAL-CAPTURES.json');
assert(harness.includes(' json work=json::object();'));harness=harness.replace(' json work=json::object();',added+'\n json work=json::object();').replace('assert(argc==3);','assert(argc==4||argc==5);').replace('{"work",work}','{"work",work},{"classificationWork",classificationWork},{"rawReplay",rawReplay},{"historicalReplay",historicalReplay},{"corpusCases",corpusCases},{"gateCases",gateCases}');
harness=adaptCurrentGpuCases(harness);
const results={};for(const side of ['before','after']){
 const parserStart=generated.indexOf('struct NativeMonitorHw {');
 const fixtureStart=generated.indexOf('struct Row{',parserStart);
 assert(parserStart>=0&&fixtureStart>parserStart);
 let header=generated.slice(0,parserStart);
 const projected=['text_fold','voltage','memory_network','scalar_units','temperature','hw_text','gpu_selection','presented_target'];
 for(const name of projected){
  let text=fs.readFileSync(side==='before'&&name==='text_fold'?beforeFold:'native/monitor_'+name+'.h','utf8');
  if(name==='text_fold'&&!text.includes('std::string_view bytes() const')){
   const accessor=fs.readFileSync('native/monitor_text_fold.h','utf8').match(/^    std::string_view bytes\(\) const \{ return view\(\); \}/m);
   assert(accessor);
   text=text.replace('    char asciiAt(',accessor[0]+'\n    char asciiAt(');
  }
  if(name==='text_fold'&&!text.includes('monitorTrimUnit(')){
   const now=fs.readFileSync('native/monitor_text_fold.h','utf8');
   const trim=cut(now,'inline std::string_view monitorTrimUnit(','\n}');
   text+='\n'+trim+'\n}\n';
  }
  if(name==='text_fold'){for(const [needle,insert]of [['    bool operator==(const char* literal) const {','++equalCalls;'],['    bool startsWith(const char* prefix) const {','++prefixCalls;'],['    size_t find(const char* needle) const {','++findCalls;'],['    static char monitorAsciiFold(char c) {','++foldedBytes;']]){assert(text.includes(needle));text=text.replace(needle,needle+insert);}}
  if(name==='gpu_selection')text=text.replace('double power=-1,clock=-1,load=-1,temperature=-1;','double power=(++deviceInitializations,-1.0),clock=-1,load=-1,temperature=-1;');
  for(const dependency of projected)text=text.replaceAll('#include "monitor_'+dependency+'.h"','#include "'+out+'/'+side+'-'+dependency+'.h"');
  fs.writeFileSync(out+'/'+side+'-'+name+'.h',text);header=header.replaceAll(root+'/native/monitor_'+name+'.h',out+'/'+side+'-'+name+'.h');
 }
 const prefix='#include <cstddef>\nstatic std::size_t deviceInitializations=0,foldedBytes=0,equalCalls=0,prefixCalls=0,findCalls=0;\n'+header+generated.slice(parserStart,fixtureStart);results[side]=run(out+'/'+side,prefix+'\n'+harness,raw);
}
for(const key of ['cases','nativeCases','work','corpusCases','gateCases'])assert.deepEqual(results.after[key],results.before[key],key+' must not change');
for(const name of Object.keys(results.before.classificationWork)){const a=results.after.classificationWork[name],b=results.before.classificationWork[name];assert.equal(a.checksum,b.checksum);assert.equal(a.heapAllocations,b.heapAllocations);assert(a.foldedBytes<=b.foldedBytes,name+' must not increase folding work');}
if(results.before.rawReplay?.top){for(const key of ['top','gpus','frames'])assert.deepEqual(results.after.rawReplay[key],results.before.rawReplay[key],key+' from captured full SM2 must match');assert.equal(results.after.rawReplay.work.checksum,results.before.rawReplay.work.checksum);assert.equal(results.after.rawReplay.work.heapAllocations,results.before.rawReplay.work.heapAllocations);assert(results.after.rawReplay.work.foldedBytes<=results.before.rawReplay.work.foldedBytes,'raw replay folding must not increase');}
for(let i=0;i<results.before.historicalReplay.length;++i){const a=results.before.historicalReplay[i],b=results.after.historicalReplay[i];for(const key of ['path','accepted','top','gpus','fps'])assert.deepEqual(a[key],b[key],'historical capture '+key);assert.equal(a.work.heapAllocations,b.work.heapAllocations);assert.equal(a.work.checksum,b.work.checksum);assert(b.work.foldedBytes<=a.work.foldedBytes,'historical capture must not increase folding work');}
const summary={ok:true,historicalReplay:{before:results.before.historicalReplay,after:results.after.historicalReplay},rawReplay:{before:results.before.rawReplay,after:results.after.rawReplay},checks:Object.fromEntries(Object.entries(results).map(([s,r])=>[s,r.checks.length])),equalPublishedCases:Object.keys(results.after.cases).length,equalNativeCases:Object.keys(results.after.nativeCases).length,equalCorpusCases:Object.keys(results.after.corpusCases).length,equalDemandGateCases:results.after.gateCases.length,classificationWork:Object.fromEntries(Object.entries(results).map(([s,r])=>[s,r.classificationWork])),packetBytes:results.after.packetBytes,gpuBytes:results.after.gpuBytes,sourceSha256:Object.fromEntries(['native/main.cpp','native/monitor_gpu_selection.h','native/monitor_memory_network.h','native/monitor_text_fold.h','native/monitor_voltage.h','tools/monitor_gpu_active_slots_selftest.mjs'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),hardwareSampled:false,scope:'Current full production parser/publisher/classifiers; only old/current substring-search helper differs. Archived values plus exhaustive exact-label variants/units/value corpus. Comparison and folding counts only, no CPU timing or percentage claims.'};
summary.beforeHeaderSha256=crypto.createHash('sha256').update(fs.readFileSync(beforeFold)).digest('hex');
if(raw)assert(summary.rawReplay.before.top&&summary.rawReplay.after.top);
assert.equal(summary.historicalReplay.before.length,captures.length);
assert.equal(summary.historicalReplay.after.length,captures.length);
const byteSource=root+'/tools/monitor_folded_search_bytes_selftest.cpp';
const bytes={stdout:runBytes(byteSource)};
const byteCount=(bytes.stdout||'').match(/FOLD_FIRST_BYTE_BYTE_AND_LIFETIME_PASS ([0-9]+) checks/);assert(byteCount);summary.byteLifetimeChecks=Number(byteCount[1]);summary.helperBytesBefore=24;summary.helperBytesAfter=24;summary.byteTestSha256=crypto.createHash('sha256').update(fs.readFileSync(byteSource)).digest('hex');
save('FOLD-SEARCH-RESULT.json',summary);
console.log(JSON.stringify({ok:true,checks:summary.checks,compared:summary.equalCorpusCases,byteChecks:summary.byteLifetimeChecks}));
});
