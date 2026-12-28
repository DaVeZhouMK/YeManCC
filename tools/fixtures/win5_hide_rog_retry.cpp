#include <atomic>
#include <cstring>
#include <iostream>
#include <mutex>
#include <string>
#include "json.hpp"
using json=nlohmann::json;
enum class PowerLifecycle { Ready, Hold };
enum class YmccFamily { Gpd, OneXPlayer, Rog, Unknown, SteamDeck };
struct { bool isolated=false; } g_aiFanMockSession;
static constexpr auto win5Class="HandheldCompanion.Devices.GPDWin5";
struct { bool resolved=true; YmccFamily family=YmccFamily::Gpd; std::string deviceClass=win5Class; } g_machineIdentity;
struct {
    unsigned epoch=0,productId=0,suppressTick=0;
    bool identityMatched=false,hasControl=false,hasStableInput=false,restoreRequired=false,suppressed=false,hidSeenAfterSuppress=false;
} g_rog;
struct { bool appliedKnown=false; } g_rogRemapThrottle;
static std::atomic g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic g_inputReady{true},g_wakeHoldPhysicalUnhide{false},g_rogSessionOpsFakeActive{false},g_exitRequested{false};
static unsigned generation=1,probes=0,closes=0,binds=0,delays=0,writes=0,remaps=0;
static bool absent=true,renew=false,failProbe=false;
static std::atomic<unsigned> g_rogRemapDevGen{1},g_xinputTopologyEpoch{1},g_sharedPowerSuspendSerial{0};
static std::mutex g_rogRecoverPendingMx;
static struct {unsigned device=0;} g_rogRecoverPending;
static std::string mode;
static std::string skip;
static const char* powerLifecycleName(PowerLifecycle){return "fixture";}
static void appendNativeLifecycleLog(const char*,const json&){}
static void rogRemapLog(const char*,const json& data){if(data.contains("skip"))skip=data.at("skip").get<std::string>();}
static bool rogRemapTerminalReason(const char* why){return !std::strcmp(why,"exit")||!std::strcmp(why,"destroy");}
struct RogRemapGuardScope { bool acquired=true; };
struct RogRemapBoundaryScope { explicit RogRemapBoundaryScope(unsigned){} bool entered=true; };
static constexpr unsigned kRogRemapTerminalWaitBudgetMs=1;
static void rogRemapNoteExitUnresolved(const char*){}
struct RogSessionOps {
    void closeSession(bool)const{++closes;}
    void ensureSession()const{++binds;}
    bool writeFace()const{++writes;return true;}
    void retryDelay()const{++delays;}
};
static const RogSessionOps& rogSessionOps(){static const RogSessionOps ops;return ops;}
static bool machineIsRogAllyFamily(){return g_machineIdentity.family==YmccFamily::Rog;}
static unsigned currentPowerGeneration(){return generation;}
static bool rogHideRetryHasNoCandidate(){
    ++probes;
    if(renew)++generation;
    if(failProbe)throw 1;
    if(mode=="device-change")++g_rogRemapDevGen;
    if(mode=="topology-change")++g_xinputTopologyEpoch;
    if(mode=="suspend-race")++g_sharedPowerSuspendSerial;
    if(mode=="pending-bind")g_rogRecoverPending.device=1;
    if(mode=="late-exit")g_exitRequested=true;
    if(mode=="late-control")g_rog.hasControl=true;
    return absent;
}
static bool rogEnsureRetrySession(const RogSessionOps&,bool*){++binds;return true;}
static void rogLogXboxFaceWrite(const char*,bool,bool,unsigned){}
static bool rogRemapCoreLocked(bool,const char*,bool,bool*){++remaps;return true;}
#include "win5-hide-rog-consumer.inc"

int main(){
    unsigned tests=0,failed=0;
    for(const char* reason:{"window-hidden","boot","resume","exit","destroy"}){
        const bool terminal=rogRemapTerminalReason(reason);
        for(const char* name:{"absent","unresolved","desktop","another-gpd","deck","onex","candidate-or-unknown","probe-failure",
                             "power-change","device-change","topology-change","suspend-race","pending-bind","late-control",
                             "restore-debt","known-control","known-remap","rog","epoch","identity","stable-input","suppressed",
                             "hid-after-suppress","fake","late-exit"}){
            mode=name;
            if(mode=="late-exit"&&terminal)continue;
            g_machineIdentity={};g_rog={};g_rogRemapThrottle={};g_rogRecoverPending={};
            generation=1;probes=closes=binds=delays=writes=remaps=0;skip.clear();
            g_exitRequested=terminal;g_rogSessionOpsFakeActive=mode=="fake";
            // In the full resume path input readiness is published AFTER the bind and face steps.
            g_inputReady=std::strcmp(reason,"resume")!=0;
            absent=mode!="candidate-or-unknown";renew=mode=="power-change";failProbe=mode=="probe-failure";
            if(mode=="restore-debt")g_rog.restoreRequired=true;
            if(mode=="known-control")g_rog.hasControl=true;
            if(mode=="known-remap")g_rogRemapThrottle.appliedKnown=true;
            if(mode=="identity")g_rog.identityMatched=true;
            if(mode=="stable-input")g_rog.hasStableInput=true;
            if(mode=="suppressed")g_rog.suppressed=true;
            if(mode=="hid-after-suppress")g_rog.hidSeenAfterSuppress=true;
            if(mode=="epoch")g_rog.epoch=1;
            if(mode=="unresolved")g_machineIdentity.resolved=false;
            if(mode=="desktop")g_machineIdentity={false,YmccFamily::Unknown,""};
            if(mode=="another-gpd")g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin4";
            if(mode=="deck")g_machineIdentity.family=YmccFamily::SteamDeck;
            if(mode=="rog")g_machineIdentity.family=YmccFamily::Rog;
            if(mode=="onex")g_machineIdentity.family=YmccFamily::OneXPlayer;
            const bool result=rogEnsureXboxFaceEnabled(reason);
            const bool bypass=mode=="absent"||mode=="desktop"||mode=="unresolved"||mode=="another-gpd"||mode=="deck"||mode=="onex";
            const bool shouldProbe=(bypass&&!(terminal&&mode=="onex"))||mode=="candidate-or-unknown"||mode=="probe-failure"||
                mode=="power-change"||mode=="device-change"||mode=="topology-change"||mode=="suspend-race"||
                mode=="pending-bind"||mode=="late-control"||mode=="late-exit";
            const char* expectedSkip=terminal&&mode=="onex"?"onex-no-rog-session-or-restore":
                mode=="absent"&&!std::strcmp(reason,"window-hidden")?"win5-no-rog-candidate-or-restore":"no-rog-candidate-or-restore";
            const bool pass=probes==unsigned(shouldProbe)&&(bypass?
                !result&&skip==expectedSkip&&!closes&&!binds&&!delays&&!writes&&!remaps:
                skip.empty()&&closes>0&&binds>0&&remaps==1&&
                (g_rog.hasControl?(result&&writes==1&&!delays):(!result&&!writes&&delays==5)));
            std::cout<<reason<<' '<<mode<<" probes="<<probes<<" delays="<<delays<<" writes="<<writes<<' '<<(pass?"PASS":"FAIL")<<'\n';
            ++tests;if(!pass)++failed;
        }
    }
    g_exitRequested=false;g_inputReady=true;g_rogSessionOpsFakeActive=false;
    for(const std::string gate:{"suspend","holding","input-not-ready","wake-hold"}){
        g_powerLifecycle=gate=="holding"?PowerLifecycle::Hold:PowerLifecycle::Ready;
        g_inputReady=gate!="input-not-ready";
        g_wakeHoldPhysicalUnhide=gate=="wake-hold";
        probes=closes=binds=delays=writes=remaps=0;
        const bool pass=!rogEnsureXboxFaceEnabled(gate=="suspend"?"suspend":"window-hidden")&&
            !probes&&!closes&&!binds&&!delays&&!writes&&!remaps;
        std::cout<<gate<<' '<<(pass?"PASS":"FAIL")<<'\n';
        ++tests;if(!pass)++failed;
    }
    std::cout<<tests<<" cases, "<<failed<<" failed\n";
    return failed?1:0;
}
