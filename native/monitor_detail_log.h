#pragma once
// High-frequency monitor snapshot diagnostics only. Existing monitor worker ->
// bounded memory -> existing IPC pool. This is deliberately separate from the
// low-frequency native lifecycle stream: no hardware reads, polling thread,
// UI-thread disk I/O, or low-frequency log mirroring.
#include "../deps/json/json.hpp"
#include <atomic>
#include <array>
#include <windows.h>
#include <bcrypt.h>
#pragma comment(lib,"bcrypt.lib")
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
namespace ymcc::monitordetail {
using json=nlohmann::json;
struct Limits {
    std::size_t recordBytes=32*1024, queueBytes=256*1024, queueRows=16, fileBytes=2*1024*1024;
    std::uint64_t sampleMs=1000, flushMs=5000;
    unsigned flushRows=16;
};
inline json queueLimitEvidence(const Limits& limits) {
    return {{"sampleIntervalMs",limits.sampleMs},{"recordMaxBytes",limits.recordBytes},
        {"queueMaxBytes",limits.queueBytes},{"queueMaxRows",limits.queueRows},{"fileMaxBytes",limits.fileBytes},
        {"retainedFileCount",2}};
}
inline constexpr std::size_t rawSnapshotBytes=12*1024;
// A read-only view used by the native monitor worker. The string fields borrow
// the already published cache while snapshotRecord() materializes exactly one
// diagnostic JSON row. This avoids the intermediate IPC envelope and its extra
// top/fps string copies on the 1 Hz diagnostic lane.
struct SnapshotView {
    bool available=false;
    unsigned long long generation=0,seq=0,session=0,relayEpoch=0;
    long long collectedAt=0,heartbeatAt=0,hwinfoOkAt=0;
    bool topActive=false,fpsActive=false,hwDown=true;
    std::string_view top{},fps{};
};
struct SampleKey {
    std::uint64_t session, generation, relayEpoch, seq;
    std::int64_t collectedAt;
    json evidence() const {
        return {{"session",session},{"generation",generation},{"relayEpoch",relayEpoch},
                {"seq",seq},{"collectedAt",collectedAt}};
    }
};
inline json snapshotRecord(const SnapshotView& cache,long long observedAtMs,unsigned pid,json counters={}) {
    json data={{"schema",1},{"available",cache.available},{"session",cache.session},
        {"generation",cache.generation},{"relayEpoch",cache.relayEpoch},{"seq",cache.seq},
        {"topActive",cache.topActive},{"fpsActive",cache.fpsActive},{"hwDown",cache.available?cache.hwDown:true}};
    if(cache.available){
        data["collectedAt"]=cache.collectedAt;data["heartbeatAt"]=cache.heartbeatAt;
        data["hwinfoOkAt"]=cache.hwinfoOkAt;
    }
    const bool fits=cache.top.size()<=rawSnapshotBytes&&cache.fps.size()<=rawSnapshotBytes-cache.top.size();
    if(fits){
        data["top"]=cache.top.empty()?json(nullptr):json(std::string(cache.top));
        data["fps"]=cache.fps.empty()?json(nullptr):json(std::string(cache.fps));
    }else{
        data["rawPayloadOmitted"]=true;data["omissionReason"]="raw-snapshot-byte-limit";
        data["topBytes"]=cache.top.size();data["fpsBytes"]=cache.fps.size();
    }
    return {{"schemaVersion",1},{"event","monitor-data-snapshot"},{"lane","high-frequency"},
        {"observedAtMs",observedAtMs},{"writerPid",pid},{"snapshot",std::move(data)},
        {"diagnosticCounters",std::move(counters)},{"payloadMaxBytes",rawSnapshotBytes},
        {"evidenceScope","existing-uniform-cache-not-new-measurements"}};
}inline json snapshotRecord(const json& cache,long long observedAtMs,unsigned pid,const json& counters={}) {
    json data=json::object();
    for(const char* key:{"schema","available","session","generation","relayEpoch","seq","collectedAt","heartbeatAt","hwinfoOkAt","topActive","fpsActive","hwDown"}) {
        const auto it=cache.find(key);if(it!=cache.end()&&(it->is_boolean()||it->is_number()))data[key]=*it;
    }
    const auto textSize=[&](const char* key)->std::size_t{const auto it=cache.find(key);return it!=cache.end()&&it->is_string()?it->get_ref<const std::string&>().size():0;};
    const auto top=textSize("top"),fps=textSize("fps");
    const bool fits=top<=rawSnapshotBytes&&fps<=rawSnapshotBytes-top;
    if(fits){for(const char* key:{"top","fps"}){const auto it=cache.find(key);data[key]=it!=cache.end()&&it->is_string()?*it:json(nullptr);}}
    else{data["rawPayloadOmitted"]=true;data["omissionReason"]="raw-snapshot-byte-limit";data["topBytes"]=top;data["fpsBytes"]=fps;}
    return {{"schemaVersion",1},{"event","monitor-data-snapshot"},{"lane","high-frequency"},{"observedAtMs",observedAtMs},
        {"writerPid",pid},{"snapshot",std::move(data)},{"diagnosticCounters",counters},
        {"payloadMaxBytes",rawSnapshotBytes},{"evidenceScope","existing-uniform-cache-not-new-measurements"}};
}
// One writer-owned file pair. Preflight before every write; rotation failure is
// a dropped diagnostic record, never permission to grow past the configured cap.
class StrictFile {
    std::function<std::filesystem::path()> path_;
    Limits limits_;
    std::ofstream stream_;
    std::filesystem::path active_;
    // Leave room for an entire 32 KiB record plus a possible reopen separator.
    static constexpr std::size_t batchBytes_=64*1024;
    std::size_t bytes_=0,bufferedBytes_=0;
    bool bufferReady_=false;
    std::uint64_t lastFlush_=0,retryAt_=0;
    unsigned pending_=0;
    bool tailNeedsNewline_=false;
    std::atomic<std::uint64_t> rotations_{0},failures_{0},flushes_{0};
    void closeImpl(){
        if(stream_.is_open()){
            const bool healthyBefore=stream_.good();stream_.flush();
            const bool healthyAfterFlush=stream_.good();
            if(healthyBefore&&!healthyAfterFlush)rememberFailure(std::nullopt,"stream-close-flush");
            stream_.close();
            if(healthyAfterFlush&&!stream_)rememberFailure(std::nullopt,"stream-close");
        }
        stream_.clear();pending_=0;bufferedBytes_=0;bufferReady_=false;
    }
    struct Failure { std::optional<std::uint64_t> tick; const char* stage="not-observed"; int code=0; };
    mutable std::mutex evidenceMx_;
    Failure firstFailure_, lastFailure_;
    // Process totals only. Never count an accepted buffer hint as a proven capacity.
    static constexpr std::uint64_t evidenceLimit_=9007199254740991ULL;
    std::uint64_t acceptedHints_=0,declinedHints_=0,boundaryFlushOk_=0,boundaryFlushFailed_=0;
    void countEvidence(std::uint64_t& counter) noexcept {
        try {
            std::lock_guard<std::mutex> lock(evidenceMx_);
            if(counter<evidenceLimit_)++counter;
        } catch(...) {}
    }
    bool failureKnown_=false;
    struct TailSeparator {
        std::uint64_t tick;
        std::size_t offset;
        std::array<unsigned char,32> digest{};
        std::size_t length=0;
    };
    // Optional evidence on a non-LF reopen only. Never gate the original
    // separator on a successful reread or hash, or retain the source bytes.
    static void observeSuffix(std::ifstream& in,TailSeparator& observed) noexcept {
        try {
            std::array<unsigned char,256> bytes{};
            const auto n=observed.offset<bytes.size()?observed.offset:bytes.size();
            in.seekg(static_cast<std::streamoff>(observed.offset-n),std::ios::beg);
            if(in.read(reinterpret_cast<char*>(bytes.data()),static_cast<std::streamsize>(n)) &&
               BCryptHash(BCRYPT_SHA256_ALG_HANDLE,nullptr,0,bytes.data(),static_cast<ULONG>(n),
                          observed.digest.data(),static_cast<ULONG>(observed.digest.size()))>=0)
                observed.length=n;
        } catch(...) {}
    }
    std::optional<TailSeparator> lastTailSeparator_;
    std::uint64_t tailSeparators_=0;
    void rememberFailure(std::optional<std::uint64_t> tick,const char* stage,int code=0) noexcept {
        try {std::lock_guard<std::mutex> lock(evidenceMx_);lastFailure_={tick,stage,code};
            if(!failureKnown_){firstFailure_=lastFailure_;failureKnown_=true;}}catch(...){}
        failures_.fetch_add(1);
    }
    void rememberTailSeparator(const TailSeparator& observed) noexcept {
        try {std::lock_guard<std::mutex> lock(evidenceMx_);lastTailSeparator_=observed;
            ++tailSeparators_;}catch(...){}
    }
    bool failed(std::uint64_t now,const char* stage,int code=0){
        rememberFailure(now,stage,code);
        closeImpl();retryAt_=now+1000;return false;
    }
    bool open(std::size_t nextBytes,std::uint64_t now){
        if(now<retryAt_)return false;
        if(active_.empty())active_=path_();
        if(active_.empty())return failed(now,"path-empty");
        std::error_code ec;const bool exists=std::filesystem::exists(active_,ec);
        if(ec)return failed(now,"file-status",ec.value());
        bytes_=0;tailNeedsNewline_=false;
        TailSeparator observed{now,0};
        if(exists){const auto size=std::filesystem::file_size(active_,ec);if(ec||size>limits_.fileBytes)return failed(now,ec?"file-size":"existing-file-over-budget",ec.value());bytes_=static_cast<std::size_t>(size);
            if(bytes_){std::ifstream in(active_,std::ios::binary);in.seekg(-1,std::ios::end);char last=0;if(!in.get(last))return failed(now,"tail-read");tailNeedsNewline_=last!='\n';
                if(tailNeedsNewline_ && nextBytes<limits_.fileBytes-bytes_){
                    observed.offset=bytes_;
                    observeSuffix(in,observed);
                }
            }
        }
        if(nextBytes>limits_.fileBytes-bytes_||(tailNeedsNewline_&&nextBytes==limits_.fileBytes-bytes_)){
            closeImpl();auto backup=active_;backup+=L".1";
            // Replace only when the active rename succeeds. A sharing refusal
            // must retain both the previous backup and the active evidence.
            if(exists){std::filesystem::rename(active_,backup,ec);if(ec)return failed(now,"active-rename",ec.value());rotations_.fetch_add(1);}
            bytes_=0;tailNeedsNewline_=false;
        }
        stream_.open(active_,std::ios::binary|std::ios::app);if(!stream_)return failed(now,"stream-write-or-open");
        // MSVC filebuf accepts a CRT-owned buffer after open, before any writes.
        // If unavailable, flush at the end of each row rather than losing it.
        bufferReady_=stream_.rdbuf()->pubsetbuf(nullptr,static_cast<std::streamsize>(batchBytes_))!=nullptr;
        countEvidence(bufferReady_?acceptedHints_:declinedHints_);
        if(tailNeedsNewline_){
            stream_.put('\n');
            if(!stream_)return failed(now,"tail-separator-write");
            rememberTailSeparator(observed);
            ++bytes_;++bufferedBytes_;tailNeedsNewline_=false;
        }
        return stream_.good();
    }
public:
    explicit StrictFile(std::function<std::filesystem::path()> path,Limits limits={}):path_(std::move(path)),limits_(limits){}
    bool append(std::string_view line,std::uint64_t now){
        if(line.empty()||line.size()+1>limits_.recordBytes||line.size()+1>limits_.fileBytes)return false;
        if(!stream_.is_open()){if(!open(line.size()+1,now))return false;}
        else if(line.size()+1>limits_.fileBytes-bytes_){closeImpl();if(!open(line.size()+1,now))return false;}
        // A CRT spill can expose half of the next JSON row until the next
        // explicit flush. Finish the previous batch before crossing its limit.
        if(pending_ && line.size()+1>=batchBytes_-bufferedBytes_){
            const bool ok=flush(false);
            countEvidence(ok?boundaryFlushOk_:boundaryFlushFailed_);
            if(!ok)return failed(now,"stream-flush");
        }
        stream_.write(line.data(),static_cast<std::streamsize>(line.size()));stream_.put('\n');
        if(!stream_)return failed(now,"stream-write-or-open");
        bytes_+=line.size()+1;bufferedBytes_+=line.size()+1;++pending_;
        if(!bufferReady_||bufferedBytes_>=batchBytes_||pending_>=limits_.flushRows||(now>=lastFlush_&&now-lastFlush_>=limits_.flushMs)){if(!flush(false))return failed(now,"stream-flush");lastFlush_=now;}
        return true;
    }
    bool flush(bool recordFailure=true){
        if(stream_.is_open()&&pending_){
            stream_.flush();flushes_.fetch_add(1);pending_=0;bufferedBytes_=0;
            if(!stream_&&recordFailure)rememberFailure(std::nullopt,"stream-flush");
        }
        return !stream_.is_open()||stream_.good();
    }
    void close(){closeImpl();}
    json bufferEvidence()const{
        std::uint64_t accepted,declined,ok,failed;
        {
            std::lock_guard<std::mutex> lock(evidenceMx_);
            accepted=acceptedHints_;declined=declinedHints_;
            ok=boundaryFlushOk_;failed=boundaryFlushFailed_;
        }
        return {{"requestedBytes",batchBytes_},{"hintAccepted",accepted},{"hintDeclined",declined},
            {"boundaryFlushOk",ok},{"boundaryFlushFailed",failed},{"counterLimit",evidenceLimit_}};
    }
    json tailSeparatorEvidence()const{
        std::lock_guard<std::mutex> lock(evidenceMx_);
        json last=nullptr;
        if(lastTailSeparator_){
            const auto& observed=*lastTailSeparator_;
            last={{"tick",observed.tick},{"offsetBytes",observed.offset}};
            if(observed.length){
                constexpr char hex[]="0123456789abcdef";
                std::string digest;
                digest.reserve(64);
                for(auto byte:observed.digest){digest.push_back(hex[byte>>4]);digest.push_back(hex[byte&15]);}
                last["precedingBytes"]={{"length",observed.length},{"sha256",std::move(digest)}};
            }
        }
        return {{"schemaVersion",1},{"accepted",tailSeparators_},{"last",std::move(last)}};
    }
    json failureEvidence()const{
        std::lock_guard<std::mutex> lock(evidenceMx_);
        const auto row=[](const Failure& f){return json{{"tick",f.tick?json(*f.tick):json(nullptr)},{"tickKnown",f.tick.has_value()},{"stage",f.stage},
            {"errorCodeObserved",f.code!=0},{"errorCode",f.code?json(f.code):json(nullptr)}};};
        return {{"schemaVersion",1},{"observed",failureKnown_},{"clock","native-monotonic-ms"},
            {"sourcePathsIncluded",false},{"first",failureKnown_?row(firstFailure_):json(nullptr)},
            {"last",failureKnown_?row(lastFailure_):json(nullptr)}};
    }
    std::uint64_t failures()const{return failures_.load();}
    std::uint64_t rotations()const{return rotations_.load();}
    std::uint64_t flushes()const{return flushes_.load();}
};
struct QueueDeps {
    std::function<bool()> enabled;
    std::function<bool(std::function<void()>)> submit;
    std::function<bool(std::string_view)> write;
    std::function<bool()> flush;
    std::function<void()> close;
};
class Queue {
    struct Row {std::string line;std::uint64_t epoch;std::size_t charge;std::optional<SampleKey> sample;};
    QueueDeps deps_;Limits limits_;
    std::mutex queueMx_,writerMx_;
    std::deque<Row> rows_;
    std::optional<SampleKey> lastWrittenSample_; // writerMx_
    bool scheduled_=false;
    std::atomic<bool> enabled_,closeWanted_{false};
    std::atomic<std::uint64_t> epoch_{1},nextSample_{0};
    std::atomic<std::size_t> pendingBytes_{0},pendingRows_{0};
    std::atomic<std::uint64_t> accepted_{0},written_{0},busyDrops_{0},fullDrops_{0},oversizeDrops_{0},gateDrops_{0},ioDrops_{0},submitFailures_{0};
    bool enabled()const{return enabled_.load(std::memory_order_acquire)&&deps_.enabled();}
    bool startJob(){
        bool ok=false;try{ok=deps_.submit([this]{drain();});}catch(...){}
        if(!ok){std::lock_guard<std::mutex> lock(queueMx_);scheduled_=false;submitFailures_.fetch_add(1);}
        return ok;
    }
    void kick(){bool submit=false;{std::unique_lock<std::mutex> lock(queueMx_,std::try_to_lock);if(!lock)return;
        if(!scheduled_&&(!rows_.empty()||closeWanted_.load())){scheduled_=true;submit=true;}}
        if(submit)startJob();
    }
    void release(std::size_t charge){pendingBytes_.fetch_sub(charge);pendingRows_.fetch_sub(1);}
public:
    explicit Queue(QueueDeps deps,Limits limits={}):deps_(std::move(deps)),limits_(limits),enabled_(deps_.enabled()){}
    // Called at the existing detailed-log gate edge; no queue wait or file I/O.
    void gateChanged(bool value){if(enabled_.exchange(value)!=value){epoch_.fetch_add(1);if(!value){closeWanted_.store(true);kick();}}}
    // Flush/close a partial batch on the existing idle/stop edge, without disabling the gate.
    void requestClose(){closeWanted_.store(true);kick();}
    std::optional<std::uint64_t> permit(std::uint64_t now){
        if(!enabled())return std::nullopt;
        auto next=nextSample_.load();if(now<next)return std::nullopt;
        if(!nextSample_.compare_exchange_strong(next,now+limits_.sampleMs))return std::nullopt;
        // Reject known-full pressure before the producer copies/encodes its
        // cache. Keep the 1Hz budget consumed: retries must not become a loop.
        // If submit previously failed until the queue filled, offer() cannot
        // schedule a drain any more. This existing sample tick can recover it.
        if(pendingRows_.load()>=limits_.queueRows || pendingBytes_.load()>=limits_.queueBytes){
            fullDrops_.fetch_add(1);kick();return std::nullopt;
        }
        return epoch_.load();
    }
    bool offer(std::string line,std::uint64_t permitEpoch,std::optional<SampleKey> sample={}){
        if(line.empty()||line.size()+1>limits_.recordBytes){oversizeDrops_.fetch_add(1);return false;}
        const auto charge=line.capacity()+1;
        bool submit=false;
        {std::unique_lock<std::mutex> lock(queueMx_,std::try_to_lock);if(!lock){busyDrops_.fetch_add(1);return false;}
            if(!enabled()||permitEpoch!=epoch_.load()){gateDrops_.fetch_add(1);return false;}
            // Includes the currently writing row: moving a row out of the deque
            // never releases its memory budget before the sink finishes with it.
            if(pendingRows_.load()>=limits_.queueRows||charge>limits_.queueBytes-pendingBytes_.load()){fullDrops_.fetch_add(1);return false;}
            rows_.push_back({std::move(line),permitEpoch,charge,sample});
            pendingBytes_.fetch_add(charge);pendingRows_.fetch_add(1);accepted_.fetch_add(1);
            if(!scheduled_){scheduled_=true;submit=true;}}
        if(submit)startJob();return true;
    }
    // Only the existing background pool / export worker may call this method.
    void drain(bool ownsScheduledJob=true){
        std::lock_guard<std::mutex> writer(writerMx_);
        for(std::size_t n=0;n<limits_.queueRows;++n){std::optional<Row> row;
            {std::lock_guard<std::mutex> lock(queueMx_);if(rows_.empty())break;row=std::move(rows_.front());rows_.pop_front();}
            if(!enabled()||row->epoch!=epoch_.load())gateDrops_.fetch_add(1);
            else {bool ok=false;try{ok=deps_.write(row->line);}catch(...){}
                if(ok){lastWrittenSample_=row->sample;written_.fetch_add(1);}else ioDrops_.fetch_add(1);}
            const auto charge=row->charge;row.reset();release(charge);
        }
        if(closeWanted_.exchange(false)){try{deps_.close();}catch(...){}}
        if(ownsScheduledJob){{std::lock_guard<std::mutex> lock(queueMx_);scheduled_=false;}kick();}
    }
    bool flushForExport(std::optional<SampleKey>* lastWritten=nullptr){
        drain(false);
        return withExportSourceBoundary([&]{if(lastWritten)*lastWritten=lastWrittenSample_;});
    }
    // Capture only opens the source and records its size under the writer lock.
    template<class Capture>
    bool withExportSourceBoundary(const Capture& capture){
        std::lock_guard<std::mutex> writer(writerMx_);
        const bool flushed=deps_.flush();
        capture();
        return flushed;
    }
    json stats(bool includeLimits=true)const{
        json result={{"enabled",enabled()},{"pendingBytes",pendingBytes_.load()},{"pendingRows",pendingRows_.load()},
        {"accepted",accepted_.load()},{"written",written_.load()},{"droppedBusy",busyDrops_.load()},
        {"droppedQueueFull",fullDrops_.load()},{"droppedOversize",oversizeDrops_.load()},{"droppedGate",gateDrops_.load()},
        {"droppedIo",ioDrops_.load()},{"submitFailures",submitFailures_.load()}};
        if(includeLimits)result.update(queueLimitEvidence(limits_));
        return result;
    }
};
}

