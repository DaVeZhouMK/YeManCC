#pragma once
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <type_traits>
#include "log_jsonl_boundary.h"

namespace ymcc::logging {
// Caller serializes access. One bounded CRT stream buffer per domain, no new
// thread/timer or growing queue, and no row downsampling.
class BufferedDomainLog {
public:
    static constexpr std::uint64_t CounterLimit=9007199254740991ULL;
    struct FailureRecord {
        const char* stage=nullptr;
        std::uint64_t tick=0;
        bool tickKnown=false;
        unsigned bufferedRows=0;
        int errorCode=0;
    };
    struct RotationObservations {
        std::uint64_t attempts=0,reopenedBelowLimit=0,reopenedAtOrAboveLimit=0;
        std::uint64_t replaced=0,belowLimit=0,sizeErrors=0,replaceErrors=0;
        std::uint64_t lastErrorTick=0;
        DWORD lastErrorCode=0;
        const char* lastErrorStage=nullptr;
        template<class Json>
        void addCalls(Json& result,const char* key) const {
            if(!replaced&&!belowLimit&&!sizeErrors&&!replaceErrors)return;
            Json error=nullptr;
            if(lastErrorStage)error={{"stage",lastErrorStage},{"attemptTickMs",lastErrorTick},
                {"code",lastErrorCode?Json(lastErrorCode):Json(nullptr)}};
            result[key]={{"replaced",replaced},{"belowLimit",belowLimit},
                {"sizeErrors",sizeErrors},{"replaceErrors",replaceErrors},{"lastError",error}};
        }
        void observe(LogRotationResult value,std::uint64_t tick) noexcept {
            using State=LogRotationResult::State;
            auto increment=[](auto& n){if(n<CounterLimit)++n;};
            if(value.state==State::Replaced){increment(replaced);return;}
            if(value.state==State::BelowLimit){increment(belowLimit);return;}
            const bool query=value.state==State::SizeError;
            increment(query?sizeErrors:replaceErrors);
            lastErrorStage=query?"file-size":"replace";
            lastErrorCode=value.code;
            lastErrorTick=tick;
        }
    };
    struct Evidence {
        std::uint64_t failureObservations=0;
        FailureRecord first,last;
        unsigned pendingRows=0;
        bool streamOpen=false,streamGood=false;
        std::uint64_t tailSeparators=0,lastTailSeparatorTick=0,lastTailSeparatorOffset=0;
        JsonLineTailWitness lastTailWitness;
        RotationObservations rotation;
        std::uint64_t appendCalls=0,acceptedLines=0,batch4096Calls=0;
        std::uint64_t activeDeletes=0,acceptedAtDelete=0;
    };
    Evidence evidenceSnapshot() const noexcept {
        return {failureObservations_,firstFailure_,lastFailure_,pending_,stream_.is_open(),stream_.good(),
            tailSeparators_,lastTailSeparatorTick_,lastTailSeparatorOffset_,lastTailWitness_,rotation_,
            appendCalls_,acceptedLines_,batch4096Calls_,activeDeletes_,acceptedAtDelete_};
    }
    // Caller owns the writer lock and has confirmed deletion of the active file.
    void activeFileDeleted() noexcept {
        if(activeDeletes_<CounterLimit) ++activeDeletes_;
        acceptedAtDelete_=acceptedLines_;
    }
    template<class Rotate>
    bool append(const std::wstring& path, std::string_view line, std::uint64_t now,
                bool urgent, std::uint64_t maxBytes, Rotate rotate, std::size_t batchByteLimit=0) {
        if (appendCalls_ < CounterLimit) ++appendCalls_;
        if (batchByteLimit==4096 && batch4096Calls_ < CounterLimit) ++batch4096Calls_;
        try { return appendImpl(path,line,now,urgent,maxBytes,rotate,batchByteLimit); }
        catch (...) { rememberFailure("append-exception",now,true);throw; }
    }

    bool flush(std::uint64_t tick=0,bool tickKnown=false) noexcept {
        pendingBytes_ = 0;
        try {
            if (stream_.is_open() && pending_) {
                stream_.flush();
                if(!stream_)rememberFailure("stream-flush",tick,tickKnown);
            }
            pending_ = 0;
            return !stream_.is_open() || stream_.good();
        } catch (...) {
            rememberFailure("stream-flush-exception",tick,tickKnown);
            pending_ = 0;
            return false;
        }
    }
    void close() noexcept {
        flush();
        const bool wasOpen=stream_.is_open(),wasGood=stream_.good();
        try {
            stream_.close();
            if(wasOpen&&wasGood&&!stream_)rememberFailure("stream-close",0,false);
            stream_.clear();
        } catch (...) {if(wasOpen)rememberFailure("stream-close-exception",0,false);}
        bytes_ = 0;
    }
    bool isOpen() const noexcept { return stream_.is_open(); }
    unsigned pendingRows() const noexcept { return pending_; }
    std::uint64_t failureObservations() const noexcept { return failureObservations_; }

private:
    void rememberFailure(const char* stage,std::uint64_t tick,bool tickKnown,int errorCode=0) noexcept {
        const FailureRecord current{stage,tick,tickKnown,pending_,errorCode};
        if(!firstFailure_.stage)firstFailure_=current;
        lastFailure_=current;
        if(failureObservations_<CounterLimit)++failureObservations_;
    }
    template<class Rotate>
    bool appendImpl(const std::wstring& path,std::string_view line,std::uint64_t now,
                    bool urgent,std::uint64_t maxBytes,Rotate& rotate,std::size_t batchByteLimit) {
        if (path_ != path) {
            close();
            path_ = path;
            rotationAttempted_ = false;
        }
        if (!open(now)) return false;
        // Track bytes in memory; only open/rotation boundaries query file size.
        // Failed rotations retain evidence and retry at most once per second.
        if (bytes_ >= maxBytes && (!rotationAttempted_ || now - lastRotationTick_ >= 1000)) {
            close();
            lastRotationTick_ = now;
            rotationAttempted_ = true;
            if(rotation_.attempts < CounterLimit) ++rotation_.attempts;
            if constexpr(std::is_same_v<decltype(rotate(path_,maxBytes)),LogRotationResult>)
                rotation_.observe(rotate(path_,maxBytes),now);
            else
                rotate(path_,maxBytes);
            bool reopenedSizeKnown=false;
            if (!open(now,&reopenedSizeKnown)) return false;
            if(reopenedSizeKnown){
                auto& count=bytes_ < maxBytes ? rotation_.reopenedBelowLimit : rotation_.reopenedAtOrAboveLimit;
                if(count < CounterLimit) ++count;
            }
            if (bytes_ < maxBytes) rotationAttempted_ = false; // success has no retry delay
            else rememberFailure("rotation-size-still-at-limit",now,true);
        }
        // Opt-in: keep a CRT buffer spill from exposing part of the next JSON row
        // until the next batch flush. This is not an atomic or durable write.
        if (batchByteLimit && pending_ && (!pendingBytes_ || pendingBytes_ >= batchByteLimit ||
                line.size() >= batchByteLimit - pendingBytes_)) {
            if (!flush(now,true)) { close(); return false; }
        }
        stream_.write(line.data(), static_cast<std::streamsize>(line.size()));
        if (!stream_) { rememberFailure("stream-write",now,true);close(); return false; }
        stream_.put('\n');
        if (!stream_) { rememberFailure("stream-line-delimiter",now,true);close(); return false; }
        // Stream acceptance precedes any batch flush, which can still fail.
        if (acceptedLines_ < CounterLimit) ++acceptedLines_;
        bytes_ += line.size() + 1;
        ++pending_;
        if (batchByteLimit || pendingBytes_) pendingBytes_ += line.size() + 1;
        // Flush at the next write after 1s (not a periodic wakeup), on a full
        // 16-row batch, or immediately for an explicit failure/error event.
        if (urgent || pending_ >= 16 || now - lastFlushTick_ >= 1000 ||
                (batchByteLimit && pendingBytes_ >= batchByteLimit)) {
            const bool flushed = flush(now,true);
            lastFlushTick_ = now;
            if (!flushed) { close(); return false; }
        }
        if (!stream_.good()) { close(); return false; }
        return true;
    }
    bool open(std::uint64_t tick,bool* sizeKnown=nullptr) {
        if (stream_.is_open()) {
            if (stream_.good()) return true;
            // An explicit flush can leave the file open with its error bits set.
            rememberFailure("stream-not-ready",tick,true);
            close();
        }
        stream_.clear();
        std::uint64_t separatorOffset=0;
        const char* failureStage=nullptr;
        JsonLineTailWitness witness;
        if (!openJsonLineAppend(stream_, std::filesystem::path(path_), &separatorOffset, &failureStage, &witness)) {
            rememberFailure(failureStage,tick,true);close();return false;
        }
        if(separatorOffset){
            if(tailSeparators_<CounterLimit)++tailSeparators_;
            lastTailSeparatorTick_=tick;
            lastTailSeparatorOffset_=separatorOffset;
            lastTailWitness_=witness;
        }
        std::error_code ec;
        const auto size = std::filesystem::file_size(std::filesystem::path(path_), ec);
        if(sizeKnown) *sizeKnown=!ec;
        if(ec)rememberFailure("file-size",tick,true,ec.value());
        bytes_ = ec ? 0 : size;
        return true;
    }
    std::uint64_t failureObservations_=0;
    std::uint64_t appendCalls_=0,acceptedLines_=0,batch4096Calls_=0;
    std::uint64_t activeDeletes_=0,acceptedAtDelete_=0;
    std::uint64_t tailSeparators_=0,lastTailSeparatorTick_=0,lastTailSeparatorOffset_=0;
    JsonLineTailWitness lastTailWitness_;
    FailureRecord firstFailure_,lastFailure_;
    RotationObservations rotation_;
    std::ofstream stream_;
    std::wstring path_;
    std::uint64_t bytes_ = 0;
    std::size_t pendingBytes_ = 0;
    std::uint64_t lastFlushTick_ = 0;
    std::uint64_t lastRotationTick_ = 0;
    unsigned pending_ = 0;
    bool rotationAttempted_ = false;
};

struct SampleOpenActivity {
    bool observed = false, flushed = false;
    std::uint64_t calls = 0, accepted = 0, tick = 0;
    std::uint64_t activeDeletes = 0, acceptedAtDelete = 0;
    BufferedDomainLog::RotationObservations rotation;
    template<class Sync, class Capture>
    bool observe(const Sync& sync, const Capture& capture, const BufferedDomainLog& stream) {
        observed = false;
        flushed = sync([&] {
            capture();
            const auto snapshot = stream.evidenceSnapshot();
            calls = snapshot.appendCalls;
            accepted = snapshot.acceptedLines;
            activeDeletes = snapshot.activeDeletes;
            acceptedAtDelete = snapshot.acceptedAtDelete;
            rotation = snapshot.rotation;
            tick = GetTickCount64();
            observed = true;
        });
        return flushed;
    }
    enum class Lane { Virtual, Gyro, Frames, Events, Focus };
    template<class Json>
    Json asJson(std::size_t index, Lane lane=Lane::Virtual) const {
        Json result={{"schema",1},{"listIndex",index},{"tickMs",std::to_string(tick)},
                {"calls",calls},{"streamAcceptedLines",accepted},{"flushReturned",flushed},
                {"rotationAtOpenV1",{{"attempts",rotation.attempts},{"reopenedBelowLimit",rotation.reopenedBelowLimit},
                    {"reopenedAtOrAboveLimit",rotation.reopenedAtOrAboveLimit}}},
                {"activeFileDeletesV1",{{"count",activeDeletes},{"acceptedAtLast",acceptedAtDelete},
                    {"scope","local-deleteCurrent-or-domainClear;active-file-only"}}},
                {"scope",lane==Lane::Gyro ? "gyro-motion-samples.log;writer-cumulative-after-source-open;not-durability"
                              : lane==Lane::Focus ? "focus-trace.log;writer-cumulative-after-source-open;not-durability"
                              : lane==Lane::Events ? "virtual-gamepad.log;writer-cumulative-after-source-open;not-durability"
                              : lane==Lane::Frames ? "virtual-gamepad-frames.log;writer-cumulative-after-source-open;not-durability"
                              : "virtual-gamepad-samples.log;writer-cumulative-after-source-open;not-durability"}};
        rotation.addCalls(result,"rotationCallsAtOpenV1");
        return result;
    }
};
}
