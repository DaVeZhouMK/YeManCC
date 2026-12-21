#pragma once
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <utility>

namespace ymcc::desktopMouse {

enum class RouteFact : std::uint8_t {
    GuiUnavailable, ActiveWindow, Capture, Destination, CursorPositionChanged,
    GuiChangedAtHit, ContextRevoked, StaleFrame, SourceChanged, PositionRejected,
    CursorUnknown, CursorHidden, CursorSuppressed, CursorVisible,
    WakeRouteChanged, WakeNotSubmitted, WakeRejected, WakeSubmitted,
    FeedSafety, FeedDeckProof, FeedFocus, FeedRelease, FeedGameProof, FeedSilence, FeedOverflow, MapperReset,
    ProducerQueuedFrames, ProducerQueuedPointerFrames, ConsumerFrames, ConsumerPointerFrames,
    ConsumerLeaseRejected, MoveDispatch, PositionSubmitted, PositionNoop,
    FirstMoveWakeSubmitted,
    WakeBlockedCapture, WakeBlockedActive, WakeBlockedYmcc, WakeGuiUnavailable,
    ActivationWakeSubmitted, ActivationWakeRejected, ActivationWakeDeferred,
    Count
};

class RouteFacts {
    struct MoveStart {std::uint64_t request=0,refreshed=0,armed=0,power=0;bool manual=false;};
    struct MoveSubmission {MoveStart start;std::uint64_t frame=0,submitted=0;RouteFact api=RouteFact::PositionSubmitted;};
    static constexpr unsigned FirstMoveCapacity=16;
    MoveStart pendingMove_; // Policy worker only, as with the dispatch counters.
    std::array<MoveSubmission,FirstMoveCapacity> firstMoves_{};
    std::atomic<unsigned> firstMoveCount_{0};
    static constexpr std::array names{
        "guiUnavailable", "activeWindow", "capture", "destination", "cursorPositionChanged",
        "guiChangedAtHit", "contextRevoked", "staleFrame", "sourceChanged", "positionRejected",
        "cursorUnknown", "cursorHidden", "cursorSuppressed", "cursorVisible",
        "wakeRouteChanged", "wakeNotSubmitted", "wakeRejected", "wakeSubmitted",
        "feedSafety", "feedDeckProof", "feedFocus", "feedRelease", "feedGameProof", "feedSilence", "feedOverflow", "mapperReset",
        "producerQueuedFrames", "producerQueuedPointerFrames", "consumerFrames", "consumerPointerFrames",
        "consumerLeaseRejected", "moveDispatch", "positionSubmitted", "positionNoop",
        "firstMoveWakeSubmitted",
        "wakeBlockedCapture", "wakeBlockedActive", "wakeBlockedYmcc", "wakeGuiUnavailable",
        "activationWakeSubmitted", "activationWakeRejected", "activationWakeDeferred"
    };
    static_assert(names.size()==static_cast<std::size_t>(RouteFact::Count));
    std::array<std::atomic<std::uint32_t>,names.size()> counts_{};
    void increment(RouteFact fact) noexcept {
        auto& count=counts_[static_cast<std::size_t>(fact)];
        const auto previous=count.load(std::memory_order_relaxed);
        if(previous!=limit)count.store(previous+1,std::memory_order_relaxed);
    }
public:
    static constexpr auto limit=std::numeric_limits<std::uint32_t>::max();

    // Disjoint counters: the serialized reader records inbox pushes; the
    // policy worker records consumption and dispatch. Exports are live reads.
    void recordProducerQueue(bool pointing) noexcept {
        increment(RouteFact::ProducerQueuedFrames);
        if(pointing)increment(RouteFact::ProducerQueuedPointerFrames);
    }
    void record(RouteFact fact) noexcept {increment(fact);}
    void armFirstMove(std::uint64_t request,std::uint64_t refreshed,std::uint64_t armed,std::uint64_t power,bool manual=false) noexcept {
        pendingMove_={};
        if(power && request && request<=refreshed && refreshed<=armed && firstMoveCount_.load(std::memory_order_relaxed)<FirstMoveCapacity)
            pendingMove_={request,refreshed,armed,power,manual};
    }
    void cancelFirstMove() noexcept {pendingMove_={};}
    template<class Clock> void recordMove(RouteFact api,bool detail,bool differentPoint,std::uint64_t frame,
                                          std::uint64_t framePower,Clock clock) noexcept {
        if(detail)increment(api);
        if(!pendingMove_.armed || !differentPoint || frame<pendingMove_.armed || framePower!=pendingMove_.power)return;
        const auto start=pendingMove_;
        pendingMove_={}; // Do not relabel later motion if detail was disabled at first submission.
        if(!detail)return;
        const auto now=clock();
        if(now<frame)return;
        const auto index=firstMoveCount_.load(std::memory_order_relaxed);
        firstMoves_[index]={start,frame,now,api};
        // Published slots are immutable. Export needs no coordination with dispatch.
        firstMoveCount_.store(index+1,std::memory_order_release);
    }

    template<class Json> Json firstMoveSnapshot(std::uint64_t tick) const {
        auto rows=Json::array();
        const auto size=firstMoveCount_.load(std::memory_order_acquire);
        for(unsigned i=0;i<size;++i){
            const auto& move=firstMoves_[i];
            if(move.submitted>tick)break;
            rows.push_back({{"requestTickMs",move.start.request},{"refreshProvedTickMs",move.start.refreshed},
                {"requestPowerGeneration",move.start.power},{"requestMode",move.start.manual?"on":"auto"},
                {"feedArmedTickMs",move.start.armed},{"frameTickMs",move.frame},{"submittedTickMs",move.submitted},
                {"api",move.api==RouteFact::WakeSubmitted?"SendInput":"SetCursorPos"}});
        }
        return {{"schemaVersion",1},{"scope","first accepted distinct-point submission per observed Win5 cold exclusive feed; not cursor visibility or hardware proof"},
            {"capacity",FirstMoveCapacity},{"rows",std::move(rows)}};
    }

    template<class Json> Json snapshot() const {
        auto out=Json::object();
        for(std::size_t i=0;i<names.size();++i)out[names[i]]=counts_[i].load(std::memory_order_relaxed);
        return out;
    }

    template<class Json> Json exportSnapshot(std::uint32_t pid,const Json& birth,
                                             bool detailEnabled,std::uint64_t tick) const {
        return {{"schemaVersion",2},{"writerPid",pid},{"writerProcessCreation100ns",birth},
            {"scope","current-process;opt-in-detail-periods;route-observations-not-device-or-visibility-proof"},
            {"detailEnabledAtSnapshot",detailEnabled},{"capturedAtTickMs",tick},{"counterLimit",limit},
            {"snapshotAtomicAcrossCounters",false},{"snapshotAtomicWithLogFiles",false},{"counts",snapshot<Json>()},
            {"firstExclusiveMove",firstMoveSnapshot<Json>(tick)}};
    }
};

} // namespace ymcc::desktopMouse
