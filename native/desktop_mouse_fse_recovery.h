#pragma once
#include <cstdint>

namespace ymcc::desktopMouse {
inline constexpr std::uint64_t FseQuietProbeGapMs=1000;
inline constexpr std::uint64_t FseFinalProbeGapMs=3000;
// Written only by the existing asynchronous foreground identity reader.
struct FseExitObservation {
    std::uint64_t focus=0,power=0,suspend=0,safety=0;
    std::uint64_t exitFocus=0,exitAt=0,observedAt=0;
    bool wasActive=false,inactiveKnown=false,firstActiveEdge=false,attempted=false;
    bool desktopSettleSpent=false,desktopFinalRetrySpent=false;
    bool desktopFinalFocusRetryUsed=false;
    bool desktopSettleInterrupted=false;
    std::uint64_t desktopFinalRetryAt=0; // absolute reservation; identity replacement cannot renew it

    bool sameScope(std::uint64_t p,std::uint64_t s,std::uint64_t b) const noexcept {
        return power==p && suspend==s && safety==b;
    }
    bool sampled(std::uint64_t f,std::uint64_t p,std::uint64_t s,std::uint64_t b) const noexcept {
        return focus==f && sameScope(p,s,b);
    }
    bool needsFollowup(std::uint64_t now,std::uint64_t budget,std::uint64_t spent) const noexcept {
        return wasActive || (exitFocus!=spent && exitLive(now,budget));
    }
    struct ProbePlan { bool read=false; std::uint64_t revisitAt=0; };
    ProbePlan plan(std::uint64_t f,std::uint64_t p,std::uint64_t s,std::uint64_t b,
            std::uint64_t now,std::uint64_t budget,std::uint64_t spent,bool revisitSampledFocus=false) const noexcept {
        if(!sameScope(p,s,b)||!attempted)return {true};
        if(focus==f&&!(revisitSampledFocus&&wasActive))return {};
        // Keep the first exit opportunity fast. Later edges share one read
        // of the latest focus on the policy worker's existing wake.
        if(firstActiveEdge||now<observedAt||now-observedAt>=FseQuietProbeGapMs)return {true};
        return {false,needsFollowup(now,budget,spent)?observedAt+FseQuietProbeGapMs:0};
    }
    void markProbe(std::uint64_t p,std::uint64_t s,std::uint64_t b,std::uint64_t now) noexcept {
        if(!sameScope(p,s,b))*this={};
        power=p;suspend=s;safety=b;observedAt=now;
        attempted=true;
        firstActiveEdge=false;
    }
    bool observe(std::uint64_t f,std::uint64_t p,std::uint64_t s,std::uint64_t b,
            std::uint64_t now,bool known,bool active,bool revisitSampledFocus=false) noexcept {
        if(sampled(f,p,s,b)&&!(revisitSampledFocus&&wasActive))return false;
        markProbe(p,s,b,now);
        focus=f;
        inactiveKnown=known && !active;
        const bool exited=inactiveKnown && wasActive;
        firstActiveEdge=known && active && !wasActive;
        if(firstActiveEdge){
            desktopSettleSpent=desktopFinalRetrySpent=desktopFinalFocusRetryUsed=false;
            desktopFinalRetryAt=0;
        }
        if(known&&!active){desktopFinalRetryAt=0;desktopSettleInterrupted=false;}
        if(known && active)exitFocus=exitAt=0;
        if(exited){exitFocus=f;exitAt=now;}
        if(known)wasActive=active;
        return exited;
    }
    std::uint64_t retry(std::uint64_t now,std::uint64_t budget,std::uint64_t spent) const noexcept {
        // The shell can change foreground more than once before settling.
        // Repeated inactive observations neither extend nor duplicate the exit.
        return inactiveKnown && exitFocus!=spent && exitLive(now,budget)?exitFocus:0;
    }
private:
    bool exitLive(std::uint64_t now,std::uint64_t budget) const noexcept {
        return exitFocus && now>=exitAt && now-exitAt<budget;
    }
};
}
