import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {singleFixtureFile} from './fixtures/single_fixture_file.mjs';
await singleFixtureFile(save=>{
const source = readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
function handler(name) {
  const marker = `    ipc_on("${name}", `;
  const start = source.indexOf(marker);
  const end = source.indexOf('\n    });', start);
  assert(start >= 0 && end > start);
  return source.slice(start + marker.length, end) + '\n}';
}
const header=readFileSync(new URL('../native/log_export_evidence.h',import.meta.url),'utf8');
const projection=header.slice(header.indexOf('inline EvidenceJson rendererGateStages('),
  header.indexOf('inline EvidenceJson rendererDeliveryEvidence('));
assert(projection && source.includes('availability["rendererGateStagesV1"]=ymcc::logexport::rendererGateStages('));
save(String.raw`
#include <atomic>
#include <cassert>
#include <iostream>
#include <mutex>
#include <optional>
#include "json.hpp"
${readFileSync(new URL('../native/diagnostic_log_epoch.h',import.meta.url),'utf8').replace('#pragma once','')}
namespace epoch = ymcc::logging::replayEpoch;
using nlohmann::json;
using EvidenceJson=json;
${projection}
static std::mutex g_domainLogGateWriteMx;
static std::atomic<bool> g_exitRequested, g_domainLogEnabled[2], g_fanLogEnabled, g_sensorDetailLogging;
static const std::wstring g_fanLogFile;
static unsigned revision, saves, effects;
static bool live;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if (args.at("powerPublicationRevision") != revision) throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const { return live; }
};
static struct { void setGate(std::atomic<bool>& gate, bool value) { gate = value; ++effects; } } g_oemShortcutTrace;
static bool domainLogsSaveConfig() { ++saves; return true; }
${source.slice(source.indexOf('static auto& domainGateRequests('),source.indexOf('static void domainLogGateRecord(const char* source, bool enabled) {'))}
static void domainLogGateRecord(const char*, bool) { ++effects; }
static bool sensorDetailLoggingGate() { return g_domainLogEnabled[1].load(); }
static void fanDiagnosticsApplyEnabled(bool value) { g_fanLogEnabled = value; ++effects; }
static void inputHostCostFlagSync() { ++effects; }
static std::string W2U(const std::wstring&) { return {}; }
int main() {
    const json counts={{"noPermit",1},{"invoked",2},{"retried",1},{"powerRejected",1},
                       {"otherRejected",0},{"opposite",0},{"replyUnknown",0},{"confirmed",1}};
    const json renderer={{"schema",1},{"rendererGateStagesV1",{{"enable",counts},{"disable",counts}}}};
    assert(rendererGateStages(nullptr)["state"]=="not-reported");
    assert(rendererGateStages(renderer)["disable"]==counts);
    for (const auto& bad : json::array({false,-1,1.0,"private",nullptr,9007199254740992ULL})) {
        auto edited=renderer;
        edited["rendererGateStagesV1"]["enable"]["confirmed"]=bad;
        assert(rendererGateStages(edited)==json({{"state","invalid"}}));
    }
    auto extra=renderer;
    extra["rendererGateStagesV1"]["disable"]["private"]=true;
    assert(rendererGateStages(extra)==json({{"state","invalid"}}));
    std::cout << "PASS renderer gate stages validated; absent and invalid distinct\n";
    {
        auto refusal=renderer;
        auto state=rendererGateStages(renderer);
        assert(rendererGatePower(renderer,state)["state"]=="not-reported");
        refusal["rendererGatePowerV1"]={{"direction","enable"},{"invocation",1},{"decision","retried"}};
        assert(rendererGatePower(refusal,state)["decision"]=="retried");
        for(const auto& patch:json::array({json{{"invocation",2}},json{{"invocation",true}},json{{"decision","private"}},
                json{{"decision","rejected-again"}},json{{"direction","both"}},json{{"extra",false}}})){
            auto bad=refusal;
            bad["rendererGatePowerV1"].update(patch);
            assert(rendererGatePower(bad,state)==json({{"state","invalid"}}));
        }
        state["enable"]["powerRejected"]=2;
        state["enable"]["confirmed"]=0;
        refusal["rendererGatePowerV1"]["decision"]="rejected-again";
        assert(rendererGatePower(refusal,state)["state"]=="reported");
    }
    std::cout << "PASS renderer power refusal disposition and retry count guards\n";
    auto lost=renderer;
    lost["rendererGateStagesV1"]["enable"]["confirmed"]=0;
    lost["rendererGateStagesV1"]["enable"]["replyUnknown"]=1;
    const auto stages=rendererGateStages(lost);
    assert(rendererGateRecovery(lost,stages)["state"]=="not-reported");
    const json recovery={{"direction","enable"},{"invocation",2},{"cause","timeout"},{"readback","off"}};
    lost["rendererGateRecoveryV1"]=recovery;
    assert(rendererGateRecovery(lost,stages)["readback"]=="off");
    assert(rendererGateRecovery(lost,rendererGateStages(renderer))["state"]=="invalid");
    for (const auto& patch:json::array({json{{"direction","private"}},json{{"cause","raw-message"}},
            json{{"invocation",true}},json{{"invocation",3}},json{{"readback",1}},json{{"extra",1}}})) {
        auto edit=lost;
        edit["rendererGateRecoveryV1"].update(patch);
        assert(rendererGateRecovery(edit,stages)==json({{"state","invalid"}}));
    }
    std::cout << "PASS bounded unknown write recovery and stage consistency\n";
    assert(rendererFanGate(json::object())["state"]=="not-reported");
    const json expectedFan={{"observed",true},{"enabled",false}};
    const auto fanGate=rendererFanGate({{"rendererFanGateV1",expectedFan}});
    assert(fanGate["state"]=="reported" && fanGate["observed"]==true && fanGate["enabled"]==false);
    for (auto bad:json::array({nullptr,0,"false",json::object(),json{{"enabled",1},{"observed",true}},
            json{{"enabled",true},{"observed",false},{"private","ignored"}}}))
        assert(rendererFanGate({{"rendererFanGateV1",bad}})==json({{"state","invalid"}}));
    std::cout << "PASS renderer Fan snapshot fixed boolean fields only\n";
    const auto domain = ${handler('logs.domainSetEnabled')};
    const auto fan = ${handler('fanLog.setEnabled')};
    const json request{{"domain","virtual"},{"enabled",true},{"powerScope",{1,2,3}},{"powerPublicationRevision",4u}};
    const auto check = [&](const char* name, auto write) {
        revision = 4; live = true; g_exitRequested = false; saves = effects = 0;
        g_fanLogEnabled = g_sensorDetailLogging = false;
        g_domainLogEnabled[0] = g_domainLogEnabled[1] = false;
        const epoch::Snapshot before;
        const auto rejected = [&](const json& args) {
            const auto reply = write(args);
            assert(reply["ok"] == false && reply["reason"] == "power-transition");
            assert(epoch::detail.load()==before.gate);
            assert(saves == 0 && effects == 0 && !g_fanLogEnabled && !g_domainLogEnabled[0] && !g_domainLogEnabled[1]);
        };
        auto missing = request;
        missing.erase("powerPublicationRevision");
        rejected(missing);
        revision = 5; rejected(request); revision = 4;
        live = false; rejected(request); live = true;
        g_exitRequested = true; rejected(request); g_exitRequested = false;
        write(request);
        assert(saves == 1 && effects == 4 && g_fanLogEnabled && g_domainLogEnabled[0] && g_domainLogEnabled[1]);
        assert(g_sensorDetailLogging);
        std::cout << "PASS " << name << " (missing, old, retired, exit, current)\n";
    };
    check("domain", domain);
    check("fan", fan);
    const auto persisted=domainGateSaveEvidence();
    assert(persisted["enable"]["returnedTrue"]==1 && persisted["disable"]["returnedTrue"]==0);
    assert(persisted["enable"]["returnedFalse"]==0 && persisted["enable"]["threw"]==0);
    const auto gate = domainGateRequestEvidence();
    std::cout << "domainGateRequestsV1=" << gate.dump() << '\n';
    for (const auto key : {"missingProof","admissionRejected","exiting","retired","applied"}) {
        assert(gate.at("enable").at(key)==1 && gate.at("disable").at(key)==0);
    }
    live = false;
    assert(fan(json::object()).at("enabled") == true && saves == 1 && effects == 4);
    const auto retire = [&](auto write) {
        live = true;
        const epoch::Snapshot old;
        auto off=request;
        off["enabled"]=false;
        write(off);
        assert(!g_sensorDetailLogging && !g_fanLogEnabled && !g_domainLogEnabled[1]);
        assert(epoch::detail.load()==old.gate+1);
        write(request);
        assert(g_sensorDetailLogging && epoch::detail.load()==old.gate+1);
        {
            const epoch::Replay pending(old);
            assert(!epoch::permit(true) && epoch::permit(false));
        }
        const epoch::Snapshot fresh;
        const epoch::Replay current(fresh);
        assert(epoch::permit(true));
    };
    retire(domain);retire(fan);
    assert(domainGateRequestEvidence()["disable"]["applied"]==1);
    assert(domainGateRequestEvidence()["enable"]["applied"]==2);
    std::cout << "PASS domain gate requests by stage and direction; fan excluded\n";
    std::cout << "PASS retired detailed records rejected after re-enable for both writers\n";
    std::cout << "PASS read-only fan during retired publication\n";
}
`);
},{required:true,extension:'.cpp'});
