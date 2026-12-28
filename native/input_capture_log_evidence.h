#pragma once
// Caller holds the existing input-capture writer mutex. No IO or allocation
// while observing a failure;JSON is created only for an explicit log export.
#include <array>
#include <cmath>
#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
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

struct CaptureBatchStamp { std::uint64_t ordinal=0,queueReset=0,rows=0,row=0; };
struct DeckSampleIdentity {
    std::uint64_t tick=0,bus=0;
    bool present=false;
    CaptureBatchStamp batch{};
    std::uint64_t fileQueueReset=0;
};
// Error/eviction paths only. Keep no JSON, path or input payload.
inline DeckSampleIdentity deckSampleIdentity(const nlohmann::json& row) noexcept {
    try {
        if(row.contains("busTick")){
            const auto kind=row.find("kind"),source=row.find("inputSource"),connected=row.find("connected");
            const auto tick=row.find("t"),bus=row.find("busTick");
            if(kind!=row.end() && kind->is_string() && kind->get_ref<const std::string&>()=="sample" &&
               source!=row.end() && source->is_string() && source->get_ref<const std::string&>()=="neptune-hid" &&
               connected!=row.end() && connected->is_boolean() && connected->get<bool>() &&
               tick!=row.end() && tick->is_number_unsigned() && bus->is_number_unsigned())
                return {tick->get<std::uint64_t>(),bus->get<std::uint64_t>(),true};
        }
    } catch (...) {}
    return {};
}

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
        // Last two successful attempt starts in writer-lock order. Tick
        // zero and equal ticks are valid, independent of counter saturation.
        std::uint64_t olderStart=0,newerStart=0;
        unsigned starts=0;
        // Writer lock order only. Low two bits saturate at two later
        // replacements; detached batches need not finish in ordinal order.
        std::array<std::uint64_t,32> detailOrder{};
        std::size_t nextDetail=0;
        std::uint64_t lastFailureTick=0;
        std::uint64_t firstFailureTick=0,failedAttempts=0,sharingFailures=0,retryStartTick=0;
        unsigned long lastError=0;
        bool lastFailureWasClose=false,retryDelayed=false;
        DeckSampleIdentity lastFailureSample;
        bool failureBeforeClear=false;
    };
    struct Maintenance {
        std::uint64_t resets=0,resetFailures=0,lastResetTick=0,lastFailedTick=0,lastFailedBytes=0;
        bool lastResetOk=false,failedBytesKnown=false;
        std::uint64_t lastResetQueueOrdinal=0;
        const char* restartState=nullptr;
        std::array<char,65> restartTailDigest{};
        std::shared_ptr<const nlohmann::json> restartWindow;
        bool priorBytesKnown=false;
        std::uint64_t priorBytes=0;
        std::uint64_t clearTick=0;
        bool clearSeen=false,closeFailed=false,queueBoundaryApplied=false;
        bool committedClear=false;
        bool deckAppendBeforeReset=false,rotationFailureBeforeReset=false;
        std::uint64_t committedClearStart=0,clearObservation=0;
        const char* active="not-attempted";
        const char* previous="not-attempted";
    };
    struct Snapshot {
        std::uint64_t count=0;std::array<std::uint64_t,6> byStage{};
        Witness first,last;bool streamOpen=false,streamGood=false;
        Rotation rotation;
        Maintenance maintenance;
        DeckSampleIdentity deckSample;
        Witness deckFailure;
        std::uint64_t deckObservation=0;
    };
    void observe(CaptureLogFailureStage stage,std::uint64_t tick,const nlohmann::json* row=nullptr,
                 CaptureBatchStamp batch={}) noexcept {
        const auto index=static_cast<unsigned>(stage);if(index>=captureLogFailureNames.size())return;
        if(first_.stage==CaptureLogFailureStage::Count)first_={stage,tick};
        last_={stage,tick};if(count_<Limit)++count_;if(byStage_[index]<Limit)++byStage_[index];
        if(row && stage<CaptureLogFailureStage::ExportFlush){
            const auto key=deckSampleIdentity(*row);
            if(key.present){
                deckSample_=key;deckFailure_=last_;maintenance_.deckAppendBeforeReset=false;
                deckObservation_=count_;
                deckSample_.batch=batch;
                deckSample_.fileQueueReset=maintenance_.lastResetQueueOrdinal;
            }
        }
    }
    // Producer reads only this independent hint, never the writer-owned
    // counters or files. No synchronization of payloads is implied.
    std::uint64_t contextRevision() const noexcept {
        return contextRevision_.load(std::memory_order_relaxed);
    }
    void contextEvictionDrained() noexcept {
        contextRevision_.fetch_add(1,std::memory_order_relaxed);
    }
    void acceptedDetail(std::uint64_t ordinal) noexcept {
        if(!ordinal || ordinal>=9007199254740991ULL)return;
        rotation_.detailOrder[rotation_.nextDetail]=ordinal<<2;
        rotation_.nextDetail=(rotation_.nextDetail+1)%rotation_.detailOrder.size();
    }
    bool rotationDue(std::uint64_t now) const noexcept {
        return !rotation_.retryDelayed || now-rotation_.lastFailureTick>=1000;
    }
    void observeRotation(std::uint64_t now,bool closed,bool replaced,unsigned long error,
                         const nlohmann::json* trigger=nullptr,CaptureBatchStamp batch={}) noexcept {
        auto& count=!closed?rotation_.closeFailures:replaced?rotation_.replaced:rotation_.replaceFailures;
        if(count<Limit)++count;
        // The caller supplies failure observation time on error, but
        // attempt start on success. Keep the first successful retry only.
        if(!closed||!replaced){
            if(!rotation_.retryDelayed){
                rotation_.firstFailureTick=now;
                rotation_.failedAttempts=rotation_.sharingFailures=0;
            }
            if(rotation_.failedAttempts<Limit)++rotation_.failedAttempts;
            if(closed&&error==32u&&rotation_.sharingFailures<Limit)++rotation_.sharingFailures;
        }else if(rotation_.retryDelayed)rotation_.retryStartTick=now;
        rotation_.retryDelayed=!closed||!replaced;
        if(closed&&replaced){
            rotation_.olderStart=rotation_.newerStart;
            rotation_.newerStart=now;
            if(rotation_.starts<2)++rotation_.starts;
            for(auto& packed:rotation_.detailOrder)
                if(packed && (packed&3ULL)<2)++packed;
            contextRevision_.fetch_add(1,std::memory_order_relaxed);
        }
        if(rotation_.retryDelayed){
            // The next failure replaces the association, even if it is not a Deck sample.
            rotation_.lastFailureSample=trigger?deckSampleIdentity(*trigger):DeckSampleIdentity{};
            rotation_.lastFailureSample.batch=batch;
            rotation_.lastFailureSample.fileQueueReset=maintenance_.lastResetQueueOrdinal;
            rotation_.lastFailureTick=now;
            rotation_.failureBeforeClear=false;
            maintenance_.rotationFailureBeforeReset=false;
            rotation_.lastFailureWasClose=!closed;
            rotation_.lastError=closed?error:0;
        }
    }
    void observeReset(bool ok,bool known,std::uint64_t bytes,std::uint64_t tick,std::uint64_t queueOrdinal=0) noexcept {
        auto& m=maintenance_;
        if(m.resets<Limit)++m.resets;
        m.lastResetOk=ok;m.lastResetTick=tick;m.lastResetQueueOrdinal=queueOrdinal;
        // A failed attempt may also have moved the file. Preserve the exact
        // writer-lock order even for a reset and a failure on the same tick.
        m.deckAppendBeforeReset=deckSample_.present;
        m.rotationFailureBeforeReset=rotation_.failedAttempts!=0;
        rotation_.starts=0; // Even a failed reset may have moved the file.
        rotation_.detailOrder.fill(0);rotation_.nextDetail=0;
        if(ok)contextRevision_.fetch_add(1,std::memory_order_relaxed);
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
    void clearQueueApplied() noexcept {
        maintenance_.queueBoundaryApplied=true;
        maintenance_.committedClear=true;
        maintenance_.committedClearStart=maintenance_.clearTick;
        maintenance_.clearObservation=count_;
        // Writer and queue locks held. Retire sample identities, not lifetime
        // failure counts, retry deadlines or the record of a blocked rotation.
        deckSample_={};
        deckFailure_={};
        deckObservation_=0;
        maintenance_.deckAppendBeforeReset=false;
        rotation_.lastFailureSample={};
        rotation_.starts=0;
        rotation_.detailOrder.fill(0);rotation_.nextDetail=0;
        rotation_.failureBeforeClear=rotation_.failedAttempts!=0;
        // The active-file hint may have been consumed by an offer just discarded.
        contextRevision_.fetch_add(1,std::memory_order_relaxed);
    }
    void observeClearFile(bool previous,std::string_view state) noexcept {
        if(!previous&&(state=="deleted"||state=="missing"))
            contextRevision_.fetch_add(1,std::memory_order_relaxed);
        if(previous&&(state=="deleted"||state=="missing"))maintenance_.restartWindow.reset();
        (previous?maintenance_.previous:maintenance_.active)=state=="deleted"?"deleted":
            state=="missing"?"missing":state=="skipped"?"skipped":"error";
    }
    Snapshot snapshot(bool open,bool good) const noexcept {return {count_,byStage_,first_,last_,open,good,rotation_,maintenance_,deckSample_,deckFailure_,deckObservation_};}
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
        if(r.starts)receipt["rotationStartsV1"]=r.starts==2
            ? nlohmann::json::array({r.olderStart,r.newerStart})
            : nlohmann::json::array({r.newerStart});
        {
            auto order=nlohmann::json::array();
            auto unrotated=nlohmann::json::array();
            for(std::size_t i=0;i<r.detailOrder.size();++i){
                const auto packed=r.detailOrder[(r.nextDetail+i)%r.detailOrder.size()];
                if(packed&3ULL)order.push_back(nlohmann::json::array({packed>>2,packed&3ULL}));
                else if(packed)unrotated.push_back(packed>>2);
            }
            if(!order.empty())receipt["detailRotationOrderV1"]=std::move(order);
            if(!unrotated.empty())receipt["detailUnrotatedV1"]=std::move(unrotated);
        }
        if(r.failedAttempts)receipt["rotationRetryV1"]={
            {"firstFailureTickMs",r.firstFailureTick},{"failedAttempts",r.failedAttempts},
            {"sharingFailures",r.sharingFailures},{"successStartTickMs",r.retryDelayed?
                nlohmann::json(nullptr):nlohmann::json(r.retryStartTick)}};
        if(m.lastResetQueueOrdinal)receipt["startupQueueOrdinalV1"]=m.lastResetQueueOrdinal;
        if(m.resets && (view.deckSample.present || r.failedAttempts))
            receipt["deckResetOrderV1"]={{"resetTickMs",m.lastResetTick},
                {"appendBeforeReset",m.deckAppendBeforeReset},{"rotationBeforeReset",m.rotationFailureBeforeReset}};
        if(m.committedClear)receipt["deckClearObservationV1"]=m.clearObservation;
        if(m.committedClear)receipt["deckClearBoundaryV1"]={
            {"startTickMs",m.committedClearStart},{"rotationFailureBeforeClear",r.failureBeforeClear}};
        const auto batchStamp=[&](const char* field,const DeckSampleIdentity& sample){
            if(sample.present && sample.batch.ordinal)
                receipt[field]=nlohmann::json::array({sample.batch.ordinal,sample.batch.queueReset,sample.fileQueueReset});
        };
        batchStamp("deckAppendBatchV1",view.deckSample);
        batchStamp("deckRotationBatchV1",r.lastFailureSample);
        const auto& rot=r.lastFailureSample.batch;
        const auto& app=view.deckSample.batch;
        if(r.lastFailureSample.present && view.deckSample.present && rot.ordinal && rot.ordinal<Limit &&
           rot.ordinal==app.ordinal && rot.rows==app.rows && rot.row && app.row)
            receipt["deckFaultRowsV1"]=nlohmann::json::array({rot.rows,rot.row,app.row});
        if(r.lastFailureSample.present)
            receipt["lastRotationDeckSampleV1"]={{"sampleTick",r.lastFailureSample.tick},
                {"busTick",r.lastFailureSample.bus},{"failureTickMs",r.lastFailureTick}};
        if(view.deckSample.present){
            auto latest=witness(view.deckFailure);
            latest["sampleTick"]=view.deckSample.tick;
            latest["busTick"]=view.deckSample.bus;
            receipt["lastDeckAppendFailureV1"]=std::move(latest);
            receipt["deckAppendObservationV1"]=view.deckObservation;
        }
        if(m.restartWindow)receipt["restartWindowV1"]=*m.restartWindow;
        return receipt;
    }
private:
    std::atomic<std::uint64_t> contextRevision_{0};
    Rotation rotation_;
    Maintenance maintenance_;
    DeckSampleIdentity deckSample_;
    Witness deckFailure_;
    std::uint64_t deckObservation_=0;
    std::uint64_t count_=0;std::array<std::uint64_t,6> byStage_{};Witness first_,last_;
};
using CaptureLogFailureEvidence=BasicCaptureLogFailureEvidence<>;

enum class CaptureAppendResult : unsigned {
    NoPath, OpenOrTail, NotReady, Write, Flush, Threw, NotAttempted, Accepted
};
inline constexpr std::array<const char*,static_cast<unsigned>(CaptureAppendResult::Accepted)> captureDrainNames={
    "no-path","stream-open-or-tail","stream-not-ready","stream-write","stream-flush","append-threw","not-attempted"};

// Starts and snapshots use the existing queue mutex. Batch retirement,
// failure accounting and the independent status cadence use atomics.
class CaptureDrainEvidence {
public:
    static constexpr std::uint64_t limit=9007199254740991ULL;
    struct Snapshot {
        std::uint64_t batches=0,rows=0,evictions=0,active=0;
        std::uint64_t extraCopiesDropped=0,neptuneSlots=0,neptuneFolds=0;
        std::uint64_t extraDrained=0,extraCleared=0,extraReset=0,neptuneSlotsEvicted=0;
        std::uint64_t resets=0,resetRows=0,resetEvictions=0,resetContext=0;
        std::uint64_t resetsWithActive=0,lastResetActive=0,lastResetStarted=0;
        std::uint64_t contextPending=0,contextDrained=0,contextCleared=0;
        std::uint64_t detailDecision=0,lastDetailQueued=0,detailAppend=0;
        std::uint64_t gyroStatusDue=0,gyroLastGateOffOrdinal=0,evictingBatches=0,peakEvictedSlots=0;
        unsigned tailCopies=0;
        std::array<std::uint64_t,16> neptuneDrainTails{};
        std::array<std::uint64_t,captureDrainNames.size()> failures{};
        std::array<std::uint64_t,static_cast<unsigned>(CaptureAppendResult::NotAttempted)> noticeFailures{};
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
            stamp_={owner.batches_,owner.resets_,rows,0};
            add(owner.rows_,rows);
            // The swapped tail is still cached under the queue lock. A
            // notice-only drain must not count a stale tail after clear.
            if(rows && owner.tailCopies_ && owner.tailCopies_<=owner.neptuneDrainTails_.size())
                add(owner.neptuneDrainTails_[owner.tailCopies_-1],1);
            add(owner.evictions_,evictions);
            // Existing queue lock, once per affected drain, never per offer.
            if(evictions){
                noticePending_=true;
                add(owner.evictingBatches_,1);
                if(evictions>owner.peakEvictedSlots_)
                    owner.peakEvictedSlots_=evictions>limit?limit:evictions;
            }
            owner.active_.fetch_add(1,std::memory_order_relaxed);
        }
        // The notice is not one of the detached rows. Clear skips already
        // have a dedicated counter. Only failures need an atomic increment.
        void finishNotice(CaptureAppendResult result) noexcept {
            if(!noticePending_)return;
            noticePending_=false;
            const auto index=static_cast<unsigned>(result);
            if(index<owner_->noticeFailures_.size())addAtomic(owner_->noticeFailures_[index],1);
        }
        void beginRow() noexcept { --remaining_; appending_=true; }
        void beginRow(const nlohmann::json& row) noexcept {
            beginRow();
            // The record is moved by append. Keep only the sparse ordinal.
            try {
                const auto marker=row.find(std::string_view{"detailAdmissionV1"});
                if(marker!=row.end() && marker->is_number_unsigned()){
                    const auto n=marker->get<std::uint64_t>();
                    if(n && n<limit && row.value("kind","")=="sample")detailOrdinal_=n;
                }
            } catch (...) {}
        }
        // Start reads under the queue lock, append under the writer lock.
        // Only a successful clear can advance the generation, under both.
        bool cleared() const noexcept {return owner_ && generation_!=owner_->clears_;}
        std::uint64_t detailOrdinal() const noexcept {return detailOrdinal_;}
        CaptureBatchStamp stamp() const noexcept {
            auto stamp=stamp_;
            // beginRow already consumed one slot. The drop notice is not a row.
            if(appending_)stamp.row=stamp.rows-remaining_;
            return stamp;
        }
        void stopAfterClear() noexcept {
            if(appending_){
                ++remaining_;appending_=false;
                finishDetail(CaptureAppendResult::NotAttempted);
            }
            else addAtomic(owner_->noticesSkipped_,1);
            addAtomic(owner_->takenSkipped_,remaining_);
            // The destructor includes this suffix in not-attempted, never in append-threw.
        }
        void finishRow(CaptureAppendResult result) noexcept {
            appending_=false;
            if(result!=CaptureAppendResult::Accepted)owner_->record(result,1);
            finishDetail(result);
        }
        ~Batch(){
            if(!owner_)return;
            if(noticePending_)finishNotice(CaptureAppendResult::Threw);
            if(appending_){
                owner_->record(CaptureAppendResult::Threw,1);
                finishDetail(CaptureAppendResult::Threw);
            }
            if(remaining_)owner_->record(CaptureAppendResult::NotAttempted,remaining_);
            owner_->active_.fetch_sub(1,std::memory_order_release);
        }
    private:
        CaptureDrainEvidence* owner_=nullptr;
        void finishDetail(CaptureAppendResult result) noexcept {
            if(detailOrdinal_){
                owner_->publishDetailAppend(detailOrdinal_,result);
                detailOrdinal_=0;
            }
        }
        std::uint64_t remaining_=0,generation_=0,detailOrdinal_=0;
        CaptureBatchStamp stamp_{};
        bool appending_=false,noticePending_=false;
    };
    // Only consult this key when the queue is nonempty. All pushes set or
    // invalidate it under the same lock; clear/swap always leave an empty queue.
    void setTail(const NeptuneCapture* key) noexcept {
        tailCopies_=key?1u:0u;
        if(key){tailKey_=*key;add(neptuneSlots_,1);}
    }
    bool foldTail(nlohmann::json& row,const NeptuneCapture& key) {
        if(!tailCopies_ || tailCopies_>=16 || !tailKey_.same(key))return false;
        row["neptuneCopiesV1"]=tailCopies_+1;
        ++tailCopies_;add(neptuneFolds_,1);
        return true;
    }
    using DeckDrop=DeckSampleIdentity;
    DeckDrop takeDeckDrop() noexcept {
        const auto drop=deckDrop_;
        deckDrop_={};
        return drop;
    }
    // Queue mutex only. The existing eviction count always counts physical slots.
    void observeEvictedSlot(const nlohmann::json& row) {
        // Only inspect already evicted slots, never a normal push. Keep no JSON or device data.
        if(!deckDrop_.present)deckDrop_=deckSampleIdentity(row);
        // Count one physical slot even when it carries both change blocks.
        if(row.contains("testLaneConfig") || row.contains("hcSelectorCandidate"))
            add(contextSlotsDropped_,1);
        // Only NeptuneCapture::record supplies this key. Count the original
        // physical slot even if it never accepted a repeat. No per-offer work.
        if(row.contains("neptuneRevSeqV1")){
            add(neptuneSlotsEvicted_,1);
            add(neptuneSlotsPending_,1);
        }
        const auto it=row.find("neptuneCopiesV1");
        if(it!=row.end() && it->is_number_unsigned()){
            const auto copies=it->get<std::uint64_t>();
            if(copies>=2 && copies<=16)add(extraCopiesDropped_,copies-1);
        }
    }
    // Queue mutex only, immediately after Batch::start. The cap is not an identity.
    std::uint64_t evictionBatchOrdinal() const noexcept {return evictingBatches_;}
    std::uint64_t takeContextSlotsDropped(bool forDrain) noexcept {
        const auto value=contextSlotsDropped_;
        // A startup reset discards the pending count without starting a batch.
        if(forDrain)add(contextDrained_,value);
        contextSlotsDropped_=0;
        return value;
    }
    // Queue mutex only. A single-copy Neptune slot has no extra folds.
    std::uint64_t takeNeptuneSlotsDropped() noexcept {
        const auto count=neptuneSlotsPending_;
        neptuneSlotsPending_=0;
        return count;
    }
    std::uint64_t takeExtraCopiesDropped(bool forDrain) noexcept {
        const auto value=extraCopiesDropped_;
        // Extra folded offers in already evicted slots only. A queue clear
        // or startup reset is not an emitted drop notice.
        if(value)add(forDrain?extraDrained_:extraReset_,value);
        extraCopiesDropped_=0;
        return value;
    }
    // Capture thread, only at the existing one-second admission point.
    // Not an append, device read, or evidence that the domain gate stayed on.
    std::uint64_t noteGyroStatusDue(bool domainEnabled) noexcept {
        const auto ordinal=addAtomic(gyroStatusDue_,1);
        if(!domainEnabled)gyroLastGateOffOrdinal_.store(ordinal,std::memory_order_release);
        return ordinal;
    }
    // One capture thread, one packed observation per periodic admission.
    // Do not publish an ambiguous saturated ordinal or imply queue delivery.
    void noteDetailDecision(std::uint64_t ordinal,bool enabled,bool build) noexcept {
        if(ordinal && ordinal<limit)
            detailDecision_.store((ordinal<<2) | (!enabled?1ULL:build?3ULL:2ULL),std::memory_order_release);
    }
    static const char* decisionLabel(std::uint64_t packed) noexcept {
        switch(packed&3ULL){
        case 1: return "gate-off";
        case 2: return "window-closed";
        case 3: return "build";
        default: return nullptr;
        }
    }
    // The current virtual gate is read only after the status append. Carry
    // the previous decision instead, never a stale or saturated predecessor.
    const char* priorDetailDecision(std::uint64_t current) const noexcept {
        if(current<=1 || current>=limit)return nullptr;
        const auto packed=detailDecision_.load(std::memory_order_acquire);
        return (packed>>2)==current-1 ? decisionLabel(packed) : nullptr;
    }
    // Exact predecessor only. Absence says nothing about append or delivery.
    void noteDeckFrameQuiet(std::uint64_t ordinal) noexcept {
        if(ordinal && ordinal<limit)deckFrameQuiet_.store(ordinal,std::memory_order_release);
    }
    bool priorDeckFrameQuiet(std::uint64_t current) const noexcept {
        return current>1 && current<limit && deckFrameQuiet_.load(std::memory_order_acquire)==current-1;
    }
    struct DetailProgress { bool queueReturned; const char* append; };
    // Only after an exact prior build. Independent publications: an absent
    // watermark does not imply a failed queue call or a failed append.
    DetailProgress detailProgress(std::uint64_t ordinal) const noexcept {
        if(!ordinal || ordinal>=limit)return {false,"unobserved"};
        const bool queued=lastDetailQueued_.load(std::memory_order_acquire)==ordinal;
        const auto packed=detailAppend_.load(std::memory_order_acquire);
        if((packed>>3)!=ordinal)return {queued,"unobserved"};
        const auto stage=static_cast<unsigned>(packed&7ULL);
        return {queued,stage<captureDrainNames.size()?captureDrainNames[stage]:"accepted"};
    }
    // Single producer, published only after inputCaptureQueueSample returned.
    void noteDetailQueued(std::uint64_t ordinal) noexcept {
        if(ordinal && ordinal<limit)lastDetailQueued_.store(ordinal,std::memory_order_release);
    }
    // Startup already owns the queue mutex. This is a queue boundary,
    // not the later file reset result and not a user clear.
    std::uint64_t resetQueued(std::uint64_t rows,std::uint64_t evictions) noexcept {
        add(resets_,1);
        // Starts serialize on the queue lock; retirement is independent.
        // This is one observation, not a count of rows or unfinished writes.
        lastResetStarted_=batches_;
        lastResetActive_=active_.load(std::memory_order_acquire);
        if(lastResetActive_)add(resetsWithActive_,1);
        add(resetRows_,rows);
        add(resetEvictions_,evictions);
        add(resetContext_,takeContextSlotsDropped(false));
        takeExtraCopiesDropped(false);
        takeDeckDrop();
        takeNeptuneSlotsDropped();
        return resets_;
    }
    bool canClear() const noexcept {return clears_<limit;}
    void clearQueued(std::uint64_t rows,std::uint64_t evictions) noexcept {
        ++clears_;
        // Only previously evicted slots, not the still-queued rows removed now.
        add(contextCleared_,contextSlotsDropped_);
        add(extraCleared_,extraCopiesDropped_);
        takeDeckDrop();
        takeNeptuneSlotsDropped();
        contextSlotsDropped_=0;
        extraCopiesDropped_=0;
        add(queuedRemoved_,rows);
        add(evictionsRemoved_,evictions);
    }
    Snapshot snapshot() const noexcept {
        Snapshot view{batches_,rows_,evictions_,active_.load(std::memory_order_acquire)};
        view.detailAppend=detailAppend_.load(std::memory_order_acquire);
        for(std::size_t i=0;i<failures_.size();++i)view.failures[i]=failures_[i].load(std::memory_order_relaxed);
        for(std::size_t i=0;i<view.noticeFailures.size();++i)
            view.noticeFailures[i]=noticeFailures_[i].load(std::memory_order_relaxed);
        view.extraCopiesDropped=extraCopiesDropped_;
        view.extraDrained=extraDrained_;
        view.extraCleared=extraCleared_;
        view.extraReset=extraReset_;
        view.resets=resets_;
        view.resetsWithActive=resetsWithActive_;
        view.lastResetActive=lastResetActive_;
        view.lastResetStarted=lastResetStarted_;
        view.resetRows=resetRows_;
        view.resetEvictions=resetEvictions_;
        view.resetContext=resetContext_;
        view.evictingBatches=evictingBatches_;
        view.peakEvictedSlots=peakEvictedSlots_;
        // Observe the published ordinal before its upper bound. A gate
        // change between this producer sample and append is still possible.
        // Read the completion first: observing it also orders its decision.
        view.lastDetailQueued=lastDetailQueued_.load(std::memory_order_acquire);
        view.detailDecision=detailDecision_.load(std::memory_order_acquire);
        view.gyroLastGateOffOrdinal=gyroLastGateOffOrdinal_.load(std::memory_order_acquire);
        view.gyroStatusDue=gyroStatusDue_.load(std::memory_order_relaxed);
        view.contextPending=contextSlotsDropped_;
        view.contextDrained=contextDrained_;
        view.contextCleared=contextCleared_;
        view.neptuneSlots=neptuneSlots_;
        view.neptuneSlotsEvicted=neptuneSlotsEvicted_;
        view.neptuneFolds=neptuneFolds_;
        view.tailCopies=tailCopies_;
        view.neptuneDrainTails=neptuneDrainTails_;
        view.clears=clears_;
        view.queuedRemoved=queuedRemoved_;
        view.evictionsRemoved=evictionsRemoved_;
        view.takenSkipped=takenSkipped_.load(std::memory_order_relaxed);
        view.noticesSkipped=noticesSkipped_.load(std::memory_order_relaxed);
        return view;
    }
private:
    // Detached batches may finish out of order. A late older completion
    // must not overwrite a newer ordinal. One word binds result and identity.
    std::atomic<std::uint64_t> detailAppend_{0};
    void publishDetailAppend(std::uint64_t ordinal,CaptureAppendResult result) noexcept {
        static_assert(static_cast<unsigned>(CaptureAppendResult::Accepted)<8);
        const auto next=(ordinal<<3)|static_cast<unsigned>(result);
        auto old=detailAppend_.load(std::memory_order_relaxed);
        while((old>>3)<ordinal &&
              !detailAppend_.compare_exchange_weak(old,next,std::memory_order_release,std::memory_order_relaxed)){}
    }
    void record(CaptureAppendResult result,std::uint64_t count) noexcept {
        addAtomic(failures_[static_cast<unsigned>(result)],count);
    }
    static std::uint64_t addAtomic(std::atomic<std::uint64_t>& value,std::uint64_t count) noexcept {
        auto old=value.load(std::memory_order_relaxed);
        while(old<limit){
            const auto next=count>=limit-old?limit:old+count;
            if(value.compare_exchange_weak(old,next,std::memory_order_relaxed))return next;
        }
        return limit;
    }
    static void add(std::uint64_t& total,std::uint64_t n) noexcept {
        total=n>=limit-total?limit:total+n;
    }
    // Process totals at admission under the existing queue lock, independent
    // of rotation, clear, eviction and eventual file delivery.
    DeckDrop deckDrop_{};
    std::uint64_t neptuneSlots_=0,neptuneFolds_=0,contextSlotsDropped_=0,contextDrained_=0;
    NeptuneCapture tailKey_{};
    unsigned tailCopies_=0;
    std::array<std::uint64_t,16> neptuneDrainTails_{};
    std::uint64_t batches_=0,rows_=0,evictions_=0,extraCopiesDropped_=0;
    std::uint64_t evictingBatches_=0,peakEvictedSlots_=0;
    std::uint64_t extraDrained_=0,extraCleared_=0,extraReset_=0,neptuneSlotsEvicted_=0,neptuneSlotsPending_=0;
    std::uint64_t resets_=0,resetRows_=0,resetEvictions_=0,resetContext_=0;
    std::uint64_t resetsWithActive_=0,lastResetActive_=0,lastResetStarted_=0;
    std::uint64_t clears_=0,queuedRemoved_=0,evictionsRemoved_=0,contextCleared_=0;
    std::atomic<std::uint64_t> takenSkipped_{0},noticesSkipped_{0},gyroStatusDue_{0};
    std::atomic<std::uint64_t> deckFrameQuiet_{0};
    std::atomic<std::uint64_t> gyroLastGateOffOrdinal_{0},detailDecision_{0},lastDetailQueued_{0};
    std::atomic<std::uint64_t> active_{0};
    std::array<std::atomic<std::uint64_t>,captureDrainNames.size()> failures_{};
    std::array<std::atomic<std::uint64_t>,static_cast<unsigned>(CaptureAppendResult::NotAttempted)> noticeFailures_{};
};

struct CaptureQueueExportSnapshot {
    std::uint64_t queuedRows=0,capacityRows=0,evictionsSinceLastDrainOrReset=0;
    bool pendingSignal=false;
    CaptureDrainEvidence::Snapshot drains;
    std::uint64_t tick=0;
    bool sensorDetailEnabled=false;
};
inline nlohmann::json describeCaptureQueueExport(const CaptureQueueExportSnapshot& view,unsigned long writerPid,
                                                  const nlohmann::json& birth) {
    const auto& d=view.drains;
    constexpr auto limit=CaptureDrainEvidence::limit;
    auto failures=nlohmann::json::object();
    for(std::size_t i=0;i<captureDrainNames.size();++i)failures[captureDrainNames[i]]=d.failures[i];
    auto noticeFailures=nlohmann::json::object();
    for(std::size_t i=0;i<d.noticeFailures.size();++i)noticeFailures[captureDrainNames[i]]=d.noticeFailures[i];
    nlohmann::json result={{"schema","ymcc.input-capture-queue-export/2"},{"writerPid",writerPid},{"writerLifetimeKnown",birth.is_string()},
        {"drainFailuresV1",std::move(failures)},
        {"evictionNoticeFailuresV1",std::move(noticeFailures)},
        {"queueClearV1",{{"clears",d.clears},{"queuedRowsRemoved",d.queuedRemoved},
            {"queuedEvictionsRemoved",d.evictionsRemoved},{"takenRowsSkipped",d.takenSkipped},
            {"takenDropNoticesSkipped",d.noticesSkipped}}},
        {"writerProcessCreation100ns",birth},{"snapshotTickKnown",true},{"snapshotTickMs",view.tick},
        {"activeDrainBatches",d.active},{"drainBatchesStarted",d.batches},{"rowsTakenByDrains",d.rows},
        {"evictionsTakenByDrains",d.evictions},{"drainCounterLimit",limit},
        {"evictionBatchesV1",{{"affected",d.evictingBatches},{"peakSlots",d.peakEvictedSlots}}},
        {"drainCounterSaturated",d.batches==limit||d.rows==limit||d.evictions==limit},
        {"queuedRows",view.queuedRows},{"capacityRows",view.capacityRows},{"pendingSignal",view.pendingSignal},
        {"sensorDetailEnabledV1",view.sensorDetailEnabled},{"gyroStatusDueV1",d.gyroStatusDue},
        {"gyroLastGateOffOrdinalV1",d.gyroLastGateOffOrdinal},
        {"evictionsSinceLastDrainOrReset",view.evictionsSinceLastDrainOrReset},{"counterSaturationProtected",false},
        {"neptuneExtraCopiesDroppedV1",d.extraCopiesDropped},
        {"neptuneSlotsEvictedV1",d.neptuneSlotsEvicted},
        {"neptuneEvictedFoldsV1",{{"drained",d.extraDrained},{"cleared",d.extraCleared},{"startupReset",d.extraReset}}},
        {"resetDrainV1",{{"resetsWithActive",d.resetsWithActive},{"lastResetActive",d.lastResetActive},
            {"lastResetStarted",d.lastResetStarted}}},
        {"queueStartupResetV1",{{"resets",d.resets},{"queuedRowsRemoved",d.resetRows},
            {"queuedEvictionsRemoved",d.resetEvictions},{"contextSlotsRemoved",d.resetContext}}},
        {"contextEvictionsClearedV1",d.contextCleared},
        {"contextEvictionsV1",{{"pendingSlots",d.contextPending},{"drainedSlots",d.contextDrained}}},
        // Swap and clear leave the cached key stale until the next push.
        {"neptuneTailCopiesV1",view.queuedRows ? d.tailCopies : 0u},
        {"neptunePackingV1",{{"queuedSlots",d.neptuneSlots},{"foldedOffers",d.neptuneFolds}}},
        {"evictionCounterIsLifetimeHistory",false},{"detachedRowsKnown",false},{"detachedRows",nullptr},
        {"queueDrainedByExport",false},{"atomicWithStreamFlushOrFileCopy",false},{"completeDeliveryProven",false},
        {"scope","current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery"}};
    if(d.neptuneSlots)result["neptuneDrainTailsV1"]=d.neptuneDrainTails;
    if(d.detailDecision && d.gyroStatusDue<CaptureDrainEvidence::limit){
        if(d.lastDetailQueued)result["gyroLastDetailQueuedV1"]=d.lastDetailQueued;
        if(d.detailAppend){
            const auto stage=static_cast<unsigned>(d.detailAppend&7ULL);
            result["gyroDetailAppendV1"]=nlohmann::json::array({d.detailAppend>>3,
                stage<captureDrainNames.size()?captureDrainNames[stage]:"accepted"});
        }
        result["gyroDetailDecisionV1"]=nlohmann::json::array({d.detailDecision>>2,
            CaptureDrainEvidence::decisionLabel(d.detailDecision)});
    }
    return result;
}
}
