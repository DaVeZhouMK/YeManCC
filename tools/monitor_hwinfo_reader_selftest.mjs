// The real HWiNFO parser and reader, with deterministic mapping faults. --live
// also reads the local producer once, without changing any setting.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {calibrationFixtureChildEnvironment, calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const parent = process.env.YMCC_HWINFO_READER_OUT;
// A caller may retain one receipt. A second run must not overwrite it or
// allocate another UUID directory. Ordinary runs leave no receipt behind.
const explicit = parent ? path.join(parent, 'hw-reader-single') : undefined;
const runReader = receiptDir => withHwinfoFixtureOutput(undefined, 'reader', (out, childEnv) => {
const env = calibrationFixtureChildEnvironment(out, childEnv);
for (const name of Object.keys(env)) {
  if (/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG|NODE_OPTIONS|NODE_PATH|NODE_V8_COVERAGE|NODE_COMPILE_CACHE|NODE_REDIRECT_WARNINGS)$/i.test(name)) delete env[name];
}
env.NODE_DISABLE_COMPILE_CACHE = '1';
const options = {encoding:'utf8', windowsHide:true, timeout:60000, env};
const generate = spawnSync(process.execPath, ['tools/monitor_memory_publication_selftest.mjs'], {
  ...options, env:{...env, YMCC_MONITOR_MEMORY_OUT:out},
});
assert.equal(generate.status, 0, generate.stderr);
const main = fs.readFileSync('native/main.cpp', 'utf8');
const generated = fs.readFileSync(path.join(out, 'memory-publication.cpp'), 'utf8');
const slice = (text, a, b) => {
  const start = text.indexOf(a), end = text.indexOf(b, start);
  assert(start >= 0 && end > start, a);
  return text.slice(start, end);
};
let parser = slice(generated,'#include <windows.h>','static std::string nativeMonitorTopPayloadText(');
assert(parser.includes('static void monitorTestBarrierPause(int){}'));
parser = parser.replace('static void monitorTestBarrierPause(int){}', String.raw`
static BYTE* changing=nullptr;
static BYTE* removedLabel=nullptr;
static char* changingSensorName=nullptr;
static unsigned sensorChanges=0;
static void (*cadenceChange)()=nullptr;
static unsigned mutations=0;
static unsigned cacheRestores=0;
static std::size_t classifiedRows=0;
static unsigned frameGroupReads=0;
static void monitorTestBarrierPause(int point){
    if(point==3&&cadenceChange)cadenceChange();
    if(point==3&&changingSensorName&&sensorChanges){
        *changingSensorName=(*changingSensorName=='S'?'s':'S');
        --sensorChanges;
    }
    if(point==3&&changing&&mutations){
        changing[12]^=1;
        if(removedLabel)*removedLabel=0;
        --mutations;
    }
}`);
const restore = 'if(reuse->restore(out)){';
assert(parser.includes(restore));
parser = parser.replace(restore, restore + '++cacheRestores;');
const rowLoop = 'for (uint32_t i = 0; i < before.readingCount; ++i) {';
assert.equal(parser.split(rowLoop).length, 2);
parser = parser.replace(rowLoop, rowLoop + '\n            ++classifiedRows;');
const frameGroup = 'const auto frameGroupId=[&](uint32_t slot,bool staged)->std::optional<uint32_t>{';
assert.equal(parser.split(frameGroup).length, 2);
parser = parser.replace(frameGroup, frameGroup + '\n            ++frameGroupReads;');
const reader = slice(main,'static bool monitorReadHWiNFO(','// Remains the sole CPU sampling entry');
const helpers = slice(generated, 'struct Row{', 'json parse(const std::vector<Row>&');
const fixture = String.raw`
#include "${process.cwd().replaceAll('\\','/')}/native/monitor_frame_output.h"
static bool simulated=true;
static constexpr double wall=1700000010;
static double readerNow=wall;
static double sgNowEpoch(){
    if(simulated)return readerNow;
    FILETIME t;GetSystemTimeAsFileTime(&t);
    return (double((uint64_t(t.dwHighDateTime)<<32)|t.dwLowDateTime)-116444736000000000.0)/10000000.0;
}
static bool details=false;
static bool domainLogEnabled(const char*){return details;}
struct Mapping {std::vector<BYTE> bytes;bool badView=false,badQuery=false;};
static Mapping maps[4];
static std::string trace;
static const wchar_t* simulatedMappingNames[]={L"Global\\HWiNFO_SENS_SM2",L"HWiNFO_SENS_SM2",L"Global\\HWiNFO_SENS_SM",L"HWiNFO_SENS_SM"};
static HANDLE openMap(DWORD a,BOOL i,LPCWSTR name){
    if(!simulated)return OpenFileMappingW(a,i,name);
    for(unsigned n=0;n<4;++n)if(std::wstring_view(name)==simulatedMappingNames[n]){
        trace+=char('0'+n);return maps[n].bytes.empty()?nullptr:&maps[n];
    }
    return nullptr;
}
static void* mapView(HANDLE h,DWORD a,DWORD hi,DWORD lo,SIZE_T sz){
    if(!simulated)return MapViewOfFile(h,a,hi,lo,sz);
    trace+='m';auto& m=*static_cast<Mapping*>(h);return m.badView?nullptr:m.bytes.data();
}
static SIZE_T queryView(LPCVOID v,PMEMORY_BASIC_INFORMATION mbi,SIZE_T n){
    if(!simulated)return VirtualQuery(v,mbi,n);
    trace+='q';for(auto& m:maps)if(!m.bytes.empty()&&m.bytes.data()==v){mbi->RegionSize=m.bytes.size();return m.badQuery?0:n;}
    return 0;
}
static BOOL unmapView(LPCVOID v){if(!simulated)return UnmapViewOfFile(v);trace+='u';return TRUE;}
static BOOL closeMap(HANDLE h){if(!simulated)return CloseHandle(h);trace+='c';return TRUE;}
static void retrySleep(DWORD ms){if(!simulated){Sleep(ms);return;}assert(ms==15);trace+='s';}
#define OpenFileMappingW openMap
#define MapViewOfFile mapView
#define VirtualQuery queryView
#define UnmapViewOfFile unmapView
#define CloseHandle closeMap
#define Sleep retrySleep
${reader}
#undef OpenFileMappingW
#undef MapViewOfFile
#undef VirtualQuery
#undef UnmapViewOfFile
#undef CloseHandle
#undef Sleep
${helpers}
static std::vector<BYTE> sample(uint64_t poll,double temp,double watts=43){
    auto bytes=buffer({{"CPU (Tctl/Tdie)","C",temp},{"CPU Package Power","W",watts}});
    put(bytes,12,poll);put(bytes,44,uint32_t{3000});return bytes;
}
static void correctSensorAndPower(){
    auto& bytes=maps[0].bytes;
    uint32_t rowOffset=0, rowSize=0;
    std::memcpy(&rowOffset,bytes.data()+32,sizeof(rowOffset));
    std::memcpy(&rowSize,bytes.data()+36,sizeof(rowSize));
    put(bytes,rowOffset+rowSize+284,66.0);
    cadenceChange=nullptr;
}
static void switchCadence(){
    auto& bytes=maps[0].bytes;
    uint32_t rowOffset=0, rowSize=0;
    std::memcpy(&rowOffset,bytes.data()+32,sizeof(rowOffset));
    std::memcpy(&rowSize,bytes.data()+36,sizeof(rowSize));
    put(bytes,44,uint32_t{500});
    put(bytes,rowOffset+rowSize+284,66.0);
    cadenceChange=nullptr;
}
int main(int argc,char**argv){
    ymcc::monitorparse::Reuse<NativeMonitorHw> reuse;
    NativeMonitorHw result;
    const auto fresh=uint64_t(wall),old=fresh-60;
    unsigned tests=0, failures=0;
    auto pass=[&](const char* name,bool ok){if(!ok){std::cerr<<"FAIL "<<name<<' '<<trace<<'\n';++failures;return;}++tests;std::cout<<"PASS "<<name<<'\n';};
    const auto reset=[&]{for(auto& m:maps)m={};trace.clear();changing=removedLabel=nullptr;changingSensorName=nullptr;sensorChanges=0;mutations=0;reuse.reset();};
    {
        using namespace ymcc::monitorpresented;
        auto frames=[&](const char* caption,uint64_t poll,double value){
            auto b=buffer({{"Framerate Presented (avg)","FPS",value,10},
                           {"Framerate Displayed (avg)","FPS",value+1,10},
                           {"Framerate Presented (1%)","FPS",42,10},
                           {"Framerate Displayed (1%)","FPS",37,10}});
            put(b,12,poll);put(b,44,3000u);
            constexpr unsigned slot=48+10*268;
            put(b,slot,0xF0000FF0u);
            memcpy(b.data()+slot+136,caption,strlen(caption));
            return b;
        };
        reset();
        pass("focus diagnostics classify known sources without exposing arbitrary names",
            std::string_view(captureKind("PresentMon [dwm.exe]",L"pkp"))=="desktop"&&
            std::string_view(captureKind("PresentMon [obs64.exe]",L"pkp"))=="recorder"&&
            std::string_view(captureKind("PresentMon [PrivateAccount.exe]",L"pkp"))=="other-or-unknown");
        maps[0].bytes=frames("PresentMon [dwm.exe]",fresh,144);
        maps[1].bytes=frames("PresentMon [pkp.exe]",old,300);
        maps[2].bytes=frames("PresentMon [pkp.exe]",fresh,59);
        NativeMonitorHw primary;
        pass("Win5 primary is healthy but belongs to another app",
            monitorReadHWiNFO(primary,&reuse,L"pkp")&&primary.fps==144&&trace=="0mquc");
        Refocus focus;
        ymcc::monitorframe::Output output;
        std::string text,status;
        unsigned scans=0,verifications=0,notices=0;
        bool foreground=true,loseFocus=false;
        const auto tick=[&](uint64_t delta,uint64_t poll,uint64_t born=99){
            trace.clear();text.clear();
            const uint64_t at=(fresh-10)*1000+delta;
            readerNow=double(at)/1000;
            focus.missing(output,2016,born,"pkp",100+delta,at,poll,text,
                [&]{++verifications;return foreground;},
                [&](HudReading& match){
                    ++scans;
                    if(loseFocus)foreground=false;
                    return monitorReadHWiNFO(primary,nullptr,L"pkp",false,true,0,&match);
                },[&](const char* s,uint32_t){status=s;++notices;});
        };
        // Bind two seconds before the target publication. A repeated poll
        // must not scan; the first advance must not wait for a ten-second timer.
        tick(8000,fresh-2);tick(9999,fresh-2);tick(10000,fresh-2);
        pass("binding and repeated polls perform no active search",!scans&&!verifications&&text.empty());
        tick(10000,fresh);
        const auto packet=json::parse(text,nullptr,false);
        pass("first new poll at 2s skips foreign and stale mappings and recovers real 60 FPS and Low",
             scans==1&&trace=="0mquc1mquc2mquc"&&packet.is_object()&&packet["fps"]==60&&packet["fps1"]==42&&
             packet["fpsObservedAt"]==fresh*1000&&packet["fpsSource"]=="hwinfo-displayed"&&status=="recovered");
        pass("HUD search never replaces primary sensors or their parse cache",primary.fps==144&&reuse.isBoundTo(0));
        tick(11000,fresh);
        pass("healthy alternate follows a single source without a full scan",trace=="2mquc"&&!text.empty()&&notices==1);
        tick(12000,fresh,100);
        pass("PID reuse starts a new gap and cannot inherit FPS",trace.empty()&&text.empty());
        foreground=false;tick(22000,fresh+12,100);
        pass("background game never probes",trace.empty()&&status=="foreground-unconfirmed");
        foreground=true;loseFocus=true;tick(32000,fresh+22,100);
        pass("retired game proof cannot be rebound",text.empty()&&status=="no-matching-row");
        loseFocus=false;foreground=true;
        focus={};tick(0,fresh-10);loseFocus=true;tick(10000,fresh);
        pass("focus lost during scan rejects an otherwise good game packet",text.empty()&&status=="foreground-changed");
        loseFocus=false;foreground=true;focus={};
        maps[2].bytes=frames("PresentMon [pkp.exe]",fresh,59);
        put(maps[2].bytes,48+10*268,0xF00F5000u);
        tick(0,fresh-10);tick(10000,fresh);
        pass("RTSS mirror never qualifies as an alternate",status=="no-matching-row"&&text.empty());
        maps[2]={};focus={};scans=notices=0;
        maps[1]={};tick(0,fresh-10);tick(10000,fresh);
        pass("single HW map locked on DWM must stay blank",text.empty()&&scans==1&&status=="no-matching-row");
        {
            focus={};foreground=false;scans=verifications=notices=0;
            tick(0,fresh-10);tick(10000,fresh);tick(11000,fresh+1);
            foreground=true;tick(11500,fresh+1);
            pass("unconfirmed foreground skips scans, repeated producer cannot retry",!scans&&verifications==2&&notices==1);
            tick(12000,fresh+2);
            pass("foreground return spends the pending scan on the next poll",scans==1&&text.empty()&&status=="no-matching-row");
            maps[0].bytes=frames("PresentMon [pkp.exe]",fresh+12,59);
            tick(21999,fresh+11);
            pass("actual unsuccessful scan keeps the full 10 second cooldown",scans==1&&text.empty());
            tick(22000,fresh+12);
            pass("new matching map resumes after cooldown",scans==2&&!text.empty()&&status=="recovered");
            focus={};scans=notices=0;
            maps[0].bytes=frames("PresentMon [dwm.exe]",fresh,144);
            tick(0,fresh-10);tick(10000,fresh);
        }
        maps[0].bytes=frames("PresentMon [pkp.exe]",fresh,59);
        tick(20000,fresh+10);
        pass("a ten-second old matching reading stays expired",text.empty());
        maps[0].bytes=frames("PresentMon [pkp.exe]",fresh+20,59);
        tick(30000,fresh+20);
        pass("a single fresh map retargeted to the game resumes without a restart",
            !text.empty()&&status=="recovered"&&focus.source==0);
        maps[0].bytes=frames("PresentMon [dwm.exe]",fresh,144);
        focus={};scans=notices=0;
        for(unsigned i=0;i<903;++i){
            const auto poll=fresh-10+i-i%3;
            put(maps[0].bytes,12,poll);
            tick(i*1000,poll);
        }
        readerNow=wall;
        pass("903 missing packets keep checking without adopting another application",
             scans==90&&notices==1&&text.empty()&&status=="no-matching-row");
        reset();
    }
    maps[0].bytes=sample(fresh,61);maps[1].bytes=sample(fresh,62);
    pass("first healthy map wins",monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&result.packagePower==43&&trace=="0mquc");
    trace.clear();
    pass("same-input cache read preserves packet",monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&reuse.hasPacket()&&trace=="0mquc");
    for(const unsigned cadence:{500u,1000u,3000u}){
        reset();
        const auto read=[&](long long previous){
            trace.clear();
            return monitorReadHWiNFO(result,&reuse,{},true,true,previous);
        };
        maps[2].bytes=sample(fresh,72,35);
        put(maps[2].bytes,44,cadence);
        pass("alternate establishes current hardware observation",read(0)&&result.tempC==72&&result.packagePower==35);
        const auto prior=result.producerPollTime*1000LL;
        maps[0].bytes=sample(fresh-3,61,24);
        put(maps[0].bytes,44,cadence);
        pass("a returning older primary cannot roll back temperature and watts",
             read(prior)&&!result.producerBehind&&result.tempC==72&&result.packagePower==35&&result.producerPollTime==fresh&&trace=="0mquc12mquc");
        maps[2]={};
        pass("a lone regressing map is evidence only, not a fresh cache entry",
             read(prior)&&result.sharedOk&&result.producerBehind&&result.producerPollTime==fresh-3&&!reuse.hasPacket()&&trace=="0mquc123");
        maps[0].bytes=sample(fresh,68,32);
        put(maps[0].bytes,44,cadence);
        pass("same-second primary correction returns on the first read",
             read(prior)&&!result.producerBehind&&result.tempC==68&&result.packagePower==32&&trace=="0mquc");
        pass("a wall clock adjustment does not lock the collector to a future observation",
             read(prior+60000)&&result.tempC==68&&trace=="0mquc");
    }
    reset();maps[0].bytes=buffer({{"Core 0 Clock","MHz",3900},{"Core 1 Clock (perf #12)","GHz",4.5},
        {"Core 1 T0 Effective Clock","MHz",7700},{"Core 2 Clock (perf #1) memory","MHz",9000},
        {"Core 3 Clock","mHz",9200},{"Core 4 Clock","MHz",10001},{"Core 5 Clock Framerate","MHz",6000}});
    put(maps[0].bytes,12,fresh);put(maps[0].bytes,44,uint32_t{3000});
    pass("per-core clock uses only admitted nominal MHz and GHz values",
        monitorReadHWiNFO(result,&reuse)&&result.cpuClockValid&&result.freqMhz==4500);
    details=true;
    pass("diagnostic core clock agrees and keeps temperature evidence",
        monitorReadHWiNFO(result,&reuse,{},false)&&result.cpuTemperatureCandidates.collected&&
        result.cpuClockValid&&result.freqMhz==4500);
    details=false;
    pass("clock-only rows never enable CPU clock in a frame-only packet",
        monitorReadHWiNFO(result,&reuse,{},false)&&!result.cpuClockValid);
    reset();maps[0].bytes=buffer({{"CPU (Tctl/Tdie)","C",61},{"CPU Package Power","mW",43000},
        {"GPU Core Load","%",72,2},{"GPU Power","W",70,2},{"Framerate Presented (avg)","FPS",144,6},
        {"Framerate Presented (1% low)","FPS",91,6},{"Frame Time Presented (avg)","ms",7.5,6},
        {"Framerate CPU Package Power","W",123,6},{"Framerate Displayed (avg)","FPS",160,6},
        {"Framerate Displayed (1%)","FPS",99,6}});
    put(maps[0].bytes,12,fresh);put(maps[0].bytes,44,uint32_t{3000});
    const auto frameMetrics=[&]{return result.fps==144&&result.fps1==91&&result.frametimeMs==7.5&&
        result.displayedFps==160&&result.displayedFps1==99&&
        result.gpuLoad==72&&result.cpuPowerValid&&result.packagePower==43;};
    pass("full read seeds cache with dashboard fields",monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&frameMetrics()&&reuse.hasPacket());
    pass("frame-only read keeps control metrics and drops dashboard fields on the same bytes",
        monitorReadHWiNFO(result,&reuse,{},false)&&!result.cpuTempValid&&frameMetrics()&&reuse.hasPacket());
    pass("same-frame return to dashboard cannot reuse a frame-only packet",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&frameMetrics()&&reuse.hasPacket());
    details=true;
    pass("details require full parsing without dashboard demand",monitorReadHWiNFO(result,&reuse,{},false)&&
        result.tempC==61&&result.cpuTemperatureCandidates.collected&&frameMetrics());
    details=false;
    pass("detail shutdown returns to frame-only without dropping control metrics",
        monitorReadHWiNFO(result,&reuse,{},false)&&!result.cpuTempValid&&!result.cpuTemperatureCandidates.collected&&frameMetrics());
    const auto noFrames=[&]{return !result.fpsSensor&&result.fps1<0&&result.frametimeMs<0&&
        result.displayedSensorIndex==UINT32_MAX&&result.displayedFps<0&&result.displayedFps1<0;};
    const auto topMetrics=[&]{return result.sharedOk&&result.cpuTempValid&&result.tempC==61&&
        result.cpuPowerValid&&result.packagePower==43&&result.gpuLoad==72;};
    auto frameReadsBefore=frameGroupReads;
    pass("top-only demand keeps temperature, power and GPU while skipping all frame groups",
        monitorReadHWiNFO(result,&reuse,{},true,false)&&topMetrics()&&noFrames()&&frameGroupReads==frameReadsBefore);
    const auto topOnlyRestores=cacheRestores;
    pass("stable top-only packet can be reused without parsing frame groups",
        monitorReadHWiNFO(result,&reuse,{},true,false)&&topMetrics()&&noFrames()&&
        cacheRestores==topOnlyRestores+1&&frameGroupReads==frameReadsBefore);
    pass("same-poll FPS enable reparses the real frame statistics",
        monitorReadHWiNFO(result,&reuse,{},true,true)&&topMetrics()&&frameMetrics()&&
        cacheRestores==topOnlyRestores+1&&frameGroupReads>frameReadsBefore);
    frameReadsBefore=frameGroupReads;
    pass("same-poll FPS disable cannot restore the frame packet",
        monitorReadHWiNFO(result,&reuse,{},true,false)&&topMetrics()&&noFrames()&&frameGroupReads==frameReadsBefore);
    details=true;
    pass("top-only diagnostic temperature evidence does not require frame group parsing",
        monitorReadHWiNFO(result,&reuse,{},true,false)&&topMetrics()&&noFrames()&&
        result.cpuTemperatureCandidates.collected&&frameGroupReads==frameReadsBefore);
    details=false;
    reuse.begin(6);
    pass("first frame request in the new collection generation parses both statistics",
        monitorReadHWiNFO(result,&reuse,{},true,true)&&topMetrics()&&frameMetrics()&&frameGroupReads>frameReadsBefore);
    // 500 ms takes the existing full-parse route even if the header stamp repeats.
    // Both arms use the same bytes, with only the current FPS demand changed.
    put(maps[0].bytes,44,uint32_t{500});
    constexpr unsigned sampledFrames=120;
    const auto runFrameDemand=[&](bool wanted){
        const auto first=frameGroupReads;
        for(unsigned i=0;i<sampledFrames;++i){
            if(!monitorReadHWiNFO(result,&reuse,{},true,wanted)||!topMetrics()||
               !(wanted?frameMetrics():noFrames()))return UINT32_MAX;
        }
        return frameGroupReads-first;
    };
    const auto demandedWork=runFrameDemand(true),topOnlyWork=runFrameDemand(false);
    pass("top-only fast polls drop PresentMon group reads while keeping hardware data",
        demandedWork==5*sampledFrames&&topOnlyWork==0);
    std::cout<<"PresentMon group reads over "<<sampledFrames<<" parses with frame demand / top-only: "
             <<demandedWork<<" / "<<topOnlyWork<<'\n';
    for(const uint32_t offset : {0u, 44u}){
        const double previousTemperature = result.tempC;
        reset();maps[0].bytes=sample(fresh,61);put(maps[0].bytes,32,offset);
        pass("a reading table before the sensor table cannot establish shared-memory health",
            !monitorReadHWiNFO(result,&reuse)&&result.tempC==previousTemperature&&!reuse.hasPacket()&&trace=="0mquc123");
        trace.clear();maps[2].bytes=sample(fresh,72);
        pass("an invalid primary reading offset cannot hide a healthy alternative",
            monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&result.packagePower==43&&trace=="0mquc12mquc");
    }
    reset();
    reuse.begin(7);
    maps[0].bytes = sample(fresh, 96);
    put(maps[0].bytes, 28, uint32_t{120});
    maps[1].bytes = sample(fresh, 72);
    pass("the healthy alternate primes the cache", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 72 && reuse.hasPacket() && trace == "0mquc1mquc");
    trace.clear();
    auto restoresBefore = cacheRestores;
    pass("a malformed primary leaves the healthy alternate eligible for reuse", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 72 && cacheRestores == restoresBefore + 1 && trace == "0mquc1mquc");
    trace.clear();
    restoresBefore = cacheRestores;
    maps[0].bytes = sample(old, 96);
    pass("a readable stale primary preserves the fresh alternate cache", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 72 && cacheRestores == restoresBefore + 1 && trace == "0mquc1mquc");
    constexpr unsigned staleRows = 256, staleReads = 10;
    maps[0].bytes = buffer(std::vector<Row>(staleRows, {"CPU (Tctl/Tdie)", "C", 96}));
    put(maps[0].bytes, 12, old);
    put(maps[0].bytes, 44, uint32_t{3000});
    const auto rowsBefore = classifiedRows;
    restoresBefore = cacheRestores;
    bool alternateRemainedFresh = true;
    for (unsigned i = 0; i < staleReads; ++i) {
        trace.clear();
        alternateRemainedFresh &= monitorReadHWiNFO(result, &reuse) && result.tempC == 72 && trace == "0mquc1mquc";
    }
    std::cout << "Stale primary row classifications across " << staleReads << " reads: " << classifiedRows - rowsBefore << '\n';
    pass("warm alternate skips semantic classification of the stopped primary",
        alternateRemainedFresh && cacheRestores == restoresBefore + staleReads && classifiedRows == rowsBefore);
    trace.clear();
    restoresBefore = cacheRestores;
    maps[0].bytes = sample(fresh, 80);
    pass("a repaired primary wins without inheriting the alternate packet", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 80 && cacheRestores == restoresBefore && trace == "0mquc");
    trace.clear();
    reuse.begin(7);
    pass("the repaired primary cache survives the next read in the same generation", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 80 && cacheRestores == restoresBefore + 1 && trace == "0mquc");
    trace.clear();
    restoresBefore = cacheRestores;
    reuse.begin(8);
    pass("generation change discards the adopted cache", monitorReadHWiNFO(result, &reuse) &&
        result.tempC == 80 && cacheRestores == restoresBefore && trace == "0mquc");
    for (bool dashboard : {true, false}) {
        reset();
        maps[0].bytes = sample(fresh, 96);
        // Extend the declared sensor table into the reading table. Keep all
        // power and temperature reading bytes intact so layout is the only fault.
        put(maps[0].bytes, 28, uint32_t{120});
        pass("a sensor table overlapping readings cannot establish health",
            !monitorReadHWiNFO(result, &reuse, {}, dashboard) && !reuse.hasPacket() && trace == "0mquc123");
        trace.clear();
        maps[2].bytes = sample(fresh, 72);
        pass("an overlapping primary table yields to the healthy alternative",
            monitorReadHWiNFO(result, &reuse, {}, dashboard) && result.packagePower == 43 &&
            (dashboard ? result.tempC == 72 : !result.cpuTempValid) && trace == "0mquc12mquc");
    }
    const auto setSlot=[](auto& bytes,std::size_t row,uint32_t slot){
        uint32_t readingOffset=0,readingSize=0;
        std::memcpy(&readingOffset,bytes.data()+32,4);
        std::memcpy(&readingSize,bytes.data()+36,4);
        put(bytes,readingOffset+row*readingSize+4,slot);
    };
    for (bool dashboard : {true, false}) {
        reset();maps[0].bytes=sample(fresh,61);
        setSlot(maps[0].bytes,0,UINT32_MAX);setSlot(maps[0].bytes,1,UINT32_MAX);
        pass("every reading with an invalid slot cannot establish health",
            !monitorReadHWiNFO(result,&reuse,{},dashboard)&&!reuse.hasPacket()&&trace=="0mquc123");
        trace.clear();maps[2].bytes=sample(fresh,72);
        pass("a primary with no attributable reading cannot hide an alternative",
            monitorReadHWiNFO(result,&reuse,{},dashboard)&&result.packagePower==43&&trace=="0mquc12mquc");
        reset();maps[0].bytes=sample(fresh,61);
        pass("valid rows prime the slow publication cache",
            monitorReadHWiNFO(result,&reuse,{},dashboard)&&result.cpuPowerValid&&reuse.hasPacket());
        setSlot(maps[0].bytes,1,UINT32_MAX);
        pass("a same-poll invalid power slot withdraws only that reading",
            monitorReadHWiNFO(result,&reuse,{},dashboard)&&!result.cpuPowerValid&&reuse.hasPacket()&&
            (dashboard?result.tempC==61:!result.cpuTempValid));
    }
    reset();maps[0].bytes=sample(old,61);maps[2].bytes=sample(fresh,72);
    pass("stale primary yields to fresh alternative",monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&trace=="0mquc12mquc");
    reset();maps[0].bytes=sample(fresh+1,61);maps[2].bytes=sample(fresh,72);
    pass("one second of clock skew keeps the original primary fast path",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&trace=="0mquc");
    trace.clear();maps[0].bytes=sample(fresh+60,97);
    pass("a future-dated primary cannot shadow a healthy alternate",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&result.producerPollTime==fresh&&trace=="0mquc12mquc");
    trace.clear();restoresBefore=cacheRestores;
    pass("the alternate remains reusable while the primary clock is invalid",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&cacheRestores==restoresBefore+1&&trace=="0mquc12mquc");
    trace.clear();maps[2]={};
    pass("a lone future-dated table stays readable but not reusable as fresh",
        monitorReadHWiNFO(result,&reuse)&&result.sharedOk&&result.producerPollTime==fresh+60&&!reuse.hasPacket());
    trace.clear();maps[0].bytes=sample(fresh,63);
    pass("a corrected clock restores primary data immediately",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==63&&result.producerPollTime==fresh&&trace=="0mquc");
    reset();maps[0].bytes=sample(0,61);
    pass("a readable zero timestamp carries stall evidence but cannot establish health",
        monitorReadHWiNFO(result,&reuse)&&result.sharedOk&&result.producerPollTime==0&&
        !monitorHwHealthyVerdict(true,result.sharedOk,result.producerPollTime,true)&&!reuse.hasPacket());
    maps[2].bytes=sample(fresh,72);
    pass("zero timestamp cannot shadow a healthy alternate",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&result.producerPollTime==fresh&&reuse.hasPacket());
    reset();
    reuse.begin(21);
    maps[0].bytes=sample(fresh,61);
    pass("the collector generation starts with a cached primary",monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&reuse.hasPacket());
    maps[0].bytes=sample(old,61);
    maps[2].bytes=sample(fresh,72);
    trace.clear();
    pass("a fresh alternate takes ownership after the primary stops updating",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&reuse.hasPacket()&&trace=="0mquc12mquc");
    trace.clear();
    restoresBefore=cacheRestores;
    reuse.begin(21);
    pass("source switch preserves reuse across iterations of the same collector generation",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&cacheRestores==restoresBefore+1&&trace=="0mquc12mquc");
    trace.clear();
    restoresBefore=cacheRestores;
    reuse.begin(22);
    pass("new collector generation reparses the alternate without reviving the old packet",
        monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&reuse.hasPacket()&&cacheRestores==restoresBefore&&trace=="0mquc12mquc");
    reset();maps[0].bytes=sample(old,61);maps[2].bytes=sample(old+1,72);maps[3].bytes=sample(old+1,73);
    pass("newest stale wins; equal stamp preserves order",monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&
        result.producerPollTime==old+1&&!reuse.hasPacket()&&trace=="0mquc12mquc3mquc");
    for (const bool attributable : {true, false}) {
        reset();
        maps[1].bytes=sample(fresh,72);
        pass("the alternate is warm before both sources stop updating",
            monitorReadHWiNFO(result,&reuse)&&result.tempC==72&&reuse.hasPacket());
        maps[0].bytes=sample(old,61);
        maps[1].bytes=sample(old,72);
        if (!attributable) {
            const uint32_t table=48+32*268;
            put(maps[0].bytes,table+4,uint32_t{32});
            put(maps[0].bytes,table+316+4,uint32_t{32});
        }
        trace.clear();
        pass(attributable ? "deferred stale retains full evidence and original equal-stamp ordering"
                          : "deferred stale with no attributable row cannot supply recovery evidence",
             monitorReadHWiNFO(result,&reuse)&&result.sharedOk&&result.tempC==(attributable?61:72)&&
             result.producerPollTime==old&&!reuse.hasPacket()&&trace=="0mquc1mquc230mquc");
    }
    reset();
    maps[1].bytes=sample(fresh,72);
    pass("warm alternate before a primary timestamp changes during the header read",
         monitorReadHWiNFO(result,&reuse)&&reuse.hasPacket());
    maps[0].bytes=sample(fresh-6,61);
    changing=maps[0].bytes.data();mutations=1;
    trace.clear();
    pass("the primary can return immediately when its stale timestamp advances during the check",
         monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&result.producerPollTime==fresh-5&&trace=="0mqsuc");
    reset();maps[0].bytes=sample(fresh,61);maps[0].badView=true;maps[1].bytes=sample(fresh,62);maps[1].badQuery=true;
    maps[3].bytes=sample(fresh,73);
    pass("view and query failure release handles before fallback",monitorReadHWiNFO(result,&reuse)&&result.tempC==73&&trace=="0mc1mquc23mquc");
    reset();maps[0].bytes=sample(fresh,61);changing=maps[0].bytes.data();mutations=1;
    pass("unstable parse retries with a new packet",monitorReadHWiNFO(result,&reuse)&&result.tempC==61&&
        result.producerPollTime==(fresh^1)&&trace=="0mqsuc");
    reset();maps[0].bytes=sample(fresh,61);changing=maps[0].bytes.data();mutations=1;
    uint32_t rowsOffset=0;std::memcpy(&rowsOffset,changing+32,sizeof(rowsOffset));removedLabel=changing+rowsOffset+12;
    pass("discarded attempt cannot leak temperature into successful retry",monitorReadHWiNFO(result,&reuse)&&
        !result.cpuTempValid&&result.tempC==0&&result.packagePower==43&&trace=="0mqsuc");
    reset();maps[0].bytes=sample(fresh,61);changing=maps[0].bytes.data();mutations=3;maps[1].bytes=sample(fresh,62);
    pass("three unstable parses release before alternative without a terminal wait",monitorReadHWiNFO(result,&reuse)&&result.tempC==62&&trace=="0mqssuc1mquc");
    reset();maps[3].bytes=sample(fresh,71);changing=maps[3].bytes.data();mutations=3;
    pass("last unstable mapping closes immediately and never publishes attempted data",
        !monitorReadHWiNFO(result,&reuse)&&result.tempC==62&&!reuse.hasPacket()&&trace=="0123mqssuc");
    reset();maps[0].bytes=sample(fresh,61);maps[0].bytes[0]=0;
    pass("total failure preserves caller packet and drops reuse",!monitorReadHWiNFO(result,&reuse)&&result.tempC==62&&!reuse.hasPacket()&&trace=="0mquc123");
    for (const uint32_t period : {3000u, 500u, 1000u}) {
        const auto name = [period](const char* test) {
            return std::to_string(period) + " ms: " + test;
        };
        for (const bool changesMetadata : {true, false}) {
            reset();maps[0].bytes=sample(fresh,61);put(maps[0].bytes,44,period);
            if (changesMetadata) {
                changingSensorName=reinterpret_cast<char*>(maps[0].bytes.data()+48+8);
                sensorChanges=1;
            }
            cadenceChange=correctSensorAndPower;
            pass(name(changesMetadata ? "same-stamp metadata and power correction retries"
                                      : "same-stamp power-only correction retries").c_str(),
                monitorReadHWiNFO(result,&reuse)&&result.cpuTempValid&&result.tempC==61&&
                result.packagePower==66&&result.producerPollTime==fresh&&result.producerPeriodMs==period&&
                reuse.hasPacket()==(period==3000)&&trace=="0mqsuc");
        }
        reset();maps[0].bytes=sample(fresh,61);put(maps[0].bytes,44,period);
        maps[1].bytes=sample(fresh,62);put(maps[1].bytes,44,period);
        changingSensorName=reinterpret_cast<char*>(maps[0].bytes.data()+48+8);
        sensorChanges=3;
        pass(name("persistently changing sensor metadata releases before the healthy alternate").c_str(),
            monitorReadHWiNFO(result,&reuse)&&result.tempC==62&&reuse.hasPacket()==(period==3000)&&trace=="0mqssuc1mquc");
    }
    for (bool cached : {false,true}) {
        reset();
        maps[0].bytes=sample(fresh,61);
        if (cached) {
            pass("cache primed at 3000 ms",monitorReadHWiNFO(result,&reuse)&&reuse.hasPacket());
            trace.clear();
        }
        cadenceChange=switchCadence;
        pass(cached?"same-stamp cadence changes retry across a cache hit":"cold cadence changes retry with a new packet",
            monitorReadHWiNFO(result,&reuse)&&result.packagePower==66&&result.producerPeriodMs==500&&
            result.producerPollTime==fresh&&trace=="0mqsuc");
    }
    if(argc>1&&std::string_view(argv[1])=="--live"){
        simulated=false;reset();
        const bool ok=monitorReadHWiNFO(result,&reuse);
        pass("local HWiNFO shares a fresh, valid temperature packet",ok&&result.sharedOk&&result.cpuTempValid&&
            result.producerPollTime&&monitorProducerAgeMs(result.producerPollTime,(unsigned long long)(sgNowEpoch()*1000))<
                monitorFreshnessThresholdMs(result.producerPeriodMs));
        std::cout<<"Local poll period "<<result.producerPeriodMs<<" ms; CPU temperature "<<result.tempC<<" C\n";
        NativeMonitorHw topOnly;
        pass("local top-only read keeps a valid temperature packet",monitorReadHWiNFO(topOnly,&reuse,{},true,false)&&
            topOnly.sharedOk&&topOnly.cpuTempValid&&topOnly.producerPeriodMs==result.producerPeriodMs&&
            !topOnly.fpsSensor&&topOnly.displayedSensorIndex==UINT32_MAX);
        NativeMonitorHw frame;
        pass("local frame-only read preserves health and skips dashboard data",monitorReadHWiNFO(frame,&reuse,{},false)&&
            frame.sharedOk&&!frame.cpuTempValid&&frame.producerPollTime&&frame.producerPeriodMs==result.producerPeriodMs);
        if(argc>2&&std::string_view(argv[2])=="--fps-targets"){
            // Diagnostic only. Keep application paths and arbitrary captions out of the report.
            const auto classify=[](std::string_view caption){
                using namespace ymcc::monitorpresented;
                if(targetMatches(caption,L"dwm"))return "desktop";
                if(targetMatches(caption,L"ChatGPT"))return "chat";
                if(targetMatches(caption,L"JianyingPro"))return "editor";
                if(targetMatches(caption,L"steam++"))return "accelerator";
                if(targetMatches(caption,L"METAPHOR"))return "metaphor";
                if(targetMatches(caption,L"javaw"))return "javaw";
                return "other-or-unknown";
            };
            unsigned distinct=0,foreign=0;
            std::uint64_t last=0;
            for(unsigned i=0;i<13;++i){
                if(i)Sleep(1000);
                NativeMonitorHw current;
                if(!monitorReadHWiNFO(current,&reuse,{},false)||!current.sharedOk||current.producerPollTime<=last)continue;
                last=current.producerPollTime;
                ++distinct;
                const auto report=[&](const char* lane,std::string_view caption,double avg){
                    using namespace ymcc::monitorpresented;
                    const bool other=match(caption,L"metaphor")==TargetMatch::Foreign &&
                                     match(caption,L"javaw")==TargetMatch::Foreign;
                    if(avg>=1 && other){
                        ++foreign;
                    }
                    std::cout<<"poll="<<last<<" "<<lane<<" target="<<classify(caption)<<" foreign="<<other<<" avg="<<avg<<"\n";
                };
                report("presented",current.fpsTargetCaption.data(),current.fps);
                report("displayed",current.displayedTargetCaption.data(),current.displayedFps);
            }
            std::cout<<"distinctPolls="<<distinct<<" checkedBackgroundRows="<<foreign<<"\n";
            pass("live FPS background coverage",distinct>=2 && foreign>0);
        }
    }
    std::cout<<tests<<" passed, "<<failures<<" failed\n";
    return failures?2:0;
}
`;
fs.writeFileSync(path.join(out, 'reader.cpp'), parser + fixture, {flag:'wx'});
const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
const batch = calibrationToolchainPreamble(vcvars, {boundInheritedPath:true}) + [
  'cl /nologo /std:c++20 /utf-8 /O2 /EHsc /W4 reader.cpp',
  'if errorlevel 1 exit /b %errorlevel%',
  `reader.exe${process.argv.includes('--live') ? (process.argv.includes('--fps-targets')?' --live --fps-targets':' --live') : ''}`,
  'exit /b %errorlevel%',
  '',
].join('\r\n');
fs.writeFileSync(path.join(out, 'run.cmd'), batch, {flag:'wx'});
const run = spawnSync('cmd.exe', ['/d','/c','run.cmd'], {...options, cwd:out});
const log = (run.stdout ?? '') + (run.stderr ?? '');
if (receiptDir) {
  assert(Buffer.byteLength(log,'utf8')<=1024*1024,'Reader receipt exceeds 1 MiB');
  fs.writeFileSync(path.join(receiptDir, 'RESULT.log'), log, {flag:'wx'});
}
console.log((receiptDir ?? out) + '\n' + log);
assert.ifError(run.error);
assert.equal(run.status, 0);
});

if (explicit) {
  withFreshFixtureOutput(explicit, runReader, {boundedOutput:true});
} else {
  runReader(null);
}
