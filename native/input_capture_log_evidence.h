#pragma once
// Caller holds the existing input-capture writer mutex. No IO or allocation
// while observing a failure;JSON is created only for an explicit log export.
#include <array>
#include <cmath>
#include <atomic>
#include <cstdint>
#include <memory>
#include <string_view>
#include "json.hpp"
namespace ymcc::logging {
struct NeptuneCapture {
    std::uint64_t tick, power, raw, captured, age, revision;
    std::uint32_t sequence;
    std::array<double,6> axes;

    bool same(const NeptuneCapture& b) const noexcept {
        if (tick!=b.tick || sequence!=b.sequence || revision!=b.revision || captured!=b.captured ||
            power!=b.power || raw!=b.raw || age!=b.age) return false;
        for (std::size_t i=0;i<axes.size();++i) {
            if (!std::isfinite(axes[i]) || axes[i]!=b.axes[i] ||
                std::signbit(axes[i])!=std::signbit(b.axes[i])) return false;
        }
        return true;
    }
    nlohmann::json record() const {
        return {{"t",tick},{"kind","controller-family-imu"},{"family","neptune-hid"},
            {"powerGeneration",power},{"rawGeneration",raw},{"capturedAt",captured},{"sampleAgeMs",age},
            {"scope","selected-controller-report;complete-motion-admission-independent"},
            {"dps",{{"x",axes[0]},{"y",axes[1]},{"z",axes[2]}}},
            {"g",{{"x",axes[3]},{"y",axes[4]},{"z",axes[5]}}},
            {"neptuneRevSeqV1",nlohmann::json::array({revision,sequence})}};
    }
};

enum class CaptureLogFailureStage : unsigned { OpenOrTail,NotReady,Write,Flush,ExportFlush,ExportException,Count };
inline constexpr std::array<const char*,6> captureLogFailureNames={
    "stream-open-or-tail","stream-not-ready","stream-write","stream-flush","export-flush","export-flush-exception"};
template<std::uint64_t Limit=9007199254740991ULL>
class BasicCaptureLogFailureEvidence {
    static_assert(Limit>0&&Limit<=9007199254740991ULL);
public:
    struct Witness { CaptureLogFailureStage stage=CaptureLogFailureStage::Count;std::uint64_t tick=0; };
    struct Rotation {
        std::uint64_t replaced=0,closeFailures=0,replaceFailures=0;
        std::uint64_t lastFailureTick=0;
        unsigned long lastError=0;
        bool lastFailureWasClose=false,retryDelayed=false;
    };
    struct Maintenance {
        std::uint64_t resets=0,resetFailures=0,lastResetTick=0,lastFailedTick=0,lastFailedBytes=0;
        bool lastResetOk=false,failedBytesKnown=false;
        const char* restartState=nullptr;
        std::array<char,65> restartTailDigest{};
        std::shared_ptr<const nlohmann::json> restartWindow;
        bool priorBytesKnown=false;
        std::uint64_t priorBytes=0;
        std::uint64_t clearTick=0;
        bool clearSeen=false,closeFailed=false,queueBoundaryApplied=false;
        const char* active="not-attempted";
        const char* previous="not-attempted";
    };
    struct Snapshot {
        std::uint64_t count=0;std::array<std::uint64_t,6> byStage{};
        Witness first,last;bool streamOpen=false,streamGood=false;
        Rotation rotation;
        Maintenance maintenance;
    };
    void observe(CaptureLogFailureStage stage,std::uint64_t tick) noexcept {
        const auto index=static_cast<unsigned>(stage);if(index>=captureLogFailureNames.size())return;
        if(first_.stage==CaptureLogFailureStage::Count)first_={stage,tick};
        last_={stage,tick};if(count_<Limit)++count_;if(byStage_[index]<Limit)++byStage_[index];
    }
    bool rotationDue(std::uint64_t now) const noexcept {
        return !rotation_.retryDelayed || now-rotation_.lastFailureTick>=1000;
    }
    void observeRotation(std::uint64_t now,bool closed,bool replaced,unsigned long error) noexcept {
        auto& count=!closed?rotation_.closeFailures:replaced?rotation_.replaced:rotation_.replaceFailures;
        if(count<Limit)++count;
        rotation_.retryDelayed=!closed||!replaced;
        if(rotation_.retryDelayed){
            rotation_.lastFailureTick=now;
            rotation_.lastFailureWasClose=!closed;
            rotation_.lastError=closed?error:0;
        }
    }
    void observeReset(bool ok,bool known,std::uint64_t bytes,std::uint64_t tick) noexcept {
        auto& m=maintenance_;
        if(m.resets<Limit)++m.resets;
        m.lastResetOk=ok;m.lastResetTick=tick;
        if(!ok){
            if(m.resetFailures<Limit)++m.resetFailures;
            m.lastFailedTick=tick;m.failedBytesKnown=known;m.lastFailedBytes=bytes;
        }
    }
    void beginClear(std::uint64_t tick) noexcept {
        auto& m=maintenance_;
        m.clearSeen=true;m.clearTick=tick;m.closeFailed=false;m.queueBoundaryApplied=false;
        m.active=m.previous="not-attempted";
    }
    void observeRestart(const char* state,bool known,std::uint64_t bytes,const std::array<char,65>& tailDigest,
                        const std::shared_ptr<const nlohmann::json>& window) noexcept {
        maintenance_.restartState=state;
        maintenance_.restartWindow=window;
        maintenance_.restartTailDigest=tailDigest;
        maintenance_.priorBytesKnown=known;
        maintenance_.priorBytes=bytes;
    }
    void clearCloseFailed() noexcept {maintenance_.closeFailed=true;}
    void clearQueueApplied() noexcept {maintenance_.queueBoundaryApplied=true;}
    void observeClearFile(bool previous,std::string_view state) noexcept {
        if(previous&&(state=="deleted"||state=="missing"))maintenance_.restartWindow.reset();
        (previous?maintenance_.previous:maintenance_.active)=state=="deleted"?"deleted":
            state=="missing"?"missing":state=="skipped"?"skipped":"error";
    }
    Snapshot snapshot(bool open,bool good) const noexcept {return {count_,byStage_,first_,last_,open,good,rotation_,maintenance_};}
    static nlohmann::json describe(const Snapshot& view,unsigned long writerPid) {
        const auto witness=[](const Witness& value)->nlohmann::json {
            const auto index=static_cast<unsigned>(value.stage);
            if(index>=captureLogFailureNames.size())return nullptr;
            return {{"stage",captureLogFailureNames[index]},{"tickMs",value.tick}};
        };
        nlohmann::json stages=nlohmann::json::object();
        for(size_t i=0;i<captureLogFailureNames.size();++i)stages[captureLogFailureNames[i]]=view.byStage[i];
        const auto& r=view.rotation;
        nlohmann::json last=nullptr;
        if(r.closeFailures||r.replaceFailures){
            last={{"stage",r.lastFailureWasClose?"close":"replace"},{"tickMs",r.lastFailureTick},
                  {"win32Error",r.lastError?nlohmann::json(r.lastError):nlohmann::json(nullptr)}};
        }
        const auto& m=view.maintenance;
        nlohmann::json reset=nullptr,failed=nullptr,clear=nullptr;
        if(m.resets)reset={{"ok",m.lastResetOk},{"tickMs",m.lastResetTick}};
        if(m.resetFailures)failed={{"tickMs",m.lastFailedTick},
            {"observedBytes",m.failedBytesKnown?nlohmann::json(m.lastFailedBytes):nlohmann::json(nullptr)}};
        if(m.clearSeen)clear={{"tickMs",m.clearTick},{"closeFailed",m.closeFailed},
            {"active",m.active},{"previous",m.previous},{"queueBoundaryApplied",m.queueBoundaryApplied}};
        nlohmann::json restart=nullptr;
        if(m.restartState)restart={{"state",m.restartState},{"priorBytes",m.priorBytesKnown?
            nlohmann::json(m.priorBytes):nlohmann::json(nullptr)},{"tickMs",m.lastResetTick},
            {"movedTailSha256",m.restartTailDigest[0]?nlohmann::json(m.restartTailDigest.data()):nlohmann::json(nullptr)}};
        nlohmann::json receipt={{"schema","ymcc.input-capture-log-failures/1"},{"writerPid",writerPid},{"writerLifetimeKnown",false},
            {"restartV1",std::move(restart)},
            {"maintenanceV1",{{"resets",m.resets},{"resetFailures",m.resetFailures},
                {"lastReset",std::move(reset)},{"lastResetFailure",std::move(failed)},{"lastClear",std::move(clear)}}},
            {"rotationV1",{{"replaced",r.replaced},{"closeFailures",r.closeFailures},{"replaceFailures",r.replaceFailures},
                {"lastAttemptFailed",r.retryDelayed},{"lastFailure",std::move(last)}}},
            {"failureObservations",view.count},{"counterLimit",Limit},{"counterSaturated",view.count==Limit},
            {"countsByStage",std::move(stages)},{"first",witness(view.first)},{"last",witness(view.last)},
            {"streamOpen",view.streamOpen},{"streamGood",view.streamGood},
            {"osErrorCodeKnown",false},{"osErrorCode",nullptr},
            {"clockScope","tickMs=original-failure-observation;Windows-boot-monotonic;zero-is-valid"},
            {"scope","current-Native-input-capture-IO-failure-observations;not-lost-row-or-complete-delivery-proof"},
            {"serializationExceptionsCounted",false},{"completeHistoryProven",false}};
        if(m.restartWindow)receipt["restartWindowV1"]=*m.restartWindow;
        return receipt;
    }
private:
    Rotation rotation_;
    Maintenance maintenance_;
    std::uint64_t count_=0;std::array<std::uint64_t,6> byStage_{};Witness first_,last_;
};
using CaptureLogFailureEvidence=BasicCaptureLogFailureEvidence<>;

enum class CaptureAppendResult : unsigned {
    NoPath, OpenOrTail, NotReady, Write, Flush, Threw, NotAttempted, Accepted
};
inline constexpr std::array<const char*,static_cast<unsigned>(CaptureAppendResult::Accepted)> captureDrainNames={
    "no-path","stream-open-or-tail","stream-not-ready","stream-write","stream-flush","append-threw","not-attempted"};

// Starts and snapshots use the existing queue mutex. Only batch retirement
// and failure accounting run outside it; no shared counter updates for good rows.
class CaptureDrainEvidence {
public:
    static constexpr std::uint64_t limit=9007199254740991ULL;
    struct Snapshot {
        std::uint64_t batches=0,rows=0,evictions=0,active=0;
        std::uint64_t extraCopiesDropped=0;
        std::array<std::uint64_t,captureDrainNames.size()> failures{};
        std::uint64_t clears=0,queuedRemoved=0,evictionsRemoved=0,takenSkipped=0,noticesSkipped=0;
    };
    class Batch {
    public:
        Batch()=default;
        Batch(const Batch&)=delete;
        Batch& operator=(const Batch&)=delete;
        void start(CaptureDrainEvidence& owner,std::uint64_t rows,std::uint64_t evictions) noexcept {
            if (owner_ || (!rows && !evictions)) return;
            owner_=&owner;
            generation_=owner.clears_;
            remaining_=rows;
            add(owner.batches_,1);
            add(owner.rows_,rows);
            add(owner.evictions_,evictions);
            owner.active_.fetch_add(1,std::memory_order_relaxed);
        }
        void beginRow() noexcept { --remaining_; appending_=true; }
        // Start reads under the queue lock, append under the writer lock.
        // Only a successful clear can advance the generation, under both.
        bool cleared() const noexcept {return owner_ && generation_!=owner_->clears_;}
        void stopAfterClear() noexcept {
            if(appending_){++remaining_;appending_=false;}
            else addAtomic(owner_->noticesSkipped_,1);
            addAtomic(owner_->takenSkipped_,remaining_);
            // The destructor includes this suffix in not-attempted, never in append-threw.
        }
        void finishRow(CaptureAppendResult result) noexcept {
            appending_=false;
            if(result!=CaptureAppendResult::Accepted)owner_->record(result,1);
        }
        ~Batch(){
            if(!owner_)return;
            if(appending_)owner_->record(CaptureAppendResult::Threw,1);
            if(remaining_)owner_->record(CaptureAppendResult::NotAttempted,remaining_);
            owner_->active_.fetch_sub(1,std::memory_order_release);
        }
    private:
        CaptureDrainEvidence* owner_=nullptr;
        std::uint64_t remaining_=0,generation_=0;
        bool appending_=false;
    };
    // Only consult this key when the queue is nonempty. All pushes set or
    // invalidate it under the same lock; clear/swap always leave an empty queue.
    void setTail(const NeptuneCapture* key) noexcept {
        tailCopies_=key?1u:0u;
        if(key)tailKey_=*key;
    }
    bool foldTail(nlohmann::json& row,const NeptuneCapture& key) {
        if(!tailCopies_ || tailCopies_>=16 || !tailKey_.same(key))return false;
        row["neptuneCopiesV1"]=tailCopies_+1;
        ++tailCopies_;
        return true;
    }
    // Queue mutex only. The existing eviction count always counts physical slots.
    void observeEvictedSlot(const nlohmann::json& row) {
        const auto it=row.find("neptuneCopiesV1");
        if(it!=row.end() && it->is_number_unsigned()){
            const auto copies=it->get<std::uint64_t>();
            if(copies>=2 && copies<=16)add(extraCopiesDropped_,copies-1);
        }
    }
    std::uint64_t takeExtraCopiesDropped() noexcept {
        const auto value=extraCopiesDropped_;
        extraCopiesDropped_=0;
        return value;
    }
    bool canClear() const noexcept {return clears_<limit;}
    void clearQueued(std::uint64_t rows,std::uint64_t evictions) noexcept {
        ++clears_;
        extraCopiesDropped_=0;
        add(queuedRemoved_,rows);
        add(evictionsRemoved_,evictions);
    }
    Snapshot snapshot() const noexcept {
        Snapshot view{batches_,rows_,evictions_,active_.load(std::memory_order_acquire)};
        for(std::size_t i=0;i<failures_.size();++i)view.failures[i]=failures_[i].load(std::memory_order_relaxed);
        view.extraCopiesDropped=extraCopiesDropped_;
        view.clears=clears_;
        view.queuedRemoved=queuedRemoved_;
        view.evictionsRemoved=evictionsRemoved_;
        view.takenSkipped=takenSkipped_.load(std::memory_order_relaxed);
        view.noticesSkipped=noticesSkipped_.load(std::memory_order_relaxed);
        return view;
    }
private:
    void record(CaptureAppendResult result,std::uint64_t count) noexcept {
        addAtomic(failures_[static_cast<unsigned>(result)],count);
    }
    static void addAtomic(std::atomic<std::uint64_t>& value,std::uint64_t count) noexcept {
        auto old=value.load(std::memory_order_relaxed);
        while(old<limit){
            const auto next=count>=limit-old?limit:old+count;
            if(value.compare_exchange_weak(old,next,std::memory_order_relaxed))break;
        }
    }
    static void add(std::uint64_t& total,std::uint64_t n) noexcept {
        total=n>=limit-total?limit:total+n;
    }
    NeptuneCapture tailKey_{};
    unsigned tailCopies_=0;
    std::uint64_t batches_=0,rows_=0,evictions_=0,extraCopiesDropped_=0;
    std::uint64_t clears_=0,queuedRemoved_=0,evictionsRemoved_=0;
    std::atomic<std::uint64_t> takenSkipped_{0},noticesSkipped_{0};
    std::atomic<std::uint64_t> active_{0};
    std::array<std::atomic<std::uint64_t>,captureDrainNames.size()> failures_{};
};

struct CaptureQueueExportSnapshot {
    std::uint64_t queuedRows=0,capacityRows=0,evictionsSinceLastDrainOrReset=0;
    bool pendingSignal=false;
    CaptureDrainEvidence::Snapshot drains;
    std::uint64_t tick=0;
};
inline nlohmann::json describeCaptureQueueExport(const CaptureQueueExportSnapshot& view,unsigned long writerPid,
                                                  const nlohmann::json& birth) {
    const auto& d=view.drains;
    constexpr auto limit=CaptureDrainEvidence::limit;
    auto failures=nlohmann::json::object();
    for(std::size_t i=0;i<captureDrainNames.size();++i)failures[captureDrainNames[i]]=d.failures[i];
    return {{"schema","ymcc.input-capture-queue-export/2"},{"writerPid",writerPid},{"writerLifetimeKnown",birth.is_string()},
        {"drainFailuresV1",std::move(failures)},
        {"queueClearV1",{{"clears",d.clears},{"queuedRowsRemoved",d.queuedRemoved},
            {"queuedEvictionsRemoved",d.evictionsRemoved},{"takenRowsSkipped",d.takenSkipped},
            {"takenDropNoticesSkipped",d.noticesSkipped}}},
        {"writerProcessCreation100ns",birth},{"snapshotTickKnown",true},{"snapshotTickMs",view.tick},
        {"activeDrainBatches",d.active},{"drainBatchesStarted",d.batches},{"rowsTakenByDrains",d.rows},
        {"evictionsTakenByDrains",d.evictions},{"drainCounterLimit",limit},
        {"drainCounterSaturated",d.batches==limit||d.rows==limit||d.evictions==limit},
        {"queuedRows",view.queuedRows},{"capacityRows",view.capacityRows},{"pendingSignal",view.pendingSignal},
        {"evictionsSinceLastDrainOrReset",view.evictionsSinceLastDrainOrReset},{"counterSaturationProtected",false},
        {"neptuneExtraCopiesDroppedV1",d.extraCopiesDropped},
        {"evictionCounterIsLifetimeHistory",false},{"detachedRowsKnown",false},{"detachedRows",nullptr},
        {"queueDrainedByExport",false},{"atomicWithStreamFlushOrFileCopy",false},{"completeDeliveryProven",false},
        {"scope","current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery"}};
}
}
