// Actual parser + actual wrapper with fake mapping APIs. Original archived rows
// and synthetic updates; operation counts only, no live OS mappings or CPU test.
import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import crypto from'node:crypto';
import {publicationParts,runPublicationParser} from './fixtures/monitor_native_publication.mjs';
import {resolveHwinfoBaseline,readPinnedMonitorJson,withFreshFixtureOutput,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
import {pathToFileURL} from 'node:url';
const rows=readPinnedMonitorJson('tools/fixtures/monitor_label_rows_20261016.json',6875,'7fff6c426af3db0a29185afb32bfade7c1b7484839d4ce20b818b51bdb3a9ba4');
const controls=String.raw`
static unsigned mutationPoint=0,mutationOffset=0;static BYTE* mutationView=nullptr;static bool mutationDone=false;
static std::size_t primaryRows=0;
static void monitorTestBarrierPause(int point){if(point==int(mutationPoint)&&mutationView&&!mutationDone){mutationDone=true;mutationView[mutationOffset]^=1;}}
`;
const mocks=String.raw`
static std::vector<BYTE> fakeView;static int availableSource=0;static bool mappingMissing=false,mapMissing=false,queryMissing=false,detailOn=false;
static unsigned opens=0,maps=0,unmaps=0,closes=0,sleeps=0;
static HANDLE fakeOpenFileMappingW(DWORD,BOOL,LPCWSTR name){++opens;if(mappingMissing)return nullptr;const wchar_t* names[]={L"Global\\HWiNFO_SENS_SM2",L"HWiNFO_SENS_SM2",L"Global\\HWiNFO_SENS_SM",L"HWiNFO_SENS_SM"};return std::wcscmp(name,names[availableSource])==0?reinterpret_cast<HANDLE>(uintptr_t(availableSource+1)):nullptr;}
static void* fakeMapViewOfFile(HANDLE,DWORD,DWORD,DWORD,SIZE_T){++maps;return mapMissing?nullptr:fakeView.data();}
static SIZE_T fakeVirtualQuery(LPCVOID,PMEMORY_BASIC_INFORMATION out,SIZE_T n){if(queryMissing)return 0;out->RegionSize=fakeView.size();return n;}
static BOOL fakeUnmapViewOfFile(LPCVOID){++unmaps;return TRUE;}static BOOL fakeCloseHandle(HANDLE){++closes;return TRUE;}static void fakeSleep(DWORD){++sleeps;}
static bool domainLogEnabled(const char*){return detailOn;}
#define OpenFileMappingW fakeOpenFileMappingW
#define MapViewOfFile fakeMapViewOfFile
#define VirtualQuery fakeVirtualQuery
#define UnmapViewOfFile fakeUnmapViewOfFile
#define CloseHandle fakeCloseHandle
#define Sleep fakeSleep
`;
const harness=String.raw`
#include <new>
#include <cstdlib>
static bool trackAllocations=false,failAllocation=false;static unsigned allocations=0;
void* operator new(std::size_t n){if(failAllocation){failAllocation=false;throw std::bad_alloc();}if(trackAllocations)++allocations;if(auto*p=std::malloc(n?n:1))return p;throw std::bad_alloc();}void operator delete(void*p)noexcept{std::free(p);}void operator delete(void*p,std::size_t)noexcept{std::free(p);}
using Reuse=ymcc::monitorparse::Reuse<NativeMonitorHw>;
struct Row{std::string name,unit;double value;uint32_t group=0;};
static unsigned failures=0;static json checks=json::array(),cases=json::object();
static void check(const char*name,bool ok){checks.push_back({{"name",name},{"ok",ok}});if(!ok){++failures;std::cerr<<"FAIL "<<name<<"\n";}}
template<class T>void put(std::vector<BYTE>&b,size_t i,T v){memcpy(b.data()+i,&v,sizeof(v));}
static std::vector<BYTE> buffer(const std::vector<Row>&rows,uint32_t period=2000,uint32_t sensorSize=268,uint32_t sensorCount=32,uint32_t rowSize=316){const uint32_t so=48,ro=so+sensorSize*sensorCount;std::vector<BYTE>b(ro+rows.size()*rowSize);put(b,0,uint32_t{0x53695748});put(b,4,uint32_t{2});put(b,8,uint32_t{1});put(b,12,1700000000ULL);put(b,20,so);put(b,24,sensorSize);put(b,28,sensorCount);put(b,32,ro);put(b,36,rowSize);put(b,40,uint32_t(rows.size()));put(b,44,period);const char*names[]={"System","iGPU [#1]: AMD Radeon","dGPU [#0]: NVIDIA GeForce RTX 5080","Network A","Network B"};for(uint32_t i=0;i<5&&i<sensorCount;++i)if(sensorSize>=136)memcpy(b.data()+so+i*sensorSize+8,names[i],strlen(names[i]));for(size_t i=0;i<rows.size();++i){const auto&r=rows[i];const auto p=ro+i*rowSize;put(b,p+4,r.group);memcpy(b.data()+p+12,r.name.c_str(),r.name.size()+1);memcpy(b.data()+p+268,r.unit.c_str(),r.unit.size()+1);put(b,p+284,r.value);put(b,p+300,0.0);}return b;}
static bool parse(std::vector<BYTE>&data,NativeMonitorHw&out,Reuse*reuse=nullptr,bool detail=false,bool*unstableResult=nullptr){bool unstable=false;
#if MODERN
 const bool ok=monitorParseHWiNFOView(data.data(),data.size(),out,unstable,detail,reuse);
#else
 (void)reuse;const bool ok=monitorParseHWiNFOView(data.data(),data.size(),out,unstable,detail);
#endif
 if(unstableResult)*unstableResult=unstable;return ok;
}
static bool wrapper(NativeMonitorHw&out,Reuse*reuse=nullptr){
#if MODERN
 return monitorReadHWiNFO(out,reuse);
#else
 (void)reuse;return monitorReadHWiNFO(out);
#endif
}
static json top(const NativeMonitorHw&h,bool healthy=true){return json::parse(nativeMonitorTopPayloadText(h,true,false,-1,-1,0,1700000000000LL,healthy,json::array(),0,{},0,0,{},{},{},{}));}
static json capture(const NativeMonitorHw&h){auto p=top(h);p["_producerPollTime"]=h.producerPollTime;p["_producerPeriodMs"]=h.producerPeriodMs;p["_layoutVersion"]=h.layoutVersion;p["_layoutRevision"]=h.layoutRevision;p["_memoryEvidence"]=h.gpuReadings.hasMemoryEvidence();p["_otherRaw"]={{"fps",h.fps},{"fps1",h.fps1},{"frametimeMs",h.frametimeMs},{"fpsSensor",h.fpsSensor},{"fpsSlot",h.fpsSensorIndex},{"fps1Slot",h.fps1SensorIndex},{"frametimeSlot",h.frametimeSensorIndex},{"thermalMax",h.thermalThrottleMax},{"thermalFound",h.thermalThrottleFound},{"virtualCommittedMb",h.virtualMemoryCommittedMb},{"virtualCommittedFound",h.virtualMemoryCommittedFound},{"virtualLoadPct",h.virtualMemoryLoadPct},{"virtualLoadFound",h.virtualMemoryLoadFound},{"chargeW",h.chargeW},{"chargeFound",h.chargeWFound},{"remainMin",h.remainMin},{"sharedOk",h.sharedOk},{"periodKnown",h.periodKnown}};p["_gpuIds"]=json::array();for(size_t i=0;i<h.gpuReadings.size();++i){const auto&d=h.gpuReadings.at(i);p["_gpuIds"].push_back({d.key.id,d.key.instance,std::string(d.key.name.data())});}return p;}
int main(int argc,char**argv){assert(argc==3);const bool modern=MODERN;const std::vector<Row>simple={{"CPU Package Power","W",30},{"CPU (Tctl/Tdie)","C",70},{"Core Clock","MHz",3500},{"Physical Memory Used","MB",8192},{"Physical Memory Available","MB",24576},{"Current DL rate","KB/s",4200,3},{"Current UP rate","KB/s",300,3}};
 Reuse reuse;reuse.begin(1);reuse.bindSource(0);auto data=buffer(simple);NativeMonitorHw first;primaryRows=0;check("cold stable source parses normally",parse(data,first,&reuse)&&primaryRows==simple.size());check("eligible cold source is retained within byte budget",modern?(reuse.hasPacket()&&reuse.retainedBytes()<=Reuse::byteLimit):!reuse.hasPacket());
 NativeMonitorHw equal;primaryRows=0;check("equal source returns the complete original packet",parse(data,equal,&reuse)&&capture(equal)==capture(first));check("only enabled unchanged source skips primary row classification",primaryRows==(modern?0u:simple.size()));cases["unchanged"]=capture(equal);
 // A caller may edit its output; it never owns the cache's packet storage.
 equal.packagePower=999;NativeMonitorHw untouched;assert(parse(data,untouched,&reuse));check("output ownership cannot mutate the cached raw packet",untouched.packagePower==30);
 auto changedRows=simple;changedRows[0].value=31;auto changed=buffer(changedRows);NativeMonitorHw newer;primaryRows=0;check("same-second value change forces full parsing",parse(changed,newer,&reuse)&&newer.packagePower==31&&primaryRows==simple.size());cases["same-second-value-change"]=capture(newer);
 changedRows[0].name="unrelated";changed=buffer(changedRows);NativeMonitorHw renamed;primaryRows=0;check("same-second label change cannot retain the old CPU power",parse(changed,renamed,&reuse)&&!renamed.cpuPowerValid&&primaryRows==simple.size());cases["same-second-label-change"]=capture(renamed);
 changedRows=simple;changedRows[0].unit="MB";changed=buffer(changedRows);NativeMonitorHw unit;primaryRows=0;check("unit change forces full parsing and validation",parse(changed,unit,&reuse)&&!unit.cpuPowerValid&&primaryRows==simple.size());
 std::vector<Row>gpu={{"GPU Power","W",40,2},{"GPU Memory Allocated","MB",1024,2},{"GPU Memory Available","MB",3072,2}};auto gpuData=buffer(gpu);NativeMonitorHw card;assert(parse(gpuData,card,&reuse));const auto nameAt=size_t(48+2*268+8);memset(gpuData.data()+nameAt,0,128);const char*newName="dGPU [#0]: AMD Radeon new-owner";memcpy(gpuData.data()+nameAt,newName,strlen(newName));NativeMonitorHw newCard;primaryRows=0;check("changed GPU identity invalidates otherwise identical readings",parse(gpuData,newCard,&reuse)&&std::string(newCard.gpuName.data())==newName&&primaryRows==gpu.size());cases["renamed-GPU"]=capture(newCard);
 put(gpuData,size_t(48+2*268),uint32_t{123});put(gpuData,size_t(48+2*268+4),uint32_t{456});NativeMonitorHw ids;primaryRows=0;check("sensor ID and instance changes force full parsing",parse(gpuData,ids,&reuse)&&ids.gpuReadings.best()->key.id==123&&ids.gpuReadings.best()->key.instance==456&&primaryRows==gpu.size());
 for(uint32_t period:{2000u,3000u}){data=buffer(simple,period);put(data,12,1700000001ULL);NativeMonitorHw stamp;primaryRows=0;check("producer time and period changes never reuse an earlier observation",parse(data,stamp,&reuse)&&stamp.producerPollTime==1700000001ULL&&stamp.producerPeriodMs==period&&primaryRows==simple.size());cases["period-"+std::to_string(period)]=capture(stamp);}
 for(uint32_t period:{0u,1000u,1499u,60001u}){data=buffer(simple,period);NativeMonitorHw a,b;primaryRows=0;assert(parse(data,a,&reuse)&&parse(data,b,&reuse));
#if CURRENT_CONTRACT
 check("unsupported period stages bytes but never reuses a packet",primaryRows==2*simple.size()&&!reuse.hasPacket()&&reuse.retainedBytes()==simple.size()*316+32*268);
 reuse.reset();
 check("reset releases staged rows and sensors",reuse.retainedBytes()==0&&!reuse.hasPacket());
#else
 check("fast unknown or invalid period bypasses cache without suppressing parsing",primaryRows==2*simple.size()&&!reuse.hasPacket()&&reuse.retainedBytes()==0);
#endif
 cases["unsupported-period-"+std::to_string(period)]=capture(b);}
 data=buffer(simple,1500);NativeMonitorHw threshold;assert(parse(data,threshold,&reuse));primaryRows=0;NativeMonitorHw atThreshold;assert(parse(data,atThreshold,&reuse));check("documented minimum producer period is included",primaryRows==(modern?0u:simple.size()));
 data=buffer(gpu);NativeMonitorHw detailedOff;assert(parse(data,detailedOff,&reuse,false));NativeMonitorHw detailedOn;primaryRows=0;assert(parse(data,detailedOn,&reuse,true));check("detail demand edge cannot reuse the wrong evidence contract",primaryRows==gpu.size()&&detailedOn.gpuReadings.hasMemoryEvidence());NativeMonitorHw offAgain;primaryRows=0;assert(parse(data,offAgain,&reuse,false));check("detail disable also invalidates the evidence contract",primaryRows==gpu.size()&&!offAgain.gpuReadings.hasMemoryEvidence());
 data=buffer(simple);NativeMonitorHw beforeGeneration;assert(parse(data,beforeGeneration,&reuse));reuse.begin(2);NativeMonitorHw afterGeneration;primaryRows=0;check("generation change discards previous source values",parse(data,afterGeneration,&reuse)&&primaryRows==simple.size());reuse.bindSource(1);NativeMonitorHw newSource;primaryRows=0;check("mapping alias change discards previous source values",parse(data,newSource,&reuse)&&primaryRows==simple.size());reuse.reset();check("idle reset releases retained source bytes and packet",!reuse.hasPacket()&&reuse.retainedBytes()==0);
 std::vector<Row>large(4000,{"unrelated","",0});large.back()={"CPU Package Power","W",30};auto largeData=buffer(large);NativeMonitorHw largeHw;primaryRows=0;check("over-budget row tables remain correct on full parse",parse(largeData,largeHw,&reuse)&&largeHw.cpuPowerValid&&largeHw.packagePower==30&&primaryRows==large.size()&&!reuse.hasPacket()&&reuse.retainedBytes()==0);cases["large-table-bypass"]=capture(largeHw);
 auto oldLayout=buffer(simple,2000,128);NativeMonitorHw layout;primaryRows=0;check("unproven sensor layout never enters the reuse path",parse(oldLayout,layout,&reuse)&&primaryRows==simple.size()&&!reuse.hasPacket());
 data=buffer(simple);NativeMonitorHw allocationWarm;assert(parse(data,allocationWarm));reuse.reset();failAllocation=modern;NativeMonitorHw allocationFailure;const bool survived=parse(data,allocationFailure,&reuse);check("optional snapshot allocation failure cannot break real collection",survived&&allocationFailure.packagePower==30&&!failAllocation&&!reuse.hasPacket());NativeMonitorHw recovered;check("later source read recovers after allocation failure",parse(data,recovered,&reuse)&&recovered.packagePower==30&&(modern?reuse.hasPacket():true));

 check("byte and period limits include only their documented boundaries",Reuse::supports(1500,Reuse::byteLimit-1,1)&&Reuse::supports(60000,1,1)&&!Reuse::supports(1499,1,1)&&!Reuse::supports(60001,1,1)&&!Reuse::supports(2000,Reuse::byteLimit,1)&&!Reuse::supports(2000,0,1));
 for(unsigned count:{2000u,3000u}){std::vector<Row>grown(count,{"unrelated","",0});auto growthData=buffer(grown);NativeMonitorHw growth;assert(parse(growthData,growth,&reuse));check("vector growth cannot retain more than the fixed source byte budget",reuse.retainedBytes()<=Reuse::byteLimit);}
 data=buffer(simple);NativeMonitorHw baseSensor;assert(parse(data,baseSensor,&reuse));put(data,size_t(48+5*268),uint32_t{111});NativeMonitorHw changedOtherSensor;primaryRows=0;check("even an unused sensor identity-table change invalidates exact-byte reuse",parse(data,changedOtherSensor,&reuse)&&primaryRows==simple.size());
 auto mutableGpu=buffer(gpu);NativeMonitorHw gpuWarm;assert(parse(mutableGpu,gpuWarm,&reuse));mutationPoint=3;mutationOffset=48+2*268+8;mutationView=mutableGpu.data();mutationDone=false;NativeMonitorHw identityFault;bool identityUnstable=false;check("GPU identity mutation at hit boundary rejects and clears reuse",!parse(mutableGpu,identityFault,&reuse,false,&identityUnstable)&&identityUnstable&&!reuse.hasPacket());mutationView=nullptr;mutationPoint=0;
 std::vector<Row>mixedRows={{"GPU Power","W",15,1},{"GPU D3D Memory Dedicated","MB",14,1},{"GPU D3D Memory Dynamic","MB",34,1},{"GPU Power","W",180,2},{"GPU Memory Allocated","MB",5734,2},{"GPU Memory Available","MB",10650,2}};auto mixedData=buffer(mixedRows);Reuse gpuOwner;NativeMonitorHw mix1,mix2;assert(parse(mixedData,mix1,&gpuOwner));ymcc::monitorgpu::StickySelection latch;mix1.useGpu(latch.select(mix1.gpuReadings,true));assert(parse(mixedData,mix2,&gpuOwner));mix2.useGpu(latch.select(mix2.gpuReadings,true));check("real power-based GPU latch still runs after cached raw parsing",std::string(mix1.gpuName.data()).find("NVIDIA")!=std::string::npos&&capture(mix1)==capture(mix2));cases["mixed-GPU-cached"]=capture(mix2);
 auto unplugRows=mixedRows;unplugRows.resize(3);auto unplugData=buffer(unplugRows);NativeMonitorHw unplug;assert(parse(unplugData,unplug,&gpuOwner));unplug.useGpu(latch.select(unplug.gpuReadings,true));
#if CURRENT_CONTRACT
 check("a fresh integrated sample supplies only its own figures",unplug.gpuSelectedPresent&&std::string(unplug.gpuName.data()).find("AMD")!=std::string::npos&&top(unplug)["gpuMemoryUsedMb"]==14);
 check("a stale integrated sample cannot replace the discrete selection",!latch.select(unplug.gpuReadings,false)&&latch.pinned()&&latch.peak()==180);
 NativeMonitorHw returnedGpu;
 assert(parse(mixedData,returnedGpu,&gpuOwner));
 returnedGpu.useGpu(latch.select(returnedGpu.gpuReadings,true));
 check("discrete GPU returns with original measurements",capture(returnedGpu)==capture(mix1));
#else
 check("cached parse values cannot replace an unplugged pinned GPU with AMD",!unplug.gpuSelectedPresent&&top(unplug)["gpuMemoryUsedMb"].is_null());
#endif
 cases["unplugged-after-cache"]=capture(unplug);
 data=buffer(simple);NativeMonitorHw beforeStampMutation;assert(parse(data,beforeStampMutation,&reuse));
 // Every failure invalidates, including an otherwise warmed cache hit.
 mutationPoint=3;mutationOffset=8;mutationView=data.data();mutationDone=false;NativeMonitorHw unstableHw;bool unstable=false;check("stamp mutation at hit boundary rejects and clears source reuse",!parse(data,unstableHw,&reuse,false,&unstable)&&unstable&&!reuse.hasPacket()&&reuse.retainedBytes()==0);mutationView=nullptr;mutationPoint=0;NativeMonitorHw afterFault;assert(parse(data,afterFault,&reuse));
 auto truncated=data;truncated.resize(12);NativeMonitorHw shortHw;check("malformed source never leaves an older cached result eligible",!parse(truncated,shortHw,&reuse)&&!reuse.hasPacket()&&reuse.retainedBytes()==0);
 // The wrapper under test is unmodified production code, with inert mapping APIs.
 fakeView=buffer(simple);availableSource=0;mappingMissing=mapMissing=queryMissing=false;Reuse owner;owner.begin(10);NativeMonitorHw w1,w2;opens=maps=unmaps=closes=0;assert(wrapper(w1,&owner));primaryRows=0;assert(wrapper(w2,&owner));check("real wrapper reuses parsing while preserving open/map/close ownership",primaryRows==(modern?0u:simple.size())&&opens==2&&maps==2&&unmaps==2&&closes==2&&capture(w1)==capture(w2));
 mappingMissing=true;NativeMonitorHw missing;check("missing mapping clears the actual wrapper's previous cache",!wrapper(missing,&owner)&&!owner.hasPacket()&&owner.retainedBytes()==0);mappingMissing=false;NativeMonitorHw warmMap;assert(wrapper(warmMap,&owner));mapMissing=true;NativeMonitorHw noView;check("mapping-view failure clears the actual wrapper cache",!wrapper(noView,&owner)&&!owner.hasPacket());mapMissing=false;NativeMonitorHw warmQuery;assert(wrapper(warmQuery,&owner));queryMissing=true;NativeMonitorHw badQuery;check("mapping-size failure clears the actual wrapper cache",!wrapper(badQuery,&owner)&&!owner.hasPacket());queryMissing=false;
 NativeMonitorHw retryWarm;assert(wrapper(retryWarm,&owner));mutationPoint=3;mutationOffset=8;mutationView=fakeView.data();mutationDone=false;sleeps=0;NativeMonitorHw retried;check("actual bounded wrapper retries a source change during cache hit",wrapper(retried,&owner)&&sleeps==1&&retried.layoutRevision==0);mutationView=nullptr;mutationPoint=0;
 availableSource=1;NativeMonitorHw alias;primaryRows=0;check("actual wrapper mapping-name change forces a fresh parse",wrapper(alias,&owner)&&primaryRows==simple.size());availableSource=0;
 // Reuse contains original producer time, never a wall-clock renewal.
 data=buffer(simple);Reuse freshOwner;NativeMonitorHw old;assert(parse(data,old,&freshOwner));MonitorFreshnessState freshness;check("first original observation passes existing freshness gate",!monitorFreshnessTick(freshness,old.producerPollTime,old.producerPeriodMs,1000,0));NativeMonitorHw stillOld;assert(parse(data,stillOld,&freshOwner));const bool stale=monitorFreshnessTick(freshness,stillOld.producerPollTime,stillOld.producerPeriodMs,7000,6000);check("unchanged cached bytes cannot renew a stalled producer",stale&&stillOld.producerPollTime==old.producerPollTime&&!monitorHwHealthyVerdict(true,stillOld.sharedOk,stillOld.producerPollTime,!stale));cases["expired-source"]=top(stillOld,false);
 // Archived original row numbers, with fixture group identities and 2s period.
 json original;std::ifstream(argv[2])>>original;std::vector<Row>originalRows;for(const auto&r:original["rows"])if(r["value"].is_number())originalRows.push_back({r["name"].get<std::string>(),r["unit"].get<std::string>(),r["value"].get<double>(),r["sensorIndex"].get<uint32_t>()});auto originalData=buffer(originalRows);Reuse originalOwner;NativeMonitorHw originalFirst,originalRepeat;assert(parse(originalData,originalFirst,&originalOwner)&&parse(originalData,originalRepeat,&originalOwner));check("archived original readings retain complete packet parity on reuse",capture(originalFirst)==capture(originalRepeat));cases["archived-original-values"]=capture(originalRepeat);

 // Same comparison on the whole archived original table, not only seven rows.
 Reuse measuredOriginal;NativeMonitorHw originalScratchWarm;assert(parse(originalData,originalScratchWarm));primaryRows=0;allocations=0;trackAllocations=true;for(unsigned i=0;i<200;++i){NativeMonitorHw h;assert(parse(originalData,h,&measuredOriginal));}trackAllocations=false;const auto originalColdRows=primaryRows;const auto originalColdAllocations=allocations;
 primaryRows=0;allocations=0;trackAllocations=true;for(unsigned i=0;i<200;++i){NativeMonitorHw h;assert(parse(originalData,h,&measuredOriginal));}trackAllocations=false;const auto originalWarmRows=primaryRows;const auto originalWarmAllocations=allocations;
 check("whole archived table also avoids repeated semantic work",originalColdRows==(modern?originalRows.size():200u*originalRows.size())&&originalWarmRows==(modern?0u:200u*originalRows.size())&&originalColdAllocations==(modern?1u:0u)&&originalWarmAllocations==0);

 {std::vector<Row>specialRows={{"Core Thermal Throttling","Yes/No",0},{"Virtual Memory Committed","MB",12345},{"Virtual Memory Load","%",55},{"Charge Rate","W",-20,6},{"Estimated Remaining Time","min",120,6},{"Framerate Presented (avg)","FPS",117,7},{"Framerate Presented (1% low)","FPS",89,7},{"Frame Time Presented (avg)","ms",8.5,7}};auto specialData=buffer(specialRows);put(specialData,size_t(48+32*268+300),1.0);Reuse specialOwner;auto firstRaw=std::make_unique<NativeMonitorHw>(),repeatedRaw=std::make_unique<NativeMonitorHw>();assert(parse(specialData,*firstRaw,&specialOwner)&&parse(specialData,*repeatedRaw,&specialOwner));check("cached raw flags preserve thermal virtual-memory battery and FPS evidence",capture(*firstRaw)==capture(*repeatedRaw)&&repeatedRaw->thermalThrottleFound&&repeatedRaw->thermalThrottleMax==1&&repeatedRaw->virtualMemoryCommittedFound&&repeatedRaw->chargeWFound&&repeatedRaw->fps==117&&repeatedRaw->fps1==89&&repeatedRaw->frametimeMs==8.5);cases["other-raw-families-cached"]=capture(*repeatedRaw);}
 // Count parser calls, row classification and allocations; no publication/JSON.
 data=buffer(simple);Reuse measured;NativeMonitorHw scratchWarm;assert(parse(data,scratchWarm));primaryRows=0;allocations=0;trackAllocations=true;for(unsigned i=0;i<200;++i){NativeMonitorHw h;assert(parse(data,h,&measured));}trackAllocations=false;const auto coldRows=primaryRows;const auto coldAllocations=allocations;
 primaryRows=0;allocations=0;trackAllocations=true;for(unsigned i=0;i<200;++i){NativeMonitorHw h;assert(parse(data,h,&measured));}trackAllocations=false;check("warm reuse removes repeated classification without allocation",primaryRows==(modern?0u:200u*simple.size())&&allocations==0);check("cold reusable source performs one semantic pass and one bounded allocation",coldRows==(modern?simple.size():200u*simple.size())&&coldAllocations==(modern?1u:0u));
 json result={{"ok",failures==0},{"checks",checks},{"cases",cases},{"work",{{"parserCallsPerWindow",200},{"rowsPerInput",simple.size()},{"coldRows",coldRows},{"warmRows",primaryRows},{"coldAllocations",coldAllocations},{"warmAllocations",allocations},{"retainedBytes",measured.retainedBytes()},{"packetBytes",sizeof(NativeMonitorHw)},{"originalRowsPerInput",originalRows.size()},{"originalColdRows",originalColdRows},{"originalWarmRows",originalWarmRows},{"originalColdAllocations",originalColdAllocations},{"originalWarmAllocations",originalWarmAllocations}}},{"hardwareReads",false},{"newTimers",false}};std::ofstream(argv[1])<<result.dump(2);std::cout<<"Source reuse: "<<checks.size()<<" checks, "<<failures<<" failed; coldRows="<<coldRows<<", warmRows="<<primaryRows<<"\n";return failures?2:0;}
`;
// Fixture owners are heap-backed so dozens of simultaneous test cases do not
// exhaust the default stack; production has one owner in its collector.
// Keep the four timed loop locals on the stack. Long-lived scenario
// snapshots must not all occupy the same MSVC main() stack frame.
const heapHarness=harness.replace(/NativeMonitorHw (\w+(?:,\w+)*);/g,(decl,names)=>{
 if(names==='h'||names==='allocationFailure')return decl;
 return names.split(',').map(name=>'auto '+name+'OwnerPtr=std::make_unique<NativeMonitorHw>();auto& '+name+'=*'+name+'OwnerPtr;').join('');
});
assert.equal(heapHarness.split('NativeMonitorHw h;').length,5);
const compiledHarness=heapHarness.replace(/Reuse (\w+);/g,(_,name)=>'auto '+name+'Storage=std::make_unique<Reuse>();auto& '+name+'=*'+name+'Storage;');

import {checkParseReuse} from './monitor_parse_reuse_consumer_selftest.mjs';
export async function runReuseFixture({extra='',copy=false}={}){
 const current=process.argv[2]==='--current-only';
 const beforeOnly=copy&&process.argv[2]==='--before-only';
 assert.equal(process.argv.length,current||beforeOnly?3:2);
 const history=copy?(process.env.YMCC_PARSE_COPY_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/source-copy-reuse-20261016')
  :(process.env.YMCC_PARSE_REUSE_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/hwinfo-source-reuse-20261016');
 const previous=current?null:resolveHwinfoBaseline(path.join(history,'before/native/main.cpp'),
  copy?'35c95ba2719bec5473ff65a86f66ae32922d37e5b486cf87933285824918c0e6':'066810045f17ea7aa852479a711e2b797e1eb64f42fb755a050a8dd6dd71d55a');
const inputs=['native/main.cpp','native/monitor_parse_reuse.h','native/monitor_freshness.h',
 'native/monitor_gpu_selection.h','native/monitor_memory_network.h','tools/monitor_parse_reuse_selftest.mjs',
 'tools/monitor_parse_reuse_consumer_selftest.mjs','tools/fixtures/monitor_label_rows_20261016.json',
 'tools/fixtures/monitor_native_publication.mjs','tools/monitor_memory_publication_selftest.mjs'];
if(copy)inputs.push('tools/monitor_parse_copy_reuse_selftest.mjs');
const snapshot=()=>Object.fromEntries(inputs.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
async function run(out){
 const sourceSha256=snapshot();
 const results={};
 for(const side of current?['after']:beforeOnly?['before']:['before','after']){
  const modern=side==='after';
  runPublicationParser({variable:null,optimizedCopy:copy,combinedBudget:!copy,name:'parse-reuse-'+side,receipt:'reuse.json',baseline:modern?undefined:previous,
   buildSource({generated,main,prior}){
    const source=modern?main:fs.readFileSync(prior,'utf8');
    const {structure,parser,publisher}=publicationParts(source);
    const reader=publicationParts(source,{includeReader:true}).parser.slice(parser.length);
    assert(reader.startsWith('static bool monitorReadHWiNFO('));
    const loop='for (uint32_t i = 0; i < before.readingCount; ++i) {';
    assert.equal(parser.split(loop).length,2);
    const header=generated.slice(0,generated.indexOf('struct NativeMonitorHw {')).replace('static void monitorTestBarrierPause(int){}',controls);
    const data=JSON.stringify(rows);
    assert(!data.includes(')ROWS"'));
    let program=compiledHarness, instrumented=parser.replace(loop,loop+'++primaryRows;');
    if(copy){
     const marker=' json result={{"ok",failures==0}';
     assert.equal(program.split(marker).length,2);
     program=program.replace(marker,()=>extra.replace(/Reuse (\w+);/g,(_,n)=>'auto '+n+'Storage=std::make_unique<Reuse>();auto& '+n+'=*'+n+'Storage;')+marker)
       .replace('{"hardwareReads",false}', '{"copyWork",copyWork},{"hardwareReads",false}');
     const scratch='memcpy(parseScratch.data(), view + before.readingOffset, copyBytes);';
     assert.equal(instrumented.split(scratch).length,2);
     instrumented=instrumented.replace(scratch,scratch+'rowCopyBytes+=copyBytes;++rowCopyCalls;');
     if(current){
      const stage='rows = reuse->stagedRows();';
      assert.equal(instrumented.split(stage).length,2);
      instrumented=instrumented.replace(stage,'{'+stage+'++stageCalls;stageBytes+=copyBytes+reuseSensorBytes;}');
     }
    }
    const body=program.replace('assert(argc==3)','assert(argc==2)').replace('std::ifstream(argv[2])>>original;',()=>'original=json::parse(R"ROWS('+data+')ROWS");');
    assert(!body.includes('argv[2]'));
    return ['#define CURRENT_CONTRACT '+Number(current),header,structure,
     copy?'static std::uint64_t rowCopyBytes=0,rowCopyCalls=0,stageCalls=0,stageBytes=0;':'',
     instrumented,mocks,'#define OWNED_BUFFER '+Number(source.includes('rows = reuse->stagedRows();')),
     '#define FAST_COPY '+Number(modern),
     'static double sgNowEpoch(){return 1700000000.0;}',reader,publisher,'#define MODERN '+Number(modern||copy),body].join('\n');
   },
   verify(result){
    assert(result.ok&&result.checks.length&&result.checks.every(item=>item.ok));
    if(current)assert.equal(result.checks.length,copy?79:54);
    if(copy)assert.equal(result.copyWork.length,10);
    assert.equal(result.hardwareReads,false);
    assert.equal(result.newTimers,false);
    results[side]=result;
    return {side,checks:result.checks.length,work:result.work};
   }
  });
 }
 assert.deepEqual(snapshot(),sourceSha256);
 if(beforeOnly){
  if(out)fs.writeFileSync(path.join(out,'BEFORE-RESULT.json'),monitorReportJson(results.before),{flag:'wx'});
  return;
 }
 if(copy&&!current)assert.deepEqual(results.after.work,results.before.work);
 if(!current)assert.deepEqual(results.after.cases,results.before.cases,'source reuse cannot change complete native packets');
 const consumer=await checkParseReuse(results.after,results.before,null);
 assert.deepEqual(snapshot(),sourceSha256);
 const summary={
  ok:true,current,consumerChecks:consumer.checks,
  checks:Object.fromEntries(Object.entries(results).map(([k,v])=>[k,v.checks.length])),
  equalCompleteCases:current?null:Object.keys(results.after.cases).length,
  sourceSha256,hardwareSampled:false,
  scope:'Production parser and wrapper with simulated mapping APIs and virtual clock. Work counts only.'
 };
 if(out)fs.writeFileSync(path.join(out,'NATIVE-RESULT.json'),monitorReportJson({summary,results,consumer}),{flag:'wx'});
 console.log(JSON.stringify({...summary,copyWork:results.after.copyWork}));
}
const requested=copy?process.env.YMCC_PARSE_COPY_OUT:process.env.YMCC_PARSE_REUSE_OUT;
if(requested)await withFreshFixtureOutput(requested,run,{boundedOutput:true});else await run(null);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runReuseFixture();
