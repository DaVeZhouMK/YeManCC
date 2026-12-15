// Complete before/current native parsers, snapshot serves and cache pulses.
// Only synthetic mapped rows/cache state; no live mappings, APIs or CPU timing.
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import { resolveHwinfoInput, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = process.cwd();
const r = root.replaceAll('\\', '/');
const historicalOutput = path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/native-consumption-20261015');
const requestedOutput = process.env.YMCC_MONITOR_NATIVE_CONSUMPTION_OUT;
const requestedBaseline = process.env.YMCC_MONITOR_NATIVE_CONSUMPTION_BASELINE ??
    path.join(requestedOutput || historicalOutput, 'before/native/main.cpp');
const baseline = resolveHwinfoInput(requestedBaseline);
const currentPath = path.join(root, 'native/main.cpp');
const old = fs.readFileSync(baseline, 'utf8');
const current = fs.readFileSync(currentPath, 'utf8');
assert.notEqual(old, current, 'Historical parser comparison requires independent before and current sources');

function cut(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j);}
const structure=cut(current,'struct NativeMonitorHw {','\n};')+'\n};';
const state=cut(current,'struct MonitorSnapshotState {','\n};')+'\n};';
const publisher=cut(current,'static std::string nativeMonitorTopPayloadText(','\nstatic ymcc::monitorgpu::StickySelection g_monitorGpuSelection');
const blocks=s=>({parser:cut(s,'static bool monitorParseHWiNFOView(','static bool monitorReadHWiNFO('),serve:cut(s,'static json monitorSnapshotServeFn(','static bool nativeMonitorOutputsExist();'),pulse:cut(s,'static void monitorHudPulseTick()','static ymcc::desktophud::Carrier g_desktopMonitorHud;')});
const before=blocks(old),after=blocks(current),sourcePins={before:{},after:{}};
const scalar=[];for(const line of structure.split('\n')){const m=line.match(/^\s*(?:double|bool|uint32_t|unsigned long long)\s+([^;]+);/);if(m)for(const declaration of m[1].split(',')){const name=declaration.trim().match(/^(\w+)\s*(?:=|$)/)?.[1];if(name)scalar.push(name)}}assert(scalar.length>30);assert.equal(new Set(scalar).size,scalar.length);
function parserWork(s){s=s.replace('for (uint32_t i = 0; i < before.readingCount; ++i) {','for (uint32_t i = 0; i < before.readingCount; ++i) { ++primaryRows;');s=s.replaceAll('for(uint32_t i=0;i<before.readingCount;++i){','for(uint32_t i=0;i<before.readingCount;++i){ ++secondaryRows;');assert(s.includes('++primaryRows')&&s.includes('++secondaryRows'));return s;}
const namespace=(name,b)=>`namespace ${name} {static std::size_t primaryRows=0,secondaryRows=0;${parserWork(b.parser)}
static std::mutex g_monitorSnapshotMx,g_nativeMonitorMx;static MonitorSnapshotState g_monitorSnapshot;static bool g_nativeMonitorTop=false,g_nativeMonitorFps=false;static std::atomic<unsigned long long> g_monitorRelayEpoch{0},g_monitorSnapshotServes{0},g_monitorSnapshotOversizeDrops{0};static unsigned long long session=1;static unsigned long long nativeMonitorSessionId(){return session;}
${b.serve}
static std::string g_monitorHudPulseNonce;static ULONGLONG g_monitorHudPulseDeadline=0;static UINT g_monitorHudPulseInterval=1000;static std::atomic<bool> g_monitorFastFrames{false};static HWND g_hwnd=nullptr;static constexpr UINT_PTR MONITOR_HUD_PULSE_TIMER_ID=0x594d;
${b.pulse}
}`;
const code=String.raw`
#define NOMINMAX
#include <windows.h>
#include <array>
#include <atomic>
#include <mutex>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <limits>
#include <new>
#include <random>
#include <string>
#include <string_view>
#include <vector>
#include "${r}/deps/json/json.hpp"
#include "${r}/native/monitor_frame_time.h"
#include "${r}/native/monitor_gpu_selection.h"
#include "${r}/native/monitor_freshness.h"
#include "${r}/native/monitor_low_slots.h"
#include "${r}/native/monitor_filesystem_rates.h"
#include "${r}/native/monitor_fan_receipt.h"
#include "${r}/native/monitor_battery_energy.h"
#include "${r}/native/monitor_rtss_global.h"
#include "${r}/native/monitor_snapshot_contract.h"
using json=nlohmann::json;
static bool track=false;static std::size_t allocations=0,allocationBytes=0;
void* operator new(std::size_t size){if(track){++allocations;allocationBytes+=size;}if(void* p=std::malloc(size?size:1))return p;throw std::bad_alloc();}
void* operator new[](std::size_t size){return ::operator new(size);}void operator delete(void* p)noexcept{std::free(p);}void operator delete[](void* p)noexcept{std::free(p);}void operator delete(void* p,std::size_t)noexcept{std::free(p);}void operator delete[](void* p,std::size_t)noexcept{std::free(p);}
static int checks=0,parserComparisons=0,serveComparisons=0,pulseComparisons=0;static void check(bool ok,const char* why){++checks;if(!ok){std::cerr<<"FAIL "<<why<<"\n";std::exit(1);}}
static BYTE* mutateView=nullptr;static std::size_t mutationAt=0;static void monitorTestBarrierPause(int p){if(p==3&&mutateView)mutateView[mutationAt]^=1;}
static long long fakeEpochMs=1700000001000LL;static double sgNowEpoch(){return static_cast<double>(fakeEpochMs)/1000.0;}static ULONGLONG fakeTick=1000;static json effects;static ULONGLONG fakeGetTickCount64(){return fakeTick;}static BOOL fakeKillTimer(HWND,UINT_PTR){effects["killed"]=true;return TRUE;}static UINT_PTR fakeSetTimer(HWND,UINT_PTR,UINT interval,TIMERPROC){effects["interval"]=interval;return 1;}static void ipc_emit(const std::string& name,const json& data){effects["event"]=name;effects["data"]=data;}
#define GetTickCount64 fakeGetTickCount64
#define KillTimer fakeKillTimer
#define SetTimer fakeSetTimer
${structure}
${state}
${publisher}
${namespace('before',before)}
${namespace('after',after)}
#undef GetTickCount64
#undef KillTimer
#undef SetTimer
static json device(const ymcc::monitorgpu::Device& d){return {{"id",d.key.id},{"instance",d.key.instance},{"anonymousIndex",d.key.anonymousIndex},{"name",std::string(d.key.name.data())},{"slot",d.sensorIndex},{"power",d.power},{"clock",d.clock},{"load",d.load},{"temperature",d.temperature},{"powerRank",d.powerRank},{"loadRank",d.loadRank},{"memoryUsedRank",d.memoryUsedRank},{"voltage",d.voltage.volts},{"voltageRank",d.voltage.rank},{"memory",{d.memory.used,d.memory.available,d.memory.total,d.memory.load}}};}
static json capture(const NativeMonitorHw& h){json result={${scalar.map(n=>'{' + JSON.stringify(n)+',h.'+n+'}').join(',')}};result["top"]=json::parse(nativeMonitorTopPayloadText(h,true,false,-1,-1,25,1700000000000LL,true));result["gpuRows"]=json::array();for(std::size_t i=0;i<h.gpuReadings.size();++i)result["gpuRows"].push_back(device(h.gpuReadings.at(i)));return result;}
struct Row{std::uint32_t slot=0;std::string label,unit;double value=0,maximum=9999,average=8888;};
template<class T>static void put(std::vector<BYTE>& data,std::size_t at,T value){std::memcpy(data.data()+at,&value,sizeof(value));}
static std::vector<BYTE> buffer(const std::vector<Row>& rows){constexpr std::uint32_t sensors=40,size=268,offset=48; /* Mixed fixtures use slots 0..39; all must be declared. */const std::uint32_t ro=offset+sensors*size,rs=316;std::vector<BYTE> data(ro+rows.size()*rs);put(data,0,0x53695748u);put(data,4,2u);put(data,8,1u);put(data,12,1700000000ULL);put(data,20,offset);put(data,24,size);put(data,28,sensors);put(data,32,ro);put(data,36,rs);put(data,40,static_cast<std::uint32_t>(rows.size()));put(data,44,1000u);for(std::uint32_t i=0;i<sensors;++i){put(data,offset+i*size,i+1);put(data,offset+i*size+4,i);const auto text=std::string(i==2?"dGPU [#0]: NVIDIA GeForce RTX 5080":"System group ")+std::to_string(i);std::memcpy(data.data()+offset+i*size+8,text.data(),text.size());}for(std::size_t i=0;i<rows.size();++i){const auto& row=rows[i];const auto base=ro+i*rs;put(data,base+4,row.slot);std::memcpy(data.data()+base+12,row.label.data(),std::min<std::size_t>(128,row.label.size()));std::memcpy(data.data()+base+268,row.unit.data(),std::min<std::size_t>(16,row.unit.size()));put(data,base+284,row.value);put(data,base+300,row.maximum);put(data,base+308,row.average);}return data;}
static void compare(std::vector<BYTE> data,std::size_t mapped=SIZE_MAX,int mutation=-1,bool seeded=false){auto left=data,right=data;NativeMonitorHw a,b;if(seeded){a.fpsSensor=b.fpsSensor=true;a.fpsSensorIndex=b.fpsSensorIndex=7;a.fps1SensorIndex=b.fps1SensorIndex=7;a.fps1=b.fps1=99;}bool unstableA=false,unstableB=false;mutationAt=mutation<0?0:std::size_t(mutation);mutateView=mutation<0?nullptr:left.data();const bool okA=before::monitorParseHWiNFOView(left.data(),mapped==SIZE_MAX?left.size():mapped,a,unstableA);mutateView=mutation<0?nullptr:right.data();const bool okB=after::monitorParseHWiNFOView(right.data(),mapped==SIZE_MAX?right.size():mapped,b,unstableB);mutateView=nullptr;check(okA==okB&&unstableA==unstableB,"complete parser admission/header-stability parity");check(capture(a)==capture(b),"complete parser values/slots/publisher/GPU data parity");++parserComparisons;}
static void install(const MonitorSnapshotState& value,bool top,bool fps,unsigned long long session,unsigned long long relay){before::g_monitorSnapshot=after::g_monitorSnapshot=value;before::g_nativeMonitorTop=after::g_nativeMonitorTop=top;before::g_nativeMonitorFps=after::g_nativeMonitorFps=fps;before::session=after::session=session;before::g_monitorRelayEpoch=after::g_monitorRelayEpoch=relay;}
static MonitorSnapshotState seed(bool large=false){MonitorSnapshotState s;s.valid=true;s.generation=7;s.seq=21;s.collectedAt=1700000000100LL;s.heartbeatAt=1700000000000LL;s.hwinfoOkAt=1699999999900LL;s.topText=large?"{\"cpuUsage\":25,\"padding\":\""+std::string(16000,'T')+"\"}":"{\"cpuUsage\":25,\"note\":\"中文 / \\\" / \\\\ / \\n\"}";s.fpsText=large?"{\"frameTimeSource\":\"rtss-current-frame\",\"padding\":\""+std::string(8000,'F')+"\"}":"{\"fps\":117}";return s;}
static json pulse(bool current,const MonitorSnapshotState& s,bool fast,bool expired,bool nonce=true){install(s,true,true,42,8);fakeTick=1000;effects=json::object();if(current){after::g_monitorHudPulseNonce=nonce?"native-consumption-pulse-nonce":"";after::g_monitorHudPulseDeadline=expired?1000:9000;after::g_monitorFastFrames=fast;after::g_monitorHudPulseInterval=1000;after::monitorHudPulseTick();effects["nonce"]=after::g_monitorHudPulseNonce;effects["fast"]=after::g_monitorFastFrames.load();effects["storedInterval"]=after::g_monitorHudPulseInterval;}else{before::g_monitorHudPulseNonce=nonce?"native-consumption-pulse-nonce":"";before::g_monitorHudPulseDeadline=expired?1000:9000;before::g_monitorFastFrames=fast;before::g_monitorHudPulseInterval=1000;before::monitorHudPulseTick();effects["nonce"]=before::g_monitorHudPulseNonce;effects["fast"]=before::g_monitorFastFrames.load();effects["storedInterval"]=before::g_monitorHudPulseInterval;}return effects;}
template<class F>static json count(F fn){track=false;fn();allocations=allocationBytes=0;track=true;for(int i=0;i<200;++i)fn();track=false;return {{"allocations",allocations},{"bytes",allocationBytes}};}
int main(int argc,char** argv){check(argc==2,"report path required");json cases=json::array(),work=json::object();
 std::vector<Row> simple={{7,"Framerate Presented (1% low)","FPS",88},{2,"GPU Power","W",180},{1,"CPU Package Power","W",30},{7,"Framerate Presented (avg)","FPS",120},{7,"Framerate 1% Low","FPS",40},{7,"Framerate Presented (0.1% low)","FPS",10},{7,"Framerate Displayed (1% low)","FPS",20},{7,"Frame Time Presented (avg)","ms",8.3},{7,"Framerate Presented (1% low)","FPS",89},{3,"Physical Memory Used","MB",8192},{3,"Physical Memory Available","MB",24576}};compare(buffer(simple));
 for(int i=0;i<40;++i){auto rows=simple;std::rotate(rows.begin(),rows.begin()+i%rows.size(),rows.end());compare(buffer(rows),SIZE_MAX,-1,i%2);}cases.push_back("row reordering, exact-vs-legacy priority, duplicate LOW last-row, Displayed/0.1% excluded, seeded outputs");
 std::mt19937 rng(0x5a31c019);const std::vector<std::string> labels={"Framerate Presented (avg)","Framerate Presented (1% low)","Framerate 1% Low","Framerate Presented (0.1% low)","Framerate Presented (1%)","Framerate Displayed (1% low)","Frame Time Presented (avg)","CPU Package Power","CPU (Tctl/Tdie)","GPU Power","GPU Core Load","Physical Memory Used","Physical Memory Available","Current DL rate",std::string(128,'X'),"fRaMeRaTe PrEsEnTeD (1% LoW)"},units={"FPS","fps","ms","W","MB","%","KB/s","wrong"};const std::vector<double> values={0,-1,1,88,120,1000000,1000001,std::numeric_limits<double>::quiet_NaN(),std::numeric_limits<double>::infinity(),12.5};
 for(int k=0;k<2000;++k){std::vector<Row> rows;for(unsigned i=0,n=1+rng()%70;i<n;++i)rows.push_back({rng()%40,labels[rng()%labels.size()],units[rng()%units.size()],values[rng()%values.size()]});compare(buffer(rows),SIZE_MAX,-1,k%3==0);}cases.push_back("2000 mixed native tables: full payload/primitive/GPU output equivalence, invalid units/readings and unrecognized slots");
 std::vector<Row> many;for(unsigned i=0;i<40;++i)many.push_back({i,"Framerate Presented (1% low)","FPS",double(i)});many.push_back({39,"Framerate Presented (avg)","FPS",100});compare(buffer(many));before::secondaryRows=after::secondaryRows=0;compare(buffer(many));check(after::secondaryRows==before::secondaryRows&&after::secondaryRows==many.size(),"overflow falls back to original full-slot semantics");cases.push_back("more than 16 exact-LOW slots retains original full scan through fixed-memory fallback");
 auto malformed=buffer(simple);for(std::size_t bound:{std::size_t(0),std::size_t(12),std::size_t(43),malformed.size()-1})compare(malformed,bound);for(std::size_t off:{0u,4u,8u,12u,20u,24u,28u,32u,36u,40u,44u}){auto bad=malformed;put(bad,off,0xffffffffu);compare(bad);}for(int off:{0,4,8,12,20,24,28,32,36,40})compare(malformed,SIZE_MAX,off);cases.push_back("truncated/oversized headers and mutation at every consistency stamp retain exact rejection/unstable output");
 for(unsigned countRows:{463u,8192u,100000u}){std::vector<Row> rows(countRows,{0,"unrelated diagnostic row","",0});rows[1]={7,"Framerate Presented (1% low)","FPS",88};rows.back()={7,"Framerate Presented (avg)","FPS",120};before::primaryRows=before::secondaryRows=after::primaryRows=after::secondaryRows=0;compare(buffer(rows));work["parserRows"].push_back({{"readings",countRows},{"before",before::primaryRows+before::secondaryRows},{"after",after::primaryRows+after::secondaryRows}});check(after::secondaryRows==0&&after::primaryRows==countRows&&before::secondaryRows==countRows,"normal tables avoid second scan");}cases.push_back("463/8192/100000-row working counts halve read-table visits with exact parsed equivalence");
 const auto normal=buffer(simple);auto parseBefore=[&]{NativeMonitorHw h;bool unstable=false;before::monitorParseHWiNFOView(normal.data(),normal.size(),h,unstable);};auto parseAfter=[&]{NativeMonitorHw h;bool unstable=false;after::monitorParseHWiNFOView(normal.data(),normal.size(),h,unstable);};work["parserAllocations"]={{"before",count(parseBefore)},{"after",count(parseAfter)}};check(work["parserAllocations"]["after"]["allocations"]<=work["parserAllocations"]["before"]["allocations"],"no per-parse allocation introduced by LOW cache");
 for(int k=0;k<2500;++k){auto s=seed(k%2);s.valid=rng()%2;s.generation=rng();s.seq=rng();s.hwDown=rng()%2;if(k%5==0)s.topText.clear();if(k%7==0)s.fpsText.clear();const bool top=rng()%2,fps=rng()%2;const auto id=rng(),epoch=rng();install(s,top,fps,id,epoch);const auto servesA=before::g_monitorSnapshotServes.load(),servesB=after::g_monitorSnapshotServes.load();auto a=before::monitorSnapshotServeFn(),b=after::monitorSnapshotServeFn();check(a==b&&a.dump()==b.dump(),"snapshot complete response bytes and live-latch/session/relay parity");check(before::g_monitorSnapshotServes==servesA+1&&after::g_monitorSnapshotServes==servesB+1,"serve counters increment once");check(before::g_monitorSnapshot.topText==s.topText&&after::g_monitorSnapshot.topText==s.topText&&before::g_monitorSnapshot.fpsText==s.fpsText&&after::g_monitorSnapshot.fpsText==s.fpsText,"moved response strings never move the publisher-owned cache");b["top"]="consumer edit";check(after::g_monitorSnapshot.topText==s.topText,"consumer owns response string");++serveComparisons;}cases.push_back("2500 complete snapshot responses: exact JSON/bytes, independent live latches, no source mutation and independent return ownership");
 for(const auto& s:{seed(false),seed(true),MonitorSnapshotState{}})for(bool fast:{false,true})for(bool expired:{false,true})for(bool nonce:{false,true}){auto a=pulse(false,s,fast,expired,nonce),b=pulse(true,s,fast,expired,nonce);check(a==b&&a.dump()==b.dump(),"complete pulse event/lease/200ms-vs-1s cadence effects parity");++pulseComparisons;}cases.push_back("24 complete native cache-pulse paths preserve nonce lease, silent expiration, fast-mode and event bytes");
 // An alive transport cannot make a stopped native worker's cached curve fresh.
 {auto s=seed(true);fakeEpochMs=s.collectedAt+5999;const auto freshBefore=pulse(false,s,true,false),freshAfter=pulse(true,s,true,false);check(freshBefore==freshAfter,"last fresh cache millisecond retains cadence/event");fakeEpochMs=s.collectedAt+6000;const auto staleBefore=pulse(false,s,true,false),staleAfter=pulse(true,s,true,false);check(staleBefore["storedInterval"]==200&&staleAfter["storedInterval"]==1000,"stalled worker cache downgrades from 5Hz to 1Hz");check(staleBefore["data"]==staleAfter["data"],"stale cache cadence change never rewrites observation/expiry or event data");work["stalledCacheIntervalMs"]={{"before",200},{"after",1000}};fakeEpochMs=s.collectedAt-1;check(pulse(true,s,true,false)["storedInterval"]==1000,"future cache timestamp cannot request fast mode");fakeEpochMs=1700000001000LL;check(pulse(true,s,true,false)["storedInterval"]==200,"genuine recent publication restores 5Hz");}cases.push_back("stalled/future native cache marker cannot keep 5Hz pulse; fresh recovery and event values preserved");
 install(seed(true),true,true,42,8);work["snapshotServe"]={{"before",count([]{auto value=before::monitorSnapshotServeFn();})},{"after",count([]{auto value=after::monitorSnapshotServeFn();})}};check(work["snapshotServe"]["after"]["allocations"]<work["snapshotServe"]["before"]["allocations"]&&work["snapshotServe"]["after"]["bytes"]<work["snapshotServe"]["before"]["bytes"],"snapshot string moves remove measured allocations");
 work["cachePulse"]={{"before",count([]{pulse(false,seed(true),true,false);})},{"after",count([]{pulse(true,seed(true),true,false);})}};check(work["cachePulse"]["after"]["allocations"]<work["cachePulse"]["before"]["allocations"]&&work["cachePulse"]["after"]["bytes"]<work["cachePulse"]["before"]["bytes"],"pulse tree/string moves remove measured allocations");
 json result={{"ok",true},{"checks",checks},{"cases",cases},{"parserComparisons",parserComparisons},{"serveComparisons",serveComparisons},{"pulseComparisons",pulseComparisons},{"operations",work},{"scope","Actual complete current/baseline native functions with synthetic buffers/cache/lease. Work/allocation counts only; no live mappings, process or hardware APIs, CPU percentages or timing benchmark."}};std::ofstream(argv[1])<<result.dump(2);std::cout<<result.dump(2)<<"\n";
}
`;
const receiptNames = ['RESULT.json', 'TEST-SOURCE-PINS.json', 'COMPILE-RUN.log'];
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

function runFixture(receiptDir) {
    if (receiptDir) {
        for (const name of receiptNames) {
            assert(!fs.existsSync(path.join(receiptDir, name)), `Refusing to overwrite native consumption receipt: ${name}`);
        }
    }
    return withHwinfoFixtureOutput(undefined, 'native-consumption', (task, env) => {
        for (const key of Object.keys(env)) {
            if (/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key)) delete env[key];
        }
        env.VSCMD_SKIP_SENDTELEMETRY = '1';
        const local = name => path.join(task, name);
        fs.writeFileSync(local('native-consumption.cpp'), code);
        const preamble = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
        fs.writeFileSync(local('build-and-run.cmd'), preamble + [
            'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /MT /O2 native-consumption.cpp /Fe:native-consumption.exe',
            'if errorlevel 1 exit /b %ERRORLEVEL%',
            'native-consumption.exe RESULT.json',
            'exit /b %ERRORLEVEL%',
            '',
        ].join('\r\n'));
        const run = cp.spawnSync('cmd.exe', ['/d', '/c', 'build-and-run.cmd'], {
            cwd: task, env, windowsHide: true, encoding: 'utf8', timeout: 90000, maxBuffer: 3e6,
        });
        if (run.error) throw run.error;
        const diagnostic = (run.stdout ?? '') + (run.stderr ?? '');
        if (receiptDir) fs.writeFileSync(path.join(receiptDir, 'COMPILE-RUN.log'), diagnostic, { flag: 'wx' });
        assert.equal(run.status, 0, diagnostic);
        const result = JSON.parse(fs.readFileSync(local('RESULT.json'), 'utf8'));
        assert(result.ok);
        assert.equal(fs.readFileSync(baseline, 'utf8'), old, 'Historical baseline changed during replay');
        assert.equal(fs.readFileSync(currentPath, 'utf8'), current, 'Current main.cpp changed during replay');
        if (receiptDir) {
            for (const [side, parts] of Object.entries({ before, after })) {
                sourcePins[side] = Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, sha(value)]));
            }
            const pins = {
                functions: sourcePins,
                baseline: sha(old),
                current: sha(current),
                header: sha(fs.readFileSync('native/monitor_low_slots.h')),
                primitiveFields: scalar,
            };
            fs.writeFileSync(path.join(receiptDir, 'TEST-SOURCE-PINS.json'), JSON.stringify(pins, null, 2), { flag: 'wx' });
            fs.copyFileSync(local('RESULT.json'), path.join(receiptDir, 'RESULT.json'), fs.constants.COPYFILE_EXCL);
        }
        console.log(JSON.stringify({
            ok: result.ok, cases: result.cases.length, parserComparisons: result.parserComparisons,
            serveComparisons: result.serveComparisons, pulseComparisons: result.pulseComparisons, operations: result.operations,
        }, null, 2));
    });
}

if (requestedOutput) withHwinfoFixtureOutput(requestedOutput, 'native-consumption-receipt', runFixture);
else runFixture(null);
