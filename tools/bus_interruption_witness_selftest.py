"""Compile the live BUS classification and dispatch with isolated log ports."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from log_frequency_selftest import ROOT, extract


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path, required=True)
    out = parser.parse_args().output_dir.resolve()
    out.mkdir(parents=True, exist_ok=False)
    main_path = ROOT / 'native/main.cpp'
    policy_path = ROOT / 'native/log_frequency_policy.h'
    policy_before = policy_path.read_bytes()

    def selected_source():
        source = main_path.read_text(encoding='utf-8-sig')
        start = source.index('        if (window.interruptionBoundary) {')
        stop = source.index('        if (abnormal) {', start)
        dispatch = source[start:stop]
        base = extract(source, 'static bool nativeLifecycleEventIsBase(const char* event) {')
        start=source.index('static unsigned long long g_busOemBranchSamples')
        counters=source[start:source.index(';',start)+1]
        start=source.index('    const bool oemOnlyAtGuard=')
        guard=source[start:source.index('    // HC',start)]
        assert source[:start].rstrip().splitlines()[-2].strip()=='preambleOemPumpsCost.finish();'
        assert guard.count('g_oemInputCaptureOnly.load(')==1
        start=source.index('    const auto continued=std::exchange(g_busOemBranchSamples')
        emission=source[start:source.index('    tickDetail["callbackProvenance"]',start)]
        return dispatch, base, counters, guard, emission

    dispatch, base, counters, guard, emission = selected_source()
    code = r'''
#include "json.hpp"
#include "log_frequency_policy.h"
#include <cstring>
#include <atomic>
#include <cassert>
#include <iostream>
#include <utility>
using json=nlohmann::json;
static ymcc::logging::BusRateLogState busFixtureState;
static bool detailEnabled=false;
static json rows=json::array();
''' + base + r'''
static bool domainLogEnabled(const char*) {return detailEnabled;}
static void appendNativeLifecycleLog(const char* event,json&& evidence) {
    using namespace ymcc::logging;
    const auto lane=nativeLane(nativeLifecycleEventIsBase(event),false,detailEnabled);
    if(lane==NativeLane::suppressed)return;
    evidence["event"]=event;
    evidence["lane"]=lane==NativeLane::event?"resident":"detail";
    rows.push_back(std::move(evidence));
}
static void step(unsigned long long duration,unsigned long long readyPower,unsigned evidenceRateFlags) {
    const auto previousRateFlags=busFixtureState.flags;
    const auto window=busFixtureState.closeWindow(duration,readyPower,evidenceRateFlags);
    const bool abnormal=(evidenceRateFlags&3u)!=0;
    const bool excessiveRate=(evidenceRateFlags&4u)!=0;
    const long long expectedPerSecond=120;
    const auto rateEvidence=[&](bool sample) {
        json evidence={{"sample",sample},{"windowMs",duration}};
        if(window.interruption)evidence["windowInterruption"]=window.interruption;
        return evidence;
    };
''' + dispatch + r'''
}
''' + counters + r'''
static std::atomic<bool> g_oemInputCaptureOnly{false};
static unsigned passedGuard=0;
static void branch(bool sampled){
    struct Scope { bool enabled; bool samplesCycles() const {return enabled;} } preambleOemPumpsCost{sampled};
''' + guard + r'''
    ++passedGuard;
}
static json emit(){
    json tickDetail=json::object();
''' + emission + r'''
    return tickDetail;
}
int main(){
    for(bool oem:{false,true}){
        g_oemInputCaptureOnly=oem;
        branch(false);
        assert(emit().empty());
        branch(true);
        assert(emit().at("oemBranchSamplesV1")==json::array({oem?0:1,oem?1:0}));
        assert(emit().empty());
    }
    assert(passedGuard==2);
    branch(true);
    g_oemInputCaptureOnly=false;
    branch(false);branch(true);branch(true);
    assert(passedGuard==5);
    assert(emit().at("oemBranchSamplesV1")==json::array({2,1}) && emit().empty());
    for(bool enabled:{false,true}) {
        detailEnabled=enabled;
        rows=json::array();
        appendNativeLifecycleLog("input-capture-resume-storm",json{{"killResult",0}});
        appendNativeLifecycleLog("input-capture-resume-storm",json{{"killResult",11}});
        appendNativeLifecycleLog("input-capture-resume-storm-sample",json::object());
        assert(rows.size()==(enabled?3u:2u));
        assert(rows[0]["lane"]=="resident" && rows[1]["lane"]=="resident");
        assert(rows[0]["killResult"]==0 && rows[1]["killResult"]==11);
        if(enabled)assert(rows[2]["lane"]=="detail");
        busFixtureState={}; busFixtureState.beginWindow(1); rows=json::array();
        step(1000,1,2); step(2001,1,0); step(2100,1,0);
        step(1000,0,0); step(1000,2,4); step(2001,2,0);
        step(1000,2,0); step(1000,2,2); step(1000,2,0);
        std::cout<<rows.dump()<<'\n';
    }
}
'''
    (out / 'test.cpp').write_text(code, encoding='utf-8')
    recipe = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                        .read_text(encoding='utf-8-sig'))['native']
    cmd = [recipe['compiler'], '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MT', '/W4', '/WX',
           *[f'/I{directory}' for directory in recipe['include']], f'/I{ROOT / "deps/json"}', f'/I{ROOT / "native"}',
           'test.cpp', '/Fetest.exe', '/link', *[f'/LIBPATH:{directory}' for directory in recipe['lib']]]
    with (out / 'compile.log').open('wb') as log:
        subprocess.run(cmd, cwd=out, stdout=log, stderr=subprocess.STDOUT, timeout=90, check=True)
    result = subprocess.run([out / 'test.exe'], cwd=out, capture_output=True, timeout=10, check=True)
    (out / 'native-result.jsonl').write_bytes(result.stdout)
    low, high = map(json.loads, result.stdout.splitlines())
    assert low == [row for row in high if row['lane'] == 'resident']
    assert len(high) == len(low) + 9
    edge, boundary = 'input-capture-bus-rate', 'input-capture-bus-rate-boundary'
    assert [row['event'] for row in low] == [edge, boundary, boundary, boundary, edge, edge]
    assert [row['state'] for row in low if row['event'] == edge] == ['abnormal', 'abnormal', 'recovered']
    assert [(row.get('previousWindowInterruption'), row['windowInterruption'],
             row['startReadyPowerGeneration'], row['endReadyPowerGeneration']) for row in low if row['event'] == boundary] == [
        (None, 'window-too-long', 1, 1), ('window-too-long', 'power-context-changed', 1, 0),
        ('power-context-changed', 'window-too-long', 2, 2)]
    samples = [row for row in high if row['lane'] == 'detail']
    assert all(row['event'] == edge + '-sample' and 'previousWindowInterruption' not in row for row in samples)
    assert selected_source() == (dispatch, base, counters, guard, emission) and policy_path.read_bytes() == policy_before
    receipt = dict(passed=True, noDeviceIo=True, residentBoundaries=3, residentRateTransitions=3, detailSamples=9,
                   sampledOemGuardSha256=hashlib.sha256((counters+guard+emission).encode()).hexdigest(),
                   dispatchSha256=hashlib.sha256(dispatch.encode()).hexdigest(),
                   policySha256=hashlib.sha256(policy_before).hexdigest())
    (out / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
