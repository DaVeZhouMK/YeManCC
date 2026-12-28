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
assert(source.includes('ymcc::logexport::rendererGateOutcomes(availability,'));
assert(projection && source.includes('availability["rendererGateStagesV1"]=ymcc::logexport::rendererGateStages('));
save(String.raw`
#include <atomic>
#include <cassert>
#include <future>
#include <sstream>
#include <iostream>
#include <mutex>
#include <optional>
#include "json.hpp"
${readFileSync(new URL('../native/diagnostic_log_epoch.h',import.meta.url),'utf8').replace('#pragma once','')}
namespace epoch = ymcc::logging::replayEpoch;
using nlohmann::json;
using EvidenceJson=json;
${header.slice(header.indexOf('struct ExportGateValues'),header.indexOf('// Renderer observation only:'))}
${projection}
static std::mutex g_domainLogGateWriteMx;
static std::atomic<bool> g_exitRequested, g_domainLogEnabled[2], g_fanLogEnabled, g_sensorDetailLogging;
static const std::wstring g_fanLogFile;
static unsigned fixtureRevision, saves, effects;
static bool fixtureLive;
struct PowerWriteAdmissionRejected : std::runtime_error { using std::runtime_error::runtime_error; };
static int fault=0,reads=0,registrations=0;
namespace ymcc::sleeppower {
struct SharedPowerV1 { unsigned generation=1,suspendSerial=2,observedNotificationSequence=3,publicationRevision=0; };
struct RevocationMirrors {
    struct Registration {
        explicit operator bool() const { return fault!=6; }
        bool cancelled() const { return fault==10 || (fault==15 && reads==3); }
    };
};
static bool samePowerRevocation(const SharedPowerV1& a,const SharedPowerV1& b){return a.generation==b.generation;}
}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){
    ++reads;
    p.publicationRevision=fixtureRevision;
    if(reads==1){
        if(fault==2)++p.generation;
        if(fault==3)++p.suspendSerial;
        if(fault==4)++p.observedNotificationSequence;
        if(fault==5)++p.publicationRevision;
        return fault!=1;
    }
    if(reads==2){
        if(fault==8)++p.generation;
        if(fault==9)++p.publicationRevision;
        return fault!=7;
    }
    if(reads==3){
        if(fault==12)return false;
        if(fault==13)++p.generation;
        if(fault==14)++p.publicationRevision;
    }
    return fixtureLive;
}
static ymcc::sleeppower::RevocationMirrors::Registration observeSharedPowerRevocation(
    const ymcc::sleeppower::SharedPowerV1&){++registrations;return {};}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1&){return fault!=11;}
namespace actual {
${source.slice(source.indexOf('class PowerPolicyWriteScope {'),source.indexOf('struct ShortcutRecordingSession {',source.indexOf('class PowerPolicyWriteScope {')))}
}
struct PowerPolicyWriteScope:actual::PowerPolicyWriteScope {
    static const json& begin(const json& a){reads=registrations=0;return a;}
    explicit PowerPolicyWriteScope(const json& args,const char** reason=nullptr):
        actual::PowerPolicyWriteScope(begin(args),reason){}
};
static struct { void setGate(std::atomic<bool>& gate, bool value) { gate = value; ++effects; } } g_oemShortcutTrace;
struct SettingsLockTimeout {};
static int saveMode;
static bool domainLogsSaveConfig() { ++saves; if(saveMode==2) throw 2; return saveMode==0; }
${source.slice(source.indexOf('static auto& domainGateRequests('),source.indexOf('static void domainLogGateRecord(const char* source, bool enabled) {'))}
static void domainLogGateRecord(const char*, bool) { ++effects; }
static bool sensorDetailLoggingGate() { return g_domainLogEnabled[1].load(); }
static std::atomic<const char*>& fanHostFlagSyncOutcome() { static std::atomic<const char*> s{"not-observed"}; return s; }
static std::atomic<const char*>& inputHostFlagSyncOutcome() { static std::atomic<const char*> s{"not-observed"}; return s; }
static void fanDiagnosticsApplyEnabled(bool value) {
    g_fanLogEnabled = value;
    fanHostFlagSyncOutcome() = value ? "write-returned" : "already-absent";
    ++effects;
}
static void inputHostCostFlagSync() {
    inputHostFlagSyncOutcome() = g_domainLogEnabled[1].load() ? "write-returned" : "delete-returned";
    ++effects;
}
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
        for(const auto* cause:{"missing-proof","exiting","confirmation-deadline","confirmation-mismatch"}){
            auto single=refusal;
            single["rendererGatePowerV1"]["decision"]=cause;
            assert(rendererGatePower(single,state).at("state")=="invalid");
            auto standalone=state;
            standalone["enable"]["retried"]=0;
            assert(rendererGatePower(single,standalone).at("decision")==cause);
        }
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
        state["enable"]["retried"]=2;
        state["enable"]["invoked"]=4;
        assert(rendererGatePower(refusal,state)["state"]=="invalid");
        state["enable"]["powerRejected"]=3;
        assert(rendererGatePower(refusal,state)["state"]=="reported");
        refusal["rendererGatePowerV1"]["decision"]="inactive";
        assert(rendererGatePower(refusal,state)["state"]=="invalid");
        state["enable"]["invoked"]=5;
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
    {
        auto bad=renderer;
        auto& row=bad["rendererGateStagesV1"]["enable"];
        row["confirmed"]=2;
        assert(rendererGateStages(bad)==json({{"state","invalid"}}));
        row["confirmed"]=0;row["powerRejected"]=0;
        assert(rendererGateStages(bad)==json({{"state","invalid"}}));
        row["powerRejected"]=1;row["invoked"]=1;
        assert(rendererGateStages(bad)==json({{"state","invalid"}}));
        row["invoked"]=9007199254740991ULL;row["confirmed"]=9007199254740991ULL;
        assert(rendererGateStages(bad)["state"]=="reported");
        auto pair=lost;
        pair["rendererGatePowerV1"]={{"direction","enable"},{"invocation",1},{"decision","retried"}};
        auto project=[](const json& input) {
            json out=json::object();
            rendererGateOutcomes(out,input,rendererGateStages(input));
            return out;
        };
        assert(project(renderer).empty());
        {
            auto tagged=renderer;
            tagged["rendererGatePowerV1"]={{"direction","enable"},{"invocation",1},{"decision","rejected-again"}};
            auto& pairCounts=tagged["rendererGateStagesV1"]["enable"];
            pairCounts["powerRejected"]=2;
            pairCounts["confirmed"]=0;
            auto& reason=tagged["rendererGateRefusalV1"];
            reason={{"direction","enable"},{"invocation",1},{"initial","admission-rejected"},
                    {"retryInvocation",2},{"retry","retired-before-write"}};
            const auto result=project(tagged);
            {
                auto mixed=tagged;
                mixed["rendererGateAdmissionV1"]={{"direction","enable"},{"invocation",1},{"initial","publication"}};
                auto& detail=mixed["rendererGateRetirementV1"];
                detail={{"direction","enable"},{"invocation",1},{"retryInvocation",2},{"retry","revoked"}};
                const auto checked=project(mixed);
                assert(checked.at("rendererGateAdmissionV1").at("state")=="reported");
                assert(checked.at("rendererGateRetirementV1").at("state")=="reported");
                for(const auto& patch:json::array({json{{"invocation",2}},json{{"direction","disable"}},
                        json{{"initial","revoked"}},json{{"retryInvocation",2.0}},json{{"retry","publication"}},
                        json{{"retry","private"}},json{{"extra","private"}}})){
                    auto bad=mixed;
                    bad["rendererGateRetirementV1"].update(patch);
                    auto view=project(bad).at("rendererGateRetirementV1");
                    assert(view.size()==1 && view.at("state")!="reported");
                }
                mixed["rendererGateRefusalV1"]["initial"]="retired-before-write";
                detail["initial"]="snapshot-unavailable";
                assert(project(mixed).at("rendererGateRetirementV1").at("state")=="reported");
                assert(project(mixed).at("rendererGateAdmissionV1").at("state")=="inconsistent");
            }
            {
                auto both=tagged;
                both["rendererGateRefusalV1"]["retry"]="admission-rejected";
                auto& detail=both["rendererGateAdmissionV1"];
                detail={{"direction","enable"},{"invocation",1},{"initial","publication"},
                        {"retryInvocation",2},{"retry","recheck-scope"}};
                const auto projected=project(both);
                assert(projected.at("rendererGateAdmissionV1").at("state")=="reported");
                std::cout<<"bound-admission="<<projected.dump()<<'\n';
                for(const auto& patch:json::array({json{{"invocation",2}},json{{"retryInvocation",1}},
                        json{{"direction","disable"}},json{{"retry","private"}},json{{"initial",true}},
                        json{{"retryInvocation",2.0}},json{{"extra","private"}}})){
                    auto badPair=both;
                    badPair["rendererGateAdmissionV1"].update(patch);
                    const auto checked=project(badPair).at("rendererGateAdmissionV1");
                    assert(checked.size()==1 && checked.at("state")!="reported");
                }
                detail.erase("initial");
                assert(project(both).at("rendererGateAdmissionV1").at("state")=="reported");
                both["rendererGateRefusalV1"]["retry"]="exiting";
                assert(project(both).at("rendererGateAdmissionV1").at("state")=="inconsistent");
            }
            assert(result.at("rendererGateRefusalV1").at("retry")=="retired-before-write");
            std::cout<<"refusal-pair="<<result.dump()<<'\n';
            for(const auto& patch:json::array({json{{"direction","disable"}},json{{"retryInvocation",3}},
                    json{{"retryInvocation",1}},json{{"retryInvocation",true}},json{{"initial","exiting"}},
                    json{{"retry","private"}},json{{"extra","private"}}})){
                auto invalidPair=tagged;
                invalidPair["rendererGateRefusalV1"].update(patch);
                auto checked=project(invalidPair).at("rendererGateRefusalV1");
                assert(checked.size()==1 && checked.at("state")!="reported");
            }
            pairCounts["invoked"]=3;
            pairCounts["replyUnknown"]=1;
            tagged["rendererGateRecoveryV1"]=recovery;
            assert(project(tagged).at("rendererGateRefusalV1").at("state")=="inconsistent");
            const auto collision=project(tagged);
            for(auto key:{"rendererGatePowerV1","rendererGateRecoveryV1","rendererGateRefusalV1"})
                assert(collision.at(key)==json({{"state","inconsistent"}}));
            std::cout<<"retry-collision="<<collision.dump()<<'\n';
            auto malformed=tagged;
            malformed["rendererGateRefusalV1"]["retry"]="private";
            assert(project(malformed).at("rendererGateRecoveryV1").at("state")=="reported");
            assert(project(malformed).at("rendererGatePowerV1").at("state")=="reported");
            reason["retryInvocation"]=3;
            assert(project(tagged).at("rendererGateRefusalV1").at("state")=="reported");
            reason={{"direction","enable"},{"invocation",1},{"initial","missing-proof"}};
            tagged["rendererGatePowerV1"]["decision"]="missing-proof";
            assert(project(tagged).at("rendererGateRefusalV1").at("state")=="reported");
        }
        auto out=project(pair);
        assert(out["rendererGateRecoveryV1"]["readback"]=="off" && out["rendererGatePowerV1"]["decision"]=="retried");
        {
            auto action=pair;
            auto& recover=action["rendererGateRecoveryV1"];
            recover["initialInvocation"]=1;
            assert(project(action).at("rendererGateRecoveryV1").at("initialInvocation")==1);
            for(auto badFirst:json::array({0,true,1.0,3,nullptr,"private",2})){
                recover["initialInvocation"]=badFirst;
                assert(project(action).at("rendererGateRecoveryV1").at("state")=="invalid");
            }
            auto& counters=action["rendererGateStagesV1"]["enable"];
            counters["retried"]=0;
            action.erase("rendererGatePowerV1");
            assert(project(action).at("rendererGateRecoveryV1").at("initialInvocation")==2);
            recover["initialInvocation"]=1;
            assert(project(action).at("rendererGateRecoveryV1").at("state")=="invalid");
            counters["retried"]=1;counters["invoked"]=3;counters["powerRejected"]=2;
            action["rendererGatePowerV1"]={{"direction","enable"},{"invocation",1},{"decision","inactive"}};
            auto mismatch=project(action);
            assert(mismatch.at("rendererGateRecoveryV1").at("state")=="inconsistent");
            assert(mismatch.at("rendererGatePowerV1").at("state")=="inconsistent");
        }
        {
            auto joint=pair;
            auto& sideBudget=joint["rendererGateStagesV1"]["enable"];
            auto& unknownReply=joint["rendererGateRecoveryV1"];
            auto& initialPower=joint["rendererGatePowerV1"];
            unknownReply["initialInvocation"]=1;
            initialPower["invocation"]=3;
            sideBudget["invoked"]=4;
            const auto checkBudget=[&](const char* expected){
                const auto view=project(joint);
                for(auto key:{"rendererGatePowerV1","rendererGateRecoveryV1"})
                    assert(view.at(key).at("state")==expected);
            };
            checkBudget("inconsistent");
            sideBudget["retried"]=2;sideBudget["powerRejected"]=2;
            checkBudget("reported");
            sideBudget["retried"]=1;sideBudget["invoked"]=3;
            initialPower["decision"]="inactive";unknownReply["initialInvocation"]=2;
            checkBudget("inconsistent");
            sideBudget["invoked"]=4;
            checkBudget("reported");
        }
        pair["rendererGateRecoveryV1"]["invocation"]=1;
        out=project(pair);
        for(auto key:{"rendererGateRecoveryV1","rendererGatePowerV1"})
            assert(out.at(key)==json({{"state","inconsistent"}}));
        pair["rendererGatePowerV1"]["direction"]="disable";
        assert(project(pair).at("rendererGateRecoveryV1").at("state")=="reported");
        pair["rendererGatePowerV1"]={{"direction","enable"},{"invocation",9007199254740991ULL},{"decision","inactive"}};
        pair["rendererGateRecoveryV1"]["invocation"]=9007199254740991ULL;
        pair["rendererGateStagesV1"]["enable"]["invoked"]=9007199254740991ULL;
        out=project(pair);
        assert(out["rendererGateRecoveryV1"]["state"]=="reported" && out["rendererGatePowerV1"]["state"]=="reported");
        pair["rendererGatePowerV1"]["decision"]="private";
        out=project(pair);
        assert(out["rendererGatePowerV1"]["state"]=="invalid" && out["rendererGateRecoveryV1"]["state"]=="reported");
    }
    std::cout << "PASS independent outcomes, counter consistency, collision, saturation and privacy\n";
    assert(rendererGateRead(json::object())["state"]=="not-reported");
    {
        json wait={{"lastRead","manual-ready-retired"},{"display","unconfirmed"},{"needsPair",true}};
        assert(rendererGateRead({{"rendererGateReadV1",wait}}).at("state")=="invalid");
        wait["manualRefreshV1"]=true;
        assert(rendererGateRead({{"rendererGateReadV1",wait}}).at("lastRead")=="manual-ready-retired");
        wait["needsPair"]=false;
        wait["display"]="on";
        assert(rendererGateRead({{"rendererGateReadV1",wait}}).at("state")=="invalid");
    }
    for(auto label:{"retired-timeout","retired-error"}){
        json stale={{"lastRead",label},{"display","unconfirmed"},{"needsPair",true}};
        assert(rendererGateRead({{"rendererGateReadV1",stale}}).at("lastRead")==label);
    }
    for(auto label:{"manual-ready-pending","manual-ready-deadline","manual-ready-mismatch","blocked-rejected-proof"}){
        json manual={{"lastRead",label},{"display","unconfirmed"},{"needsPair",false}};
        assert(rendererGateRead({{"rendererGateReadV1",manual}}).at("lastRead")==label);
        manual["display"]="on";
        assert(rendererGateRead({{"rendererGateReadV1",manual}}).at("state")=="invalid");
    }
    for(bool pair:{false,true}){
        json partial={{"lastRead","pair-incomplete"},{"display","unconfirmed"},{"needsPair",pair}};
        assert(rendererGateRead({{"rendererGateReadV1",partial}}).at("state")==(pair?"reported":"invalid"));
        partial["display"]="off";
        assert(rendererGateRead({{"rendererGateReadV1",partial}}).at("state")=="invalid");
    }
    const json read={{"lastRead","timeout"},{"display","unconfirmed"},{"needsPair",true}};
    assert(rendererGateRead({{"rendererGateReadV1",read}})["lastRead"]=="timeout");
    {
        auto marked=read;
        marked["manualRefreshV1"]=true;
        assert(rendererGateRead({{"rendererGateReadV1",marked}}).at("manualRefreshV1")==true);
        for(const auto& bad:json::array({false,1,"private",nullptr,json::object()})){
            marked["manualRefreshV1"]=bad;
            assert(rendererGateRead({{"rendererGateReadV1",marked}})==json({{"state","invalid"}}));
        }
        marked["manualRefreshV1"]=true;
        marked["lastRead"]="not-observed";
        assert(rendererGateRead({{"rendererGateReadV1",marked}}).at("state")=="invalid");
    }
    {
        const auto pending=rendererGateRead({{"rendererGateReadV1",read}});
        auto shown=json{{"state","reported"},{"display","on"},{"lastRead","off"},{"needsPair",false}};
        assert(rendererGateDisplay("unconfirmed",pending).at("source")=="unconfirmed");
        assert(rendererGateDisplay("read-single",pending).at("state")=="inconsistent");
        for(const auto* source:{"runtime-only","write-confirmed","write-opposite"})
            assert(rendererGateDisplay(source,shown).at("source")==source);
        assert(rendererGateDisplay("read-pair",shown).at("state")=="inconsistent");
        shown["lastRead"]="on";
        for(const auto* source:{"read-single","read-pair"})
            assert(rendererGateDisplay(source,shown).at("source")==source);
        assert(rendererGateDisplay("private",shown)==json({{"state","invalid"}}));
        assert(rendererGateDisplay(false,shown).at("state")=="invalid");
    }
    {
        json binding={{"direction","enable"},{"invocation",2}};
        auto projection=json{{"rendererGateStagesV1",rendererGateStages(renderer)},
            {"rendererGateReadV1",{{"state","reported"},{"display","on"}}},
            {"rendererGateDisplayV1",{{"state","reported"},{"source","write-confirmed"}}}};
        {
            json event={{"direction","enable"},{"reason","split"},{"reply","confirmed"}};
            assert(rendererGateRecheck(event,projection).at("state")=="reported");
            for(const auto* value:{"pending","skipped","retired","on","off","invalid","conflict","pair-incomplete","gate-busy","timeout","error","retired-timeout","retired-error"}){
                event["readback"]=value;
                assert(rendererGateRecheck(event,projection).at("readback")==value);
            }
            for(const auto& bad:json::array({false,nullptr,"private",1,json::array()})){
                event["readback"]=bad;
                assert(rendererGateRecheck(event,projection)==json({{"state","invalid"}}));
            }
            event.erase("readback");
            event["reply"]="opposite";
            auto zero=projection;
            zero["rendererGateStagesV1"]["enable"]["opposite"]=0;
            assert(rendererGateRecheck(event,zero).at("state")=="inconsistent");
            event["reply"]="runtime-only";
            event["reason"]="read-opposes-reply";
            assert(rendererGateRecheck(event,projection).at("state")=="unverified");
            zero["rendererGateRuntimeOnlyV1"]={{"state","reported"},{"enable",1}};
            assert(rendererGateRecheck(event,zero).at("reason")=="read-opposes-reply");
            event["extra"]="private";
            assert(rendererGateRecheck(event,zero)==json({{"state","invalid"}}));
        }
        const auto check=[&](){return rendererGateDisplayWrite(binding,projection).at("state").get<std::string>();};
        assert(check()=="reported");
        for(const auto& v:json::array({true,1.5,0,9007199254740991ULL,"private"})){
            binding["invocation"]=v;assert(check()=="invalid");
        }
        binding["invocation"]=2;binding["initialInvocation"]=1;
        assert(rendererGateDisplayWrite(binding,projection).at("initialInvocation")==1);
        assert(rendererGateAppliedOrdinal(9,projection).at("state")=="unverified");
        auto adopted=projection;
        adopted["rendererGateDisplayWriteV1"]=rendererGateDisplayWrite(binding,projection);
        assert(rendererGateAppliedOrdinal(9007199254740991ULL,adopted).at("ordinal")==9007199254740991ULL);
        for(auto v:json::array({true,0,-1,1.5,9007199254740992ULL,"private"}))
            assert(rendererGateAppliedOrdinal(v,adopted).at("state")=="invalid");
        adopted["rendererGateDisplayV1"]["source"]="write-opposite";
        assert(rendererGateAppliedOrdinal(9,adopted).at("state")=="inconsistent");
        for(auto v:json::array({0,3,1.0,true,"private"})){
            binding["initialInvocation"]=v;
            assert(check()=="invalid");
        }
        binding["initialInvocation"]=2;assert(check()=="inconsistent");
        {
            auto joint=projection;
            auto& jointCounts=joint["rendererGateStagesV1"]["enable"];
            jointCounts["invoked"]=4;jointCounts["replyUnknown"]=1;
            joint["rendererGateRecoveryV1"]={{"state","reported"},{"direction","enable"},
                {"invocation",2},{"initialInvocation",1}};
            json shown={{"direction","enable"},{"invocation",4},{"initialInvocation",3}};
            const auto state=[&](){return rendererGateDisplayWrite(shown,joint).at("state").get<std::string>();};
            assert(state()=="inconsistent");
            jointCounts["retried"]=2;jointCounts["powerRejected"]=2;
            joint["rendererGatePowerV1"]={{"state","reported"},{"direction","enable"},
                {"invocation",3},{"decision","retried"}};
            assert(state()=="reported");
            jointCounts["invoked"]=6;shown["invocation"]=6;shown["initialInvocation"]=5;
            assert(state()=="inconsistent");
            joint.erase("rendererGatePowerV1");
            jointCounts["invoked"]=3;jointCounts["retried"]=1;jointCounts["powerRejected"]=1;
            shown["invocation"]=3;shown["initialInvocation"]=3;
            joint["rendererGateRecoveryV1"]["initialInvocation"]=2;
            assert(state()=="inconsistent");
            jointCounts["invoked"]=4;
            assert(state()=="reported");
        }
        auto& stage=projection["rendererGateStagesV1"]["enable"];
        stage["retried"]=0;assert(check()=="reported");
        binding["initialInvocation"]=1;assert(check()=="inconsistent");
        stage["retried"]=1;
        projection["rendererGatePowerV1"]={{"state","reported"},{"direction","enable"},
            {"invocation",1},{"decision","retried"}};
        assert(check()=="reported");
        projection["rendererGatePowerV1"]["decision"]="inactive";assert(check()=="inconsistent");
        projection.erase("rendererGatePowerV1");
        projection["rendererGateRecoveryV1"]={{"state","reported"},{"direction","enable"},{"invocation",1}};
        assert(check()=="inconsistent");
        projection.erase("rendererGateRecoveryV1");
        binding.erase("initialInvocation");
        binding["invocation"]=3;assert(check()=="inconsistent");
        binding["invocation"]=2;
        for(auto key:{"rendererGatePowerV1","rendererGateRecoveryV1","rendererGateRefusalV1"}){
            auto& prior=projection[key];
            prior={{"state","reported"},{"direction","enable"},{"invocation",1}};
            assert(check()=="reported");
            if(std::string_view(key)=="rendererGateRefusalV1")prior["retryInvocation"]=2;
            else prior["invocation"]=2;
            assert(check()=="inconsistent");
            prior["direction"]="disable";assert(check()=="reported");
            projection.erase(key);
        }
        auto& side=projection["rendererGateStagesV1"]["enable"];
        side["confirmed"]=0;assert(check()=="inconsistent");
        projection["rendererGateDisplayV1"]["source"]="write-opposite";
        side["opposite"]=1;assert(check()=="inconsistent");
        projection["rendererGateReadV1"]["display"]="off";assert(check()=="reported");
        projection["rendererGateReadV1"]["display"]="on";
        projection["rendererGateDisplayV1"]["source"]="runtime-only";
        assert(check()=="unverified");
        side["opposite"]=0;side["otherRejected"]=1;
        projection["rendererGateRuntimeOnlyV1"]={{"state","reported"},{"enable",0},{"disable",0}};
        assert(check()=="inconsistent");
        projection["rendererGateRuntimeOnlyV1"]["enable"]=1;assert(check()=="reported");
    }
    auto busyRead=read;
    busyRead["lastRead"]="gate-busy";
    assert(rendererGateRead({{"rendererGateReadV1",busyRead}})["lastRead"]=="gate-busy");
    for(auto patch:json::array({json{{"lastRead","private"}},json{{"display","on"}},
            json{{"display",true}},json{{"needsPair",1}},json{{"extra","private"}}})){
        auto bad=read;
        bad.update(patch);
        assert(rendererGateRead({{"rendererGateReadV1",bad}})==json({{"state","invalid"}}));
    }
    std::cout << "PASS bounded renderer read outcome and pending pair guard\n";
    {
        assert(rendererFanWrites(json::object())["state"]=="not-reported");
        const json row={{"invoked",4},{"returnedTrue",1},{"returnedFalse",1},{"otherReply",0},
                        {"timeout",1},{"error",0},{"prepareFailed",10}};
        json payload={{"detail",row},{"lifecycle",row}};
        const auto project=[&](){return rendererFanWrites({{"rendererFanWritesV1",payload}});};
        assert(project().at("detail")==row && project().at("lifecycle")==row);
        for (auto bad:json::array({nullptr,true,-1,0.5,"private",9007199254740992ULL,3})) {
            payload["lifecycle"]["error"]=bad;
            assert(project()==json({{"state","invalid"}}));
        }
        payload["lifecycle"]["invoked"]=9007199254740991ULL;
        payload["lifecycle"]["error"]=9007199254740991ULL;
        assert(project().at("state")=="reported");
        payload["detail"]["private"]=0;
        assert(project()==json({{"state","invalid"}}));
    }
    assert(rendererFanGateRead(json::object())["state"]=="not-reported");
    for(const auto label : {"not-observed","pending","on","off","invalid","rejected","timeout","error","gate-busy"})
        assert(rendererFanGateRead({{"rendererFanGateReadV1",label}})==json({{"state","reported"},{"outcome",label}}));
    for(auto bad : json::array({nullptr,true,1,"private",json::object(),json::array()}))
        assert(rendererFanGateRead({{"rendererFanGateReadV1",bad}})==json({{"state","invalid"}}));
    assert(rendererFanGate(json::object())["state"]=="not-reported");
    const json expectedFan={{"observed",true},{"enabled",false}};
    const auto fanGate=rendererFanGate({{"rendererFanGateV1",expectedFan}});
    assert(fanGate["state"]=="reported" && fanGate["observed"]==true && fanGate["enabled"]==false);
    for (auto bad:json::array({nullptr,0,"false",json::object(),json{{"enabled",1},{"observed",true}},
            json{{"enabled",true},{"observed",false},{"private","ignored"}}}))
        assert(rendererFanGate({{"rendererFanGateV1",bad}})==json({{"state","invalid"}}));
    std::cout << "PASS renderer Fan snapshot fixed boolean fields only\n";
    const auto readGate = ${handler('logs.domainGetEnabled')};
    for(bool split : {false,true}) {
        std::unique_lock owner(g_domainLogGateWriteMx);
        g_domainLogEnabled[0] = false;
        g_domainLogEnabled[1] = split;
        auto reader = std::async(std::launch::async,[&] { return readGate(json::object()); });
        auto snapshot = std::async(std::launch::async,[] {
            return observeExportGates(g_domainLogGateWriteMx,g_domainLogEnabled,g_fanLogEnabled,&domainGateLastPublished());
        });
        const bool snapshotReady = snapshot.wait_for(std::chrono::seconds(3)) == std::future_status::ready;
        const bool returned = reader.wait_for(std::chrono::seconds(3)) == std::future_status::ready;
        g_domainLogEnabled[0] = g_domainLogEnabled[1] = true;
        owner.unlock();
        const auto unavailable = snapshot.get();
        assert(snapshotReady && !unavailable);
        json inventory=json::object();
        std::ostringstream manifest;
        addExportGates(inventory,unavailable);
        writeExportGates(manifest,unavailable);
        assert(inventory==json({{"domainGateReadV1","gate-busy"}}));
        assert(manifest.str()=="domainGateReadV1=gate-busy\n");
        const json observed = reader.get();
        std::cout << "held gate split=" << split << " returned=" << returned << " reply=" << observed.dump() << std::endl;
        assert(returned && observed==json({{"ok",false},{"reason","gate-busy"}}));
        const auto restored = readGate(json::object());
        assert(restored==json({{"gyro",true},{"virtual",true}}));
    }
    for(bool enabled : {false,true}) {
        g_fanLogEnabled=g_domainLogEnabled[0]=g_domainLogEnabled[1]=enabled;
        auto captured=observeExportGates(g_domainLogGateWriteMx,g_domainLogEnabled,g_fanLogEnabled);
        g_fanLogEnabled=g_domainLogEnabled[0]=g_domainLogEnabled[1]=!enabled;
        json inventory=json::object();
        std::ostringstream manifest;
        addExportGates(inventory,captured);
        writeExportGates(manifest,captured);
        assert(inventory==json({{"detailEnabled",enabled},{"gyroDetailEnabled",enabled},{"fanDiagnosticEnabled",enabled}}));
        assert(manifest.str()==(enabled ?
            "detailedLogging=on\ndomainLogsVirtual=1\ndomainLogsGyro=1\nfanDiagnosticEnabled=1\n" :
            "detailedLogging=off\ndomainLogsVirtual=0\ndomainLogsGyro=0\nfanDiagnosticEnabled=0\n"));
    }
    std::cout << "PASS nonblocking export gate observation and stable serialization\n";
    const auto domain = ${handler('logs.domainSetEnabled')};
    const auto fan = ${handler('fanLog.setEnabled')};
    const json request{{"domain","virtual"},{"enabled",true},{"powerScope",{1,2,3}},{"powerPublicationRevision",4u}};
    const auto check = [&](const char* name, auto write) {
        fixtureRevision = 4; fixtureLive = true; g_exitRequested = false; saves = effects = 0;
        g_fanLogEnabled = g_sensorDetailLogging = false;
        g_domainLogEnabled[0] = g_domainLogEnabled[1] = false;
        const epoch::Snapshot before;
        const auto rejected = [&](const json& args, const char* stage) {
            const auto reply = write(args);
            assert(reply["ok"] == false && reply["reason"] == "power-transition");
            if (std::string_view(name)=="domain") assert(reply.at("gateRefusalV1")==stage);
            else assert(!reply.contains("gateRefusalV1"));
            assert(epoch::detail.load()==before.gate);
            assert(saves == 0 && effects == 0 && !g_fanLogEnabled && !g_domainLogEnabled[0] && !g_domainLogEnabled[1]);
        };
        auto missing = request;
        missing.erase("powerPublicationRevision");
        rejected(missing, "missing-proof");
        fixtureRevision = 5; rejected(request, "admission-rejected"); fixtureRevision = 4;
        fixtureLive = false; rejected(request, "retired-before-write"); fixtureLive = true;
        g_exitRequested = true; rejected(request, "exiting"); g_exitRequested = false;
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
    fixtureLive = false;
    assert(fan(json::object()).at("enabled") == true && saves == 1 && effects == 4);
    const auto retire = [&](auto write) {
        fixtureLive = true;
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
    for(int failure:{1,2}) {
        saveMode=failure;
        auto args=request;
        const bool next=failure==2;
        args["enabled"]=next;
        saves=effects=0;
        const auto result=domain(args);
        assert(result.at("ok")==false && result.at("reason")=="settings-save-unconfirmed");
        assert(!result.contains("hostFlagIssueV1"));
        assert(result.at("appliedOrdinalV1")==domainGateAppliedEvidence().at(next?"enable":"disable").at("ordinal"));
        assert(result.at("runtimeApplied")==true && result.at("virtual")==next && result.at("gyro")==next);
        const auto actual=readGate(json::object());
        assert(actual.at("virtual")==next && actual.at("gyro")==next);
        assert(saves==1 && effects==4 && g_sensorDetailLogging==next && g_fanLogEnabled==next);
        const auto evidence=domainGateSaveEvidence();
        assert(evidence.at(next?"enable":"disable").at(next?"threw":"returnedFalse")==1);
        assert(evidence.at(next?"enable":"disable").at(next?"returnedFalse":"threw")==0);
    }
    std::cout << "PASS false and throwing settings saves: runtime applied without duplicate save\n";
    const auto applied=domainGateAppliedEvidence();
    assert(applied.at("enable")==json({{"ordinal",3},{"save","threw"},{"hostIssue","none"}}));
    assert(applied.at("disable")==json({{"ordinal",2},{"save","returnedFalse"},{"hostIssue","none"}}));
    std::cout<<"outcomeFixture="<<json({{"domainGateAppliedV1",applied},
        {"domainGateRequestsV1",domainGateRequestEvidence()},{"domainGateSaveV1",domainGateSaveEvidence()}}).dump()<<'\n';
    assert(domainGateAdmissionEvidence()==json({{"enable","publication"},{"disable","not-observed"}}));
    const char* labels[]={"","snapshot-unavailable","generation","suspend-serial","notification","publication",
        "registration","recheck-unavailable","recheck-scope","recheck-publication","final-check","final-check"};
    for(int n=1;n<=11;++n){
        fault=n;
        auto args=request;args["enabled"]=false;
        saves=effects=0;
        const auto denied=domain(args);
        assert(denied.at("gateRefusalV1")=="admission-rejected" && denied.at("reason")=="power-transition");
        assert(reads==(n<=6?1:2) && registrations==(n<=5?0:1));
        assert(saves==0 && effects==0);
        assert(domainGateAdmissionEvidence().at("disable")==labels[n]);
        assert(denied.at("gateAdmissionV1")==labels[n]);
        assert(domainGateAdmissionEvidence().at("enable")=="publication");
    }
    fault=0;saveMode=0;
    const auto gateSnapshot=[]{
        return observeExportGates(g_domainLogGateWriteMx,g_domainLogEnabled,g_fanLogEnabled,&domainGateLastPublished());
    };
    const auto projectCounters=[](const auto& snapshot){
        json view;
        addExportGates(view,snapshot);
        view["domainGateRequestsV1"]=domainGateRequestEvidence();
        view["domainGateSaveV1"]=domainGateSaveEvidence();
        view["domainGateAppliedV1"]=domainGateAppliedEvidence();
        std::cout<<"gateCounterFloorFixture="<<view.dump()<<'\n';
    };
    const auto beforeOpposite=gateSnapshot();
    projectCounters(beforeOpposite);
    const auto opposite=domain([&]{auto args=request;args["enabled"]=false;return args;}());
    assert(opposite.at("ok")==true);
    const auto afterOpposite=gateSnapshot();
    projectCounters(afterOpposite);
    assert(domain(request).at("ok")==true && reads==3 && registrations==1);
    assert(domainGateAdmissionEvidence().at("disable")=="final-check");
    json beforeView,afterView,latest;
    addExportGates(beforeView,beforeOpposite);
    addExportGates(afterView,afterOpposite);
    addExportGates(latest,gateSnapshot());
    projectCounters(beforeOpposite);
    projectCounters(gateSnapshot());
    assert(beforeView.at("domainGateAtReadV1")==json({{"direction","enable"},{"ordinal",3}}));
    assert(afterView.at("domainGateAtReadV1")==json({{"direction","disable"},{"ordinal",3}}));
    assert(latest.at("domainGateAtReadV1")==json({{"direction","enable"},{"ordinal",4}}));
    assert(beforeView.at("detailEnabled")==true && afterView.at("detailEnabled")==false);
    std::cout<<"PASS cross-direction gate snapshot, refusal retention and frozen projection"<<std::endl;
    const auto savedAdmission=domainGateAdmissionEvidence();
    assert(domainGateRetirementEvidence().at("enable")=="snapshot-unavailable");
    assert(domainGateRetirementEvidence().at("disable")=="not-observed");
    const char* reasons[]={"snapshot-unavailable","scope-changed","publication-changed","revoked"};
    for(bool next:{false,true})for(int code=12;code<=15;++code){
        fault=code;
        const auto priorEffects=effects,priorSaves=saves;
        const auto prior=domainGateRetirementEvidence();
        const auto old=domainGateLastPublished();
        auto args=request;args["enabled"]=next;
        const auto denied=domain(args);
        assert(denied.at("gateRefusalV1")=="retired-before-write" && !denied.contains("gateAdmissionV1"));
        assert(reads==3 && registrations==1 && effects==priorEffects && saves==priorSaves);
        const auto now=domainGateRetirementEvidence();
        assert(now.at(next?"enable":"disable")==reasons[code-12]);
        assert(denied.at("gateRetirementV1")==reasons[code-12]);
        std::cout<<"retirementFixture="<<json({{"enabled",next},{"reply",denied}}).dump()<<std::endl;
        assert(now.at(next?"disable":"enable")==prior.at(next?"disable":"enable"));
        assert(domainGateLastPublished()==old && domainGateAdmissionEvidence()==savedAdmission);
    }
    fault=0;
    std::cout<<"PASS eight last-check failures without additional reads or writes"<<std::endl;
    std::cout<<"admission="<<domainGateAdmissionEvidence().dump()<<'\n';
    std::cout<<"PASS real power scope: 11 admission failures, no diagnostic recapture or gate writes\n";
}
`);
},{required:true,extension:'.cpp'});
