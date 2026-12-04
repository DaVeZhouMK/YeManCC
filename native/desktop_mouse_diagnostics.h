#pragma once
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <limits>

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
    Count
};

class RouteFacts {
    static constexpr std::array names{
        "guiUnavailable", "activeWindow", "capture", "destination", "cursorPositionChanged",
        "guiChangedAtHit", "contextRevoked", "staleFrame", "sourceChanged", "positionRejected",
        "cursorUnknown", "cursorHidden", "cursorSuppressed", "cursorVisible",
        "wakeRouteChanged", "wakeNotSubmitted", "wakeRejected", "wakeSubmitted",
        "feedSafety", "feedDeckProof", "feedFocus", "feedRelease", "feedGameProof", "feedSilence", "feedOverflow", "mapperReset",
        "producerQueuedFrames", "producerQueuedPointerFrames", "consumerFrames", "consumerPointerFrames",
        "consumerLeaseRejected", "moveDispatch", "positionSubmitted", "positionNoop",
        "firstMoveWakeSubmitted"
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
            {"snapshotAtomicAcrossCounters",false},{"snapshotAtomicWithLogFiles",false},{"counts",snapshot<Json>()}};
    }
};

} // namespace ymcc::desktopMouse
