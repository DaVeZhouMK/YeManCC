import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { resolveHwinfoInput, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const root = process.cwd().replaceAll('\\', '/');
const owningHeader = `${root}/native/monitor_hwinfo_manager.h`;
const before = process.env.YMCC_HWINFO_RUNTIME_RACE_BEFORE;
const selectedHeader = before ? resolveHwinfoInput(before) : owningHeader;
const manager = fs.readFileSync(selectedHeader, 'utf8');
const start = manager.indexOf('inline SensorRuntime sensorRuntimeFromView(');
const end = manager.indexOf('inline std::optional<Proof> sharedProof(', start);
assert(start >= 0 && end > start);
const runtime = manager.slice(start, end);
const seam = 'clockMs()';
assert(runtime.includes(seam));
const fixture = String.raw`
#include <fstream>
#include <iostream>
#include <limits>
#include "monitor_hwinfo_manager.h"
using namespace ymcc::hwinfo;
namespace fixture {
namespace monitortemperature = ymcc::monitortemperature;
namespace monitorvoltage = ymcc::monitorvoltage;
struct Mapping {
    static constexpr unsigned groups=48, groupSize=268, rows=groups+3*groupSize, rowSize=460;
    static constexpr std::uint64_t epochMs=1700000000000ull;
    static constexpr unsigned pcieRows=29;
    std::array<unsigned char,rows+(2+pcieRows)*rowSize> bytes{};
    template<class T> void write(std::size_t offset,T value) {
        std::memcpy(bytes.data()+offset,&value,sizeof(value));
    }
    explicit Mapping(unsigned period=3000) {
        write(0,0x53695748u); write(4,2u); write(8,1u); write(12,epochMs/1000);
        write(20,groups); write(24,groupSize); write(28,3u);
        write(32,rows); write(36,rowSize); write(40,2u); write(44,period);
        write(groups,0xF0000FF0u);
        write(groups+groupSize,0xF0000302u);
        write(groups+2*groupSize,0xF7067010u);
    }
    void addPcieDiagnostics() {
        write(groups,0xE0002000u);
        write(40,2u+pcieRows);
        for(unsigned i=0;i<pcieRows;++i){
            const auto offset=rows+(2+i)*rowSize;
            write(offset,8u);
            write(offset+4,0u);
            write(offset+8,0x08000080u+i);
        }
    }
    void fallback(unsigned row,unsigned kind,unsigned id,const char* label,const char* unit,double value) {
        const auto offset=rows+row*rowSize;
        write(offset,kind); write(offset+4,2u); write(offset+8,id); write(offset+284,value);
        std::memcpy(bytes.data()+offset+12,label,std::strlen(label)+1);
        std::memcpy(bytes.data()+offset+444,unit,std::strlen(unit)+1);
    }
};
unsigned clockCalls=0;
std::function<void()> clockMutation;
unsigned mutationCall=2;
static std::uint64_t readClock() {
    if (++clockCalls==mutationCall && clockMutation) clockMutation();
    return Mapping::epochMs;
}
${runtime.replaceAll(seam, 'fixture::readClock()')}

int run(const char* output) {
    using enum SensorRuntime;
    Json cases=Json::array();
    bool all=true;
    const auto runCase=[&](const char* name,Mapping& map,SensorRuntime expected,
                           std::function<void()> mutation={},unsigned at=2,bool retain=false,bool expectSameHeader=false) {
        const auto before=proofFromView(map.bytes.data(),map.bytes.size(),0,0,Mapping::epochMs);
        if(!before)throw std::runtime_error("Fixture requires an initially readable publication");
        clockCalls=0;
        mutationCall=at;
        clockMutation=std::move(mutation);
        const auto observed=fixture::sensorRuntimeFromView(map.bytes.data(),map.bytes.size(),*before,true,0,retain);
        const auto after=proofFromView(map.bytes.data(),map.bytes.size(),0,0,Mapping::epochMs);
        const bool ok=observed==expected&&(!expectSameHeader||(before==after&&clockCalls==2));
        all=all&&ok;
        cases.push_back({{"name",name},{"ok",ok},{"state",static_cast<int>(observed)},
            {"expected",static_cast<int>(expected)},{"clockReads",clockCalls},{"sameHeader",before==after}});
        clockMutation={};
    };
    Mapping stable;
    runCase("stable slow publication confirms suppression",stable,Suppressed);
    Mapping fast(500);
    runCase("stable 500 ms publication confirms suppression",fast,Suppressed);
    Mapping publishing;
    publishing.write(Mapping::rows+4,1u);
    runCase("stable managed group still publishing",publishing,Publishing);
    Mapping firstChange;
    runCase("early same-header slot change revokes suppression",firstChange,Unconfirmed,
        [&]{firstChange.write(Mapping::rows+4,1u);},1);
    Mapping lateSlot;
    runCase("late same-header slot change revokes suppression",lateSlot,Unconfirmed,
        [&]{lateSlot.write(Mapping::rows+4,1u);});
    Mapping lateGroup;
    runCase("late same-header group change revokes suppression",lateGroup,Unconfirmed,
        [&]{lateGroup.write(Mapping::groups,0xF0000302u);});
    Mapping invalidSlot;
    runCase("late invalid row is not hidden by another attributable row",invalidSlot,Unconfirmed,
        [&]{invalidSlot.write(Mapping::rows+Mapping::rowSize+4,3u);});
    Mapping header;
    runCase("late layout revision change revokes suppression",header,Unconfirmed,
        [&]{header.write(8,2u);});
    Mapping selective(500);
    selective.fallback(0,1,0x01000007u,"CPU Package","C",65.);
    selective.fallback(1,2,0x02000000u,"Vcore","V",1.1);
    runCase("stable selective B850M publication confirms suppression",selective,Suppressed,{},2,true);
    runCase("late unusable B850M temperature revokes suppression",selective,Unconfirmed,
        [&]{selective.write(Mapping::rows+284,std::numeric_limits<double>::quiet_NaN());},2,true);
    for (const unsigned period : {500u, 3000u}) {
        Mapping diagnostics(period);
        diagnostics.fallback(0,1,0x01000007u,"CPU Package","C",65.);
        diagnostics.fallback(1,2,0x02000000u,"Vcore","V",1.1);
        diagnostics.addPcieDiagnostics();
        const auto prefix = std::to_string(period) + " ms: ";
        const auto checkDiagnostic = [&](const char* name, SensorRuntime expected, std::function<void()> mutation = {}) {
            const auto label = prefix + name;
            runCase(label.c_str(), diagnostics, expected, std::move(mutation), 2, true, true);
        };
        checkDiagnostic("29 PCIe diagnostic rows coexist with selective B850M suppression", Suppressed);
        const auto lastSlot = Mapping::rows+(1+Mapping::pcieRows)*Mapping::rowSize+4;
        checkDiagnostic("late diagnostic row reassignment to a managed group revokes suppression", Unconfirmed,
            [&]{diagnostics.write(lastSlot,1u);});
        diagnostics.write(lastSlot,0u);
        checkDiagnostic("late diagnostic group reclassification revokes suppression", Unconfirmed,
            [&]{diagnostics.write(Mapping::groups,0xF0000302u);});
        diagnostics.write(Mapping::groups,0xE0002000u);
        checkDiagnostic("restored diagnostics allow suppression to be confirmed again", Suppressed);
    }
    std::ofstream(output)<<Json{{"ok",all},{"cases",cases}}.dump(2);
    return all?0:1;
}
}
int main(int argc,char**argv) { return argc==2?fixture::run(argv[1]):2; }
`;

await withHwinfoFixtureOutput(process.env.YMCC_HWINFO_RUNTIME_RACE_OUT, 'saving-runtime-race', (out, env) => {
    assert.equal(fs.readdirSync(out).length, 0);
    for (const key of Object.keys(env)) if (/^(CL|_CL_|LINK|_LINK_|VSCMD_DEBUG)$/i.test(key)) delete env[key];
    const file = name => `${out}/${name}`;
    fs.writeFileSync(file('runtime.cpp'), fixture);
    fs.writeFileSync(file('build.cmd'), calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat') +
        `cl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE /I"${root}/native" runtime.cpp /Fe:runtime.exe /link advapi32.lib shell32.lib ole32.lib\r\nexit /b %ERRORLEVEL%\r\n`);
    const run = (exe, args) => spawnSync(exe, args, { cwd: out, env, windowsHide: true, encoding: 'utf8', timeout: 60000 });
    const build = run('cmd.exe', ['/d', '/c', 'build.cmd']);
    fs.writeFileSync(file('build.log'), (build.stdout ?? '') + (build.stderr ?? ''));
    assert.equal(build.status, 0, (build.stdout ?? '') + (build.stderr ?? ''));
    const business = run(file('runtime.exe'), [file('RAW.json')]);
    fs.writeFileSync(file('run.log'), (business.stdout ?? '') + (business.stderr ?? ''));
    const result = JSON.parse(fs.readFileSync(file('RAW.json'), 'utf8'));
    const sha = value => createHash('sha256').update(value).digest('hex');
    const receipt = { managerSha256: sha(manager), runtimeSha256: sha(runtime), nativeExit: business.status, ...result };
    fs.writeFileSync(file('RESULT.json'), JSON.stringify(receipt, null, 2));
    assert.equal(sha(fs.readFileSync(selectedHeader)), receipt.managerSha256);
    console.log(JSON.stringify({ checks: receipt.cases.length, failed: receipt.cases.filter(row => !row.ok).map(row => row.name), nativeExit: business.status }));
    assert.equal(business.status, 0);
    assert(result.ok);
});
