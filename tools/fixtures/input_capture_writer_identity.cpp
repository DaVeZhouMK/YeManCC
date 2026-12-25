#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <vector>
#include <deque>
#include <thread>
#include <optional>
#include "diagnostic_log_maintenance.h"
#include "sleep_fact_log_record.h"
#include "input_capture_log_evidence.h"
#include "input_capture_restart.h"
#include "log_frequency_policy.h"
#include "log_jsonl_boundary.h"

namespace fspath = std::filesystem;
using json = nlohmann::json;
static std::mutex g_inputCaptureMx;
static std::atomic<bool> g_sensorDetailLogging{false};
static std::wstring g_inputCapturePath;
static std::ofstream g_inputCaptureLog;
static unsigned long long g_inputCaptureBytes=0, g_inputCaptureSampleWrites=0;
static constexpr auto kLogMaxBytes = 5*1024*1024ull;
static ymcc::logging::BasicCaptureLogFailureEvidence<> g_inputCaptureLogFailureEvidence;
static std::wstring maintenanceRoot;
static std::wstring app_data_dir(){return maintenanceRoot;}
static std::function<void()> onPermitCheck;
static bool revokeWhenActiveMissing=false;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json& args) {
        if(args.at("powerScope")!=json::array({7,2,11}) || args.at("powerPublicationRevision")!=13)
            throw PowerWriteAdmissionRejected{};
    }
    bool publicationCurrent() const {
        if(onPermitCheck)std::exchange(onPermitCheck,{})();
        return !revokeWhenActiveMissing || fspath::exists(g_inputCapturePath);
    }
};
#include "input-capture-writer-extracted.h"

// Exercise the actual writer (owned and borrowed), including reuse after a
// rejected UTF-8 key or value. Check bytes, including escaped control characters.
static bool checkCaptureEncoding(const std::wstring& target, DWORD pid, const std::string& birth) {
    g_inputCaptureLog.close();
    g_inputCaptureLog.clear();
    g_inputCapturePath=target;
    g_inputCaptureBytes=g_inputCaptureSampleWrites=0;
    std::string expected;
    for (unsigned i=0;i<256;++i) {
        const std::string varied=std::string("a")+static_cast<char>(i)+"z";
        json payload={{"text","中文😀\n\"\\"},{"empty",json::object()},
                      {"array",json::array({-0.0,nullptr,UINT64_MAX})}};
        for(unsigned j=0;j<i%9;++j)payload=json{{"inner",std::move(payload)}};
        for (bool owned : {true,false}) {
            json row={{"kind","sample"},{"writerPid",pid},{"writerProcessCreation100ns",birth},
                      {"payload",payload},{"counter",i}};
            if(owned)row["value"]=varied;
            else row[varied]="key";
            std::string line;
            bool invalid=false;
            try { line=row.dump(); }
            catch(const json::type_error&) { invalid=true; }
            try {
                if(owned)inputCaptureAppendOwned(std::move(row));
                else inputCaptureAppend(row);
                if(invalid)return false;
                expected+=line+'\n';
            } catch(const json::type_error&) {
                if(!invalid)return false;
            }
        }
    }
    for(bool owned : {true,false}){
        json row={{"kind","sample"},{"writerPid",pid},{"writerProcessCreation100ns",birth},
                  {"afterInvalid",true},{"传感器","正常"}};
        expected+=row.dump()+'\n';
        if(owned)inputCaptureAppendOwned(std::move(row));
        else inputCaptureAppend(row);
    }
    g_inputCaptureLog.close();
    std::ifstream file(target,std::ios::binary);
    const std::string actual(std::istreambuf_iterator<char>(file),{});
    return file.is_open()&&actual==expected&&g_inputCaptureBytes==expected.size();
}

// LF-inclusive lengths from two retained Win5 tails. The missing final
// record is synthetic; never infer its payload or original size.
static bool checkVisibleRows(const std::wstring& target, const std::vector<unsigned>& sizes,
                             DWORD pid, const std::string& birth) {
    g_inputCaptureLog.close();
    g_inputCaptureLog.clear();
    g_inputCapturePath=target;
    g_inputCaptureBytes=0;
    g_inputCaptureSampleWrites=0;
    std::string expected;
    json steps=json::array();
    bool ok=true;
    for(unsigned bytes:sizes) {
        json row={{"kind","sample"},{"pad",""},{"writerPid",pid},{"writerProcessCreation100ns",birth}};
        const auto fixed=row.dump().size()+1;
        if(bytes<fixed)return false;
        row["pad"]=std::string(bytes-fixed,'x');
        expected+=row.dump()+'\n';
        IO_COUNTERS a{},b{};
        if(!GetProcessIoCounters(GetCurrentProcess(),&a))return false;
        if(steps.size()%2)inputCaptureAppend(row);
        else inputCaptureAppendOwned(std::move(row));
        if(!GetProcessIoCounters(GetCurrentProcess(),&b))return false;
        std::ifstream file(target,std::ios::binary);
        const std::string visible(std::istreambuf_iterator<char>(file),{});
        const bool aligned=visible.empty()||visible.back()=='\n';
        ok=ok&&file.is_open()&&expected.starts_with(visible)&&aligned&&expected.size()-visible.size()<4096;
        steps.push_back({{"rowBytes",bytes},{"visible",visible.size()},{"expected",expected.size()},
                         {"aligned",aligned},{"writes",b.WriteOperationCount-a.WriteOperationCount}});
    }
    g_inputCaptureLog.close();
    std::ifstream file(target,std::ios::binary);
    const std::string complete(std::istreambuf_iterator<char>(file),{});
    const bool same=file.is_open()&&complete==expected&&g_inputCaptureSampleWrites==sizes.size();
    std::cerr<<json{{"steps",steps},{"closeExact",same},{"passed",same&&ok}}.dump()<<'\n';
    return same&&ok;
}

class FailingCaptureStream final : public std::streambuf {
    bool failWrite_;
public:
    explicit FailingCaptureStream(bool failWrite):failWrite_(failWrite){}
    std::streamsize xsputn(const char*,std::streamsize count) override {return failWrite_?0:count;}
    int_type overflow(int_type ch) override {return traits_type::not_eof(ch);}
    int sync() override {return -1;}
};

static bool checkQueue(const std::wstring& root,const json& sample,const std::string& birth) {
    g_inputCapturePath=root+L".queue";
    g_inputCaptureBytes=0;
    g_inputCaptureSampleWrites=0;
    for(unsigned i=0;i<257;++i)inputCaptureQueueSample(sample);
    const auto queued=inputCaptureQueueEvidenceForExport();
    std::unique_lock<std::mutex> hold(g_inputCaptureMx);
    std::thread worker([]{inputCaptureDrainQueuedSamples();});
    const auto started=GetTickCount64();
    while(g_inputCaptureSampleQueuePending.load() && GetTickCount64()-started<3000)std::this_thread::yield();
    const auto detached=inputCaptureQueueEvidenceForExport();
    inputCaptureQueueSample(sample);
    const auto both=inputCaptureQueueEvidenceForExport();
    hold.unlock();
    worker.join();
    const auto retired=inputCaptureQueueEvidenceForExport();
    inputCaptureDrainQueuedSamples();
    inputCaptureQueueSample(json::array());
    inputCaptureQueueSample(sample);
    inputCaptureQueueSample(sample);
    bool threw=false;
    try{inputCaptureDrainQueuedSamples();}catch(const json::type_error&){threw=true;}
    const auto unwound=inputCaptureQueueEvidenceForExport();
    g_inputCaptureLog.close();
    const auto priorSamples=g_inputCaptureSampleWrites;
    const json marker={{"kind","controller-motion-owner"}};
    const auto attempt=[&]{inputCaptureQueueSample(marker);inputCaptureDrainQueuedSamples();};
    g_inputCapturePath.clear();
    attempt();
    g_inputCapturePath=root+L".queue\\unopenable.jsonl"; // parent is the fixture's regular file
    attempt();
    g_inputCapturePath=root+L".recovery";
    inputCaptureAppend(marker); // direct callers must not inflate the queue counts
    g_inputCaptureLog.setstate(std::ios::badbit);
    attempt();
    for(bool failWrite:{true,false}){
        inputCaptureAppend(marker);
        FailingCaptureStream fault(failWrite);
        auto& stream=static_cast<std::ostream&>(g_inputCaptureLog);
        auto* original=stream.rdbuf(&fault);
        attempt();
        stream.rdbuf(original);
    }
    const auto failures=inputCaptureQueueEvidenceForExport();
    inputCaptureQueueSample({{"kind","controller-motion-owner"},{"afterFaults",true}});
    inputCaptureDrainQueuedSamples();
    const auto recovered=inputCaptureQueueEvidenceForExport();
    g_inputCaptureLog.close();
    std::ifstream saved(g_inputCapturePath,std::ios::binary);
    unsigned lines=0,markers=0,lastMarker=0;
    for(std::string line;std::getline(saved,line);){
        ++lines;
        if(json::parse(line).value("afterFaults",false)){++markers;lastMarker=lines;}
    }
    const auto expected=json{{"no-path",1},{"stream-open-or-tail",1},{"stream-not-ready",1},
        {"stream-write",1},{"stream-flush",1},{"append-threw",1},{"not-attempted",2}};
    std::ofstream output(root+L".queue-evidence.json");
    output<<json{{"queued",queued},{"detached",detached},{"both",both},{"retired",retired},{"unwound",unwound},
        {"failures",failures},{"recovered",recovered}};
    output.close();
    ymcc::logging::CaptureDrainEvidence probe;
    for(unsigned n:{3u,0u,9u,1u}){
        ymcc::logging::CaptureDrainEvidence::Batch b;
        b.start(probe,1,n);
    }
    probe.clearQueued(1,99);
    const auto peaks=probe.snapshot();
    // Three simulated affected drains above unwound before notice completion.
    if(peaks.noticeFailures[static_cast<unsigned>(ymcc::logging::CaptureAppendResult::Threw)]!=3)return false;
    if(peaks.evictingBatches!=3 || peaks.peakEvictedSlots!=9 || peaks.evictions!=13)return false;
    {ymcc::logging::CaptureDrainEvidence::Batch b;b.start(probe,0,probe.limit+1);}
    if(probe.snapshot().peakEvictedSlots!=probe.limit)return false;
    probe.observeEvictedSlot(json{{"neptuneRevSeqV1",{1,1}},{"neptuneCopiesV1",4u}});
    probe.clearQueued(1,1);
    if(probe.takeNeptuneSlotsDropped()!=0)return false;
    probe.observeEvictedSlot(json{{"neptuneRevSeqV1",{1,2}},{"neptuneCopiesV1",6u}});
    probe.resetQueued(1,1);
    if(probe.takeNeptuneSlotsDropped()!=0)return false;
    probe.observeEvictedSlot(json{{"neptuneRevSeqV1",{1,3}}});
    if(probe.takeNeptuneSlotsDropped()!=1 || probe.takeNeptuneSlotsDropped()!=0)return false;
    probe.observeEvictedSlot(json{{"neptuneCopiesV1",16u}});
    if(probe.takeExtraCopiesDropped(true)!=15 || probe.takeExtraCopiesDropped(true)!=0)return false;
    const auto folds=probe.snapshot();
    if(folds.extraCleared!=3 || folds.extraReset!=5 || folds.extraDrained!=15 || folds.extraCopiesDropped)return false;
    if(queued["evictionBatchesV1"]!=json{{"affected",0},{"peakSlots",0}} ||
       detached["evictionBatchesV1"]!=json{{"affected",1},{"peakSlots",1}} ||
       recovered["evictionBatchesV1"]!=detached["evictionBatchesV1"])return false;
    return output.good() && queued["queuedRows"]==256 && queued["evictionsSinceLastDrainOrReset"]==1 &&
        queued["drainBatchesStarted"]==0 && detached["queuedRows"]==0 && detached["pendingSignal"]==false &&
        detached["evictionsSinceLastDrainOrReset"]==0 && detached["evictionsTakenByDrains"]==1 &&
        detached["activeDrainBatches"]==1 && detached["rowsTakenByDrains"]==256 &&
        detached["writerProcessCreation100ns"]==birth && detached["snapshotTickKnown"]==true &&
        both["queuedRows"]==1 && both["activeDrainBatches"]==1 && retired["queuedRows"]==1 &&
        retired["activeDrainBatches"]==0 && threw && unwound["activeDrainBatches"]==0 &&
        unwound["drainBatchesStarted"]==3 && unwound["rowsTakenByDrains"]==260 &&
        unwound["completeDeliveryProven"]==false && priorSamples==257 &&
        unwound["drainFailuresV1"]["append-threw"]==1 && unwound["drainFailuresV1"]["not-attempted"]==2 &&
        failures["drainFailuresV1"]==expected && failures["rowsTakenByDrains"]==265 &&
        recovered["drainFailuresV1"]==expected && recovered["rowsTakenByDrains"]==266 &&
        lines==4 && markers==1 && lastMarker==lines;
}

static bool checkRotation(const std::wstring& root) {
    const auto active=root+L".rotate", previous=active+L".prev";
    const std::string seed=std::string(kLogMaxBytes,'x')+"\n", old="old-history\n";
    {std::ofstream f(active,std::ios::binary);f<<seed;}
    {std::ofstream f(previous,std::ios::binary);f<<old;}
    auto read=[](const std::wstring& path){
        std::ifstream f(path,std::ios::binary);
        return std::string(std::istreambuf_iterator<char>(f),{});
    };
    g_inputCaptureLog.close();
    g_inputCaptureLog.clear();
    g_inputCapturePath=active;
    g_inputCaptureBytes=seed.size();
    HANDLE held=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                            nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(held==INVALID_HANDLE_VALUE)return false;
    const auto priorRevision=g_inputCaptureLogFailureEvidence.contextRevision();
    inputCaptureAppend({{"kind","rotation-blocked"}});
    CloseHandle(held);
    const auto data=read(active);
    const bool kept=read(previous)==old, counted=g_inputCaptureBytes==data.size();
    const bool appended=data.starts_with(seed) && data.find("rotation-blocked")!=std::string::npos;
    std::cerr<<json{{"backupRetained",kept},{"counterMatches",counted},{"activeAppend",appended},
        {"counted",g_inputCaptureBytes},{"actual",data.size()}}.dump()<<'\n';
    const auto snapshot=[]{
        return ymcc::logging::CaptureLogFailureEvidence::describe(
            g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good()),
            GetCurrentProcessId());
    };
    const auto blocked=snapshot();
    const auto blockedIo=inputCaptureIoEvidenceForExport();
    if(blockedIo.at("writerLifetimeKnown")!=true ||
       blockedIo.at("writerProcessCreation100ns")!=ymcc::sleepfactlog::writerCreation100nsJson() ||
       blockedIo.at("snapshotTickMs")<blocked.at("rotationV1").at("lastFailure").at("tickMs"))return false;
    const auto& evidence=blocked.at("rotationV1");
    const auto& pending=blocked.at("rotationRetryV1");
    if(!pending.at("successStartTickMs").is_null()||pending.at("failedAttempts")!=1||
       pending.at("sharingFailures")!=1||pending.at("firstFailureTickMs")!=evidence.at("lastFailure").at("tickMs"))return false;
    const auto tick=evidence.at("lastFailure").at("tickMs").get<ULONGLONG>();
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=priorRevision)return false;
    if(!kept||!counted||!appended||evidence.at("replaceFailures")!=1||
       evidence.at("lastFailure").at("stage")!="replace"||!evidence.at("lastAttemptFailed").get<bool>()||
       !evidence.at("lastFailure").at("win32Error").is_number_unsigned()||
       g_inputCaptureLogFailureEvidence.rotationDue(tick+999)||
       !g_inputCaptureLogFailureEvidence.rotationDue(tick+1000))return false;
    const auto elapsed=GetTickCount64()-tick;
    if(elapsed<1000)Sleep(static_cast<DWORD>(1001-elapsed));
    inputCaptureAppend({{"kind","rotation-recovered"}});
    const auto recovered=snapshot();
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=priorRevision+1)return false;
    const auto& after=recovered.at("rotationV1");
    if(recovered.at("rotationRetryV1").at("successStartTickMs").get<ULONGLONG>()<tick+1000)return false;
    using TestRotation=ymcc::logging::BasicCaptureLogFailureEvidence<3>;
    TestRotation probe;
    const auto retry=[&]{return TestRotation::describe(probe.snapshot(false,true),1);};
    if(retry().contains("rotationRetryV1"))return false;
    probe.observeRotation(0,true,false,32);
    probe.observeRotation(1000,false,false,0);
    probe.observeRotation(2000,true,false,5);
    probe.observeRotation(3000,true,false,32);
    probe.observeRotation(4000,true,true,0);
    probe.observeRotation(5000,true,true,0);
    if(retry().at("rotationRetryV1")!=json{{"firstFailureTickMs",0},{"failedAttempts",3},
        {"sharingFailures",2},{"successStartTickMs",4000}})return false;
    probe.observeRotation(6000,true,false,5);
    if(retry().at("rotationRetryV1")!=json{{"firstFailureTickMs",6000},{"failedAttempts",1},
        {"sharingFailures",0},{"successStartTickMs",nullptr}})return false;
    const auto fresh=read(active);
    std::ofstream out(root+L".rotation.json");
    out<<json{{"blocked",blocked},{"recovered",recovered},{"blockedIo",blockedIo},
              {"recoveredIo",inputCaptureIoEvidenceForExport()},
              {"recoveredQueue",inputCaptureQueueEvidenceForExport()}};
    out.close();
    g_inputCaptureLog.close();
    return out.good() && read(previous)==data && json::parse(fresh).at("kind")=="rotation-recovered" &&
        g_inputCaptureBytes==fresh.size() && after.at("replaced")==1 && after.at("replaceFailures")==1 &&
        after.at("lastAttemptFailed")==false && after.at("lastFailure")==evidence.at("lastFailure");
}

static bool checkMaintenance(const std::wstring& root) {
    const auto snapshot=[]{
        return ymcc::logging::CaptureLogFailureEvidence::describe(
            g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good()),
            GetCurrentProcessId());
    };
    maintenanceRoot=root+L".maintenance";
    if(!fspath::create_directory(maintenanceRoot))return false;
    const auto active=maintenanceRoot+L"\\input-capture.jsonl",history=active+L".prev";
    const std::string seed="{\"previous\":true}\n{\"cut\":";
    {std::ofstream f(active,std::ios::binary);f<<seed;}
    {std::ofstream f(history,std::ios::binary);f<<"history";}
    const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
    const auto hold=[](const std::wstring& file){return CreateFileW(file.c_str(),GENERIC_READ,
        FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);};
    g_inputCaptureBytes=0;
    HANDLE locked=hold(active);
    if(locked==INVALID_HANDLE_VALUE)return false;
    resetFixture();
    const auto resetCount=g_inputCaptureBytes;
    const auto resetBlocked=snapshot();
    CloseHandle(locked);
    inputCaptureAppend({{"kind","after-reset"}});
    g_inputCaptureLog.close();
    const auto afterAppend=g_inputCaptureBytes;
    const auto actual=fspath::file_size(active);
    {
        std::ifstream f(active,std::ios::binary);
        const std::string bytes(std::istreambuf_iterator<char>(f),{});
        if(!bytes.starts_with(seed+"\n")||json::parse(bytes.substr(seed.size()+1)).at("kind")!="after-reset")return false;
    }
    if(clearFixture(json::object()).at("ok")!=false||!fspath::exists(active)||!fspath::exists(history)||
       !snapshot()["maintenanceV1"]["lastClear"].is_null())return false;
    locked=hold(active);
    if(locked==INVALID_HANDLE_VALUE)return false;
    const auto hintBeforeClear=g_inputCaptureLogFailureEvidence.contextRevision();
    const auto activeBlocked=clearFixture(permit);
    CloseHandle(locked);
    const auto first=snapshot();
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=hintBeforeClear+0)return false;
    if(activeBlocked.at("ok")!=false||!fspath::exists(active)||fspath::exists(history)||
       activeBlocked.at("files")[0]["state"]!="error"||g_inputCaptureBytes!=afterAppend)return false;
    {std::ofstream f(history,std::ios::binary);f<<"history";}
    locked=hold(history);
    if(locked==INVALID_HANDLE_VALUE)return false;
    const auto historyBlocked=clearFixture(permit);
    CloseHandle(locked);
    const auto second=snapshot();
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=hintBeforeClear+1)return false;
    if(historyBlocked.at("ok")!=false||fspath::exists(active)||!fspath::exists(history)||
       historyBlocked.at("files")[1]["state"]!="error"||g_inputCaptureBytes!=0)return false;
    const auto cleared=clearFixture(permit);
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=hintBeforeClear+3)return false;
    if(cleared.at("ok")!=true||fspath::exists(active)||fspath::exists(history))return false;
    {std::ofstream f(active,std::ios::binary);f<<seed;}
    resetFixture();
    if(g_inputCaptureLogFailureEvidence.contextRevision()!=hintBeforeClear+4)return false;
    const bool truncated=fspath::file_size(active)==0 && g_inputCaptureBytes==0;
    const auto recovered=snapshot();
    inputCaptureAppend({{"kind","preserve-on-close-failure"}});
    {std::ofstream f(history,std::ios::binary);f<<"last-history";}
    const auto priorSize=fspath::file_size(active);
    g_inputCaptureLog.setstate(std::ios::badbit);
    const auto closeResult=clearFixture(permit);
    const auto failedClose=snapshot();
    if(closeResult.at("ok")!=false||closeResult.at("reason")!="capture-close-failed"||
       !priorSize||fspath::file_size(active)!=priorSize||fspath::file_size(history)!=12||
       g_inputCaptureBytes!=priorSize)return false;
    maintenanceRoot=active; // regular file cannot be the parent of the next capture
    resetFixture();
    const auto unavailable=snapshot();
    std::ofstream out(root+L".maintenance.json");
    out<<json{{"seed",seed.size()},{"resetCount",resetCount},{"afterAppend",afterAppend},{"actual",actual},
              {"closeResult",closeResult},{"failedClose",failedClose},{"unavailable",unavailable},
              {"resetBlocked",resetBlocked},{"first",first},{"second",second},{"recovered",recovered},
              {"activeBlocked",activeBlocked},{"historyBlocked",historyBlocked},{"cleared",cleared},{"truncated",truncated}};
    out.close();
    const auto& finalState=recovered.at("maintenanceV1");
    const auto& stopped=failedClose.at("maintenanceV1").at("lastClear");
    return out.good() && truncated && resetCount==seed.size() && afterAppend==actual &&
        stopped.at("closeFailed")==true && stopped.at("active")=="not-attempted" && stopped.at("previous")=="not-attempted" &&
        unavailable.at("maintenanceV1").at("lastResetFailure").at("observedBytes").is_null() &&
        unavailable.at("maintenanceV1").at("lastReset").at("ok")==false &&
        unavailable.at("maintenanceV1").at("resetFailures")==2 &&
        resetBlocked.at("maintenanceV1").at("lastReset").at("ok")==false &&
        first.at("maintenanceV1").at("lastClear").at("active")=="error" &&
        first.at("maintenanceV1").at("lastClear").at("previous")=="deleted" &&
        second.at("maintenanceV1").at("lastClear").at("active")=="deleted" &&
        second.at("maintenanceV1").at("lastClear").at("previous")=="error" &&
        finalState.at("resets")==2 && finalState.at("resetFailures")==1 && finalState.at("lastReset").at("ok")==true &&
        finalState.at("lastResetFailure").at("observedBytes")==seed.size() &&
        finalState.at("lastClear").at("active")=="missing" && finalState.at("lastClear").at("previous")=="deleted";
}

static bool checkClearQueue(const std::wstring& root) {
    maintenanceRoot=root+L".queue-clear";
    if(!fspath::create_directory(maintenanceRoot))return false;
    resetFixture();
    const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
    const auto fill=[](const char* origin){
        for(unsigned i=0;i<16;++i)inputCaptureQueueNeptune({100,1,2,90,10,22,0,{1,2,3,0,4,5}});
        for(unsigned i=0;i<256;++i)inputCaptureQueueSample({{"kind","sample"},{"origin",origin},{"index",i}});
    };
    inputCaptureAppend({{"kind","pre-clear-disk"}});
    fill("detached");
    const auto beforeClear=inputCaptureQueueEvidenceForExport();
    const auto clearTick=beforeClear.at("snapshotTickMs").get<uint64_t>();
    for(unsigned tries=0;tries<100 && GetTickCount64()<=clearTick;++tries)Sleep(1);
    std::thread worker;
    bool interleaved=false;
    onPermitCheck=[&]{
        // The clear handler owns the writer mutex. The real drain can swap but cannot append.
        worker=std::thread([]{inputCaptureDrainQueuedSamples();});
        const auto start=GetTickCount64();
        while(g_inputCaptureSampleQueuePending.load()&&GetTickCount64()-start<3000)std::this_thread::yield();
        interleaved=!g_inputCaptureSampleQueuePending.load();
        inputCaptureQueueSample({{"kind","sample"},{"testLaneConfig",json::object()},{"hcSelectorCandidate",json::object()}});
        fill("queued");
    };
    const auto clear=clearFixture(permit);
    if(!worker.joinable())return false;
    worker.join();
    const auto beforeFresh=inputCaptureQueueEvidenceForExport();
    inputCaptureDrainQueuedSamples();
    inputCaptureQueueSample({{"kind","sample"},{"origin","fresh"}});
    inputCaptureDrainQueuedSamples();
    g_inputCaptureLog.close();
    std::ifstream file(g_inputCapturePath,std::ios::binary);
    unsigned fresh=0,detached=0,queued=0,drops=0,other=0;
    for(std::string line;std::getline(file,line);){
        const auto row=json::parse(line);
        if(row["kind"]=="sample-queue-drop")++drops;
        else if(row.value("origin","")=="fresh")++fresh;
        else if(row.value("origin","")=="detached")++detached;
        else if(row.value("origin","")=="queued")++queued;
        else ++other;
    }
    std::ofstream out(root+L".queue-clear.json");
    out<<json{{"clear",clear},{"interleaved",interleaved},{"beforeClear",beforeClear},{"beforeFresh",beforeFresh},
              {"afterFresh",inputCaptureQueueEvidenceForExport()},{"fresh",fresh},{"detached",detached},
              {"queued",queued},{"drops",drops},{"other",other}};
    out.close();
    return out.good()&&interleaved&&clear.at("ok")==true&&fresh==1&&!detached&&!queued&&!drops&&!other;
}

static bool checkClearControls(const std::wstring& root) {
    const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
    auto controls=json::array();
    for(const std::string mode:{"no-overflow","locked","denied","revoked"}){
        maintenanceRoot=root+L".control-"+std::to_wstring(controls.size());
        if(!fspath::create_directory(maintenanceRoot))return false;
        resetFixture();
        inputCaptureAppend({{"kind","pre-clear-disk"}});
        g_inputCaptureLog.close();
        for(unsigned i=0;i<3;++i)inputCaptureQueueSample({{"kind","sample"},{"index",i}});
        const auto prior=inputCaptureQueueEvidenceForExport();
        std::thread worker;
        bool detached=false;
        if(mode=="no-overflow"){
            onPermitCheck=[&]{
                worker=std::thread([]{inputCaptureDrainQueuedSamples();});
                const auto start=GetTickCount64();
                while(g_inputCaptureSampleQueuePending.load()&&GetTickCount64()-start<3000)std::this_thread::yield();
                detached=!g_inputCaptureSampleQueuePending.load();
            };
        }
        HANDLE held=INVALID_HANDLE_VALUE;
        if(mode=="locked"){
            held=CreateFileW(g_inputCapturePath.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return false;
        }
        revokeWhenActiveMissing=mode=="revoked";
        const auto reply=clearFixture(mode=="denied"?json::object():permit);
        revokeWhenActiveMissing=false;
        if(held!=INVALID_HANDLE_VALUE)CloseHandle(held);
        if(worker.joinable())worker.join();
        const auto after=inputCaptureQueueEvidenceForExport();
        const auto clearView=ymcc::logging::CaptureLogFailureEvidence::describe(
            g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good()),
            GetCurrentProcessId()).at("maintenanceV1").at("lastClear");
        inputCaptureQueueSample({{"kind","sample"},{"index",3}});
        inputCaptureDrainQueuedSamples();
        g_inputCaptureLog.close();
        auto indexes=json::array();
        std::ifstream in(g_inputCapturePath,std::ios::binary);
        for(std::string line;std::getline(in,line);){
            const auto r=json::parse(line);
            if(r["kind"]=="sample")indexes.push_back(r["index"]);
        }
        const auto& old=prior.at("queueClearV1");
        const auto& now=after.at("queueClearV1");
        const bool success=mode=="no-overflow";
        controls.push_back({{"mode",mode},{"prior",old},{"after",now},{"reply",reply},
                            {"lastClear",clearView},{"queuedRows",after["queuedRows"]},{"visible",indexes}});
        if(reply.at("ok")!=success||indexes!=(success?json::array({3}):json::array({0,1,2,3})))return false;
        if(success){
            if(!detached||clearView.at("queueBoundaryApplied")!=true||
               now.at("takenRowsSkipped")!=old.at("takenRowsSkipped").get<uint64_t>()+3||
               now.at("takenDropNoticesSkipped")!=old.at("takenDropNoticesSkipped"))return false;
        }else{
            if(now!=old||after.at("queuedRows")!=3||clearView.at("queueBoundaryApplied")!=false)return false;
            if(mode=="revoked" && (reply.at("reason")!="power-transition"||clearView.at("active")!="deleted"))return false;
        }
    }
    std::ofstream out(root+L".controls.json");
    out<<controls;out.close();
    return out.good();
}

static bool checkRestart(const std::wstring& root) {
    const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
    auto cases=json::array();
    bool all=true;
    for(const std::string mode:{"no-stop","fragment","normal-stop","empty","history-held","stop-fragment",
                               "duplicate-stop","unbound-stop","short"}){
        maintenanceRoot=root+L".restart-"+std::to_wstring(cases.size());
        if(!fspath::create_directory(maintenanceRoot))return false;
        const auto active=maintenanceRoot+L"\\input-capture.jsonl",history=active+L".prev";
        const std::string old="fixture-older-history\n";
        {std::ofstream f(history,std::ios::binary);f<<old;}
        resetFixture();
        if(mode!="empty"){
            for(unsigned i=0;i<(mode=="short"?1u:16u);++i)inputCaptureQueueSample({{"kind","sample"},{"index",i},{"t",100+i}});
            inputCaptureDrainQueuedSamples();
            if(mode=="normal-stop")inputCaptureAppend({{"kind","stop"},{"t",120}});
            g_inputCaptureLog.close();
            if(mode=="fragment"||mode=="stop-fragment"){
                std::ofstream tail(active,std::ios::binary|std::ios::app);
                tail<<(mode=="fragment"?"{\"kind\":\"sample\",\"t\":":"{\"kind\":\"stop\"");
            }
            if(mode=="duplicate-stop"||mode=="unbound-stop"){
                std::ofstream tail(active,std::ios::binary|std::ios::app);
                tail<<(mode=="unbound-stop"?"{\"kind\":\"stop\",\"t\":5}\n":
                    "{\"kind\":\"sample\",\"kind\":\"stop\",\"t\":5,\"writerPid\":7,\"writerProcessCreation100ns\":\"1\"}\n");
            }
        }
        const auto read=[](const std::wstring& path){
            std::ifstream f(path,std::ios::binary);
            return std::string(std::istreambuf_iterator<char>(f),{});
        };
        const auto before=read(active);
        HANDLE held=INVALID_HANDLE_VALUE;
        if(mode=="history-held"){
            held=CreateFileW(history.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return false;
        }
        resetFixture();
        if(held!=INVALID_HANDLE_VALUE)CloseHandle(held);
        const auto current=read(active),previous=read(history);
        const bool replace=mode!="empty"&&mode!="normal-stop"&&mode!="history-held";
        const bool passed=(mode=="history-held"?current==before:current.empty())&&
            previous==(replace?before:old)&&g_inputCaptureBytes==current.size()&&
            (mode=="empty"||!before.empty());
        const auto snapshot=ymcc::logging::CaptureLogFailureEvidence::describe(
            g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good()),GetCurrentProcessId());
        cases.push_back({{"mode",mode},{"priorBytes",before.size()},{"activeBytes",current.size()},
                         {"prevBytes",previous.size()},{"priorInPrev",previous==before},{"passed",passed},{"receipt",snapshot}});
        all=all&&passed;
        if(mode=="no-stop"){
            resetFixture();
            if(read(history)!=before||!read(active).empty())return false;
        }
        if(mode=="stop-fragment"){
            const auto cleared=clearFixture(permit);
            if(cleared.at("ok")!=true||fspath::exists(active)||fspath::exists(history))return false;
        }
    }
    std::ofstream out(root+L".restart.json");out<<cases;out.close();
    return out.good()&&all;
}

static bool checkRestartWindow(const std::wstring& root) {
    maintenanceRoot=root+L".window";
    if(!fspath::create_directory(maintenanceRoot))return false;
    const auto snapshot=[]{
        return ymcc::logging::CaptureLogFailureEvidence::describe(
            g_inputCaptureLogFailureEvidence.snapshot(g_inputCaptureLog.is_open(),g_inputCaptureLog.good()),
            GetCurrentProcessId());
    };
    resetFixture();
    const auto active=g_inputCapturePath,previous=active+L".prev";
    const std::string privateField="fixture-not-for-the-receipt";
    {
        std::ofstream prior(active,std::ios::binary);
        for(unsigned i=0;i<16;++i) {
            const unsigned sizes[]={3329,3320,3322,3318};
            json row={{"kind","sample"},{"writerPid",47},{"writerProcessCreation100ns","123456789012345678"},
                      {"t",1000+i*50},{"busTick",2000+i*6},{"connected",true},{"buttons",123},
                      {"text",privateField},{"pad",""}};
            row["pad"]=std::string(sizes[i%4]-row.dump().size()-1,'x');
            prior<<row.dump()<<'\n';
        }
        prior<<std::string(3095,'x');
    }
    const auto priorBytes=fspath::file_size(active);
    resetFixture();
    if(fspath::file_size(previous)!=priorBytes)return false;
    const auto moved=snapshot();
    const json sample={{"kind","sample"},{"pad",std::string(3160,'a')}};
    unsigned written=0;
    while(g_inputCaptureBytes<=kLogMaxBytes&&written<2000){inputCaptureAppend(sample);++written;}
    if(g_inputCaptureBytes<=kLogMaxBytes)return false;
    const auto rotatedBytes=g_inputCaptureBytes;
    inputCaptureAppend({{"kind","after-rotation"}});
    const auto rotated=snapshot();
    const bool replaced=fspath::file_size(previous)==rotatedBytes && rotatedBytes>priorBytes;
    const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
    const auto clear=clearFixture(permit);
    const auto cleared=snapshot();
    std::ofstream output(root+L".window.json");
    output<<json{{"moved",moved},{"rotated",rotated},{"cleared",cleared},{"priorBytes",priorBytes},
        {"rotationBytes",rotatedBytes},{"written",written},{"replaced",replaced},{"clear",clear}};
    output.close();
    if(!output.good()||!replaced||clear.at("ok")!=true||fspath::exists(previous)||fspath::exists(active))return false;
    if(!moved.contains("restartWindowV1")||rotated.at("restartWindowV1")!=moved.at("restartWindowV1")||
       cleared.contains("restartWindowV1"))return false;
    const auto& window=moved.at("restartWindowV1");
    const auto& rows=window.at("rows");
    return window.at("trailingBytes")==3095&&rows.size()==4&&rows[0].at("t")==1600&&
        rows[3].at("t")==1750&&rows[3].at("writerPid")==47&&rows[3].at("busTick")==2090&&
        rows[3].at("connected")==true&&window.dump().find(privateField)==std::string::npos&&
        window.dump().find("buttons")==std::string::npos;
}

#include "buffered_domain_log.h"
#include "tick_log_encoding.h"
#include "legion_motion_source.h"
namespace ymcc::inputHost::diagnostics {struct Scope {static bool active(){return false;}};}
static std::atomic<bool> g_domainLogEnabled[2]={false,false};
static void inputHostDeferDomainDiagnostic(const char*,const char*,const json&){}
static const std::string* inputHostCriticalDiagnosticReplayDomainPayload(){return nullptr;}
static const std::string* inputHostCriticalDiagnosticReplayTime(){return nullptr;}
static std::string nativeLifecycleTimestamp(){return "fixture";}
static std::wstring yemancc_data_dir(){return fspath::current_path().wstring();}
static std::mutex g_domainLogMx;
static ymcc::logging::BufferedDomainLog g_domainLogStreams[6];
#include "neptune-domain.h"
#include "../../capabilities/SteamDeckCapability.h"

// Simulated Deck source. The snapshot and logs use the same fixture process.
namespace ymcc::neptune_source {
    struct MotionEvidence {
        uint64_t nonzero{},zero{},zeroRun{},lastNonzeroTick{},lastNonzeroRevision{};
        struct {uint64_t batches{},earlierValid{},earlierInvalid{},earlierMotion{},motionBeforeZeroTail{};} batch{};
    };
    struct Sample {
        unsigned revision=22;
        struct {bool observed=true;unsigned sequence{};double gyro[3]{1,2,3},accel[3]{4,5,6};} motion;
    };
    static MotionEvidence fixtureEvidence;
    static Sample fixtureSample;
    static std::atomic<uint64_t> processedMotion{},emptyMotionResult{};
    static bool chassis(){return true;}
    static Sample read(uint64_t,uint64_t,unsigned,unsigned,MotionEvidence* out){
        *out=fixtureEvidence;
        return fixtureSample;
    }
}
static std::atomic<unsigned> g_xinputTopologyEpoch{},g_xinputSlotIdentityEpoch{};
static uint64_t currentPowerGeneration(){return 1;}
static struct {std::string deviceClass="fixture";} g_machineIdentity;
static bool sgWriteFileAtomic(const std::wstring& path,const std::string& data){
    if(fspath::path(path)!=fspath::current_path()/L"controller-motion-evidence.json" || fspath::exists(path))return false;
    std::ofstream stream(fspath::path(path),std::ios::binary);
    stream<<data;
    stream.close();
    return !stream.fail();
}
#include "neptune-snapshot.h"

static json controllerSampleFixture(bool controllerMotionRoute,bool deckMotionRoute,bool observed,unsigned sequence){
    std::optional<ymcc::legion_motion::Sample> controllerMotion;
    if(observed){
        controllerMotion.emplace();
        controllerMotion->sequence=sequence;
        controllerMotion->capturedAt=9;
        controllerMotion->context={1,3};
        controllerMotion->source.captureEpoch=17;
        controllerMotion->source.physicalIdentity=deckMotionRoute?"neptune-hid":"fixture";
    }
    const std::optional<int> controllerProcessed=1;
    const bool controllerMotionPair=true;
    const auto legionMotionSelectedSensorIndex=[](){return 1u;};
    const double orientationW=1,orientationX=0,orientationY=0,orientationZ=0;
    json rec=json::object();
#include "neptune-controller.inc"
    return rec;
}

static int neptuneFixture(unsigned count,bool mixed,bool pending=false,bool gateCycle=false,bool divergence=false,bool gyroOff=false){
    if(gateCycle){
        const auto samples=json::array({controllerSampleFixture(true,true,true,0),
            controllerSampleFixture(true,true,true,1),controllerSampleFixture(true,true,true,0xffffffffu),
            controllerSampleFixture(true,false,true,1),controllerSampleFixture(true,true,false,1),
            controllerSampleFixture(false,false,false,1)});
        std::ofstream("controller-samples.json")<<samples.dump();
    }
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    if(fspath::exists(g_inputCapturePath)||fspath::exists(L"gyro-motion-samples.log"))return 21;
    const auto now=GetTickCount64();
    const bool deckMotionRoute=true;
    struct Frame {
        bool live=true,connectedMask=false,readContextStable=true;
        unsigned neptuneRevision=22;
        unsigned long long readAttemptSequence=0,readTopologyGeneration=71;
        std::string inputSource="neptune-hid";
        struct {bool observed=true;} neptuneMotion;
    } frame;
    const Frame* t_commonFrameSource=&frame;
    const double gx=1,gy=2,gz=3,ax=4,ay=5,az=6;
    struct {std::string gyroFamily="winrt";} sensorMeta;
    const auto gate=[divergence,gyroOff](bool on){
        g_domainLogEnabled[0].store(!gyroOff && (on||divergence));
        g_domainLogEnabled[1].store(on||divergence);
        // Keep both domain sinks enabled in the divergence control: only
        // the producer guard can prevent an off-window status or IMU offer.
        g_sensorDetailLogging.store(divergence?on:sensorDetailLoggingGate(),std::memory_order_release);
    };
    gate(!gateCycle);
    if(gateCycle&&!divergence&&!gyroOff){
        appendDomainLog("virtual","input-capture-tick-cost",json::object());
        if(fspath::exists(L"virtual-gamepad-samples.log"))return 90;
        gate(true);
        const auto begin=GetTickCount64();
        for(const auto* key:{"input-capture-tick-cost","input-capture-ui-cost","system-xinput-heartbeat"})
            appendDomainLog("virtual",key,json::object());
        json idle={{"windowEndTick",begin}};
        appendDomainLogRecord("virtual","input-idle-window",idle);
        if(idle.size()!=1)return 91;
        appendDomainLog("virtual","input-capture-ui-cost",{{"ok",false}});
        const auto end=GetTickCount64();
        g_domainLogStreams[4].close();
        g_domainLogStreams[1].close();
        std::ofstream("virtual-clock.json")<<json::array({begin,end}).dump();
        gate(false);
    }
    json gates=json::array();
    ULONGLONG g_gyroStatusLastTick=0;
    if(mixed)inputCaptureQueueSample({{"kind","sample"},{"t",now}});
    for(unsigned i=0;i<count;++i){
        std::optional<ymcc::legion_motion::Sample> controllerMotion;
        controllerMotion.emplace();
        controllerMotion->capturedAt=now;
        controllerMotion->gyro={gx,gy,gz};
        controllerMotion->accel={ax,ay,az};
        // Script only the processor decision. Both writers consume the
        // same selected sample; the first cadence observation has no result.
        bool motionProcessorReady=!(gateCycle && i==1000);
        const bool controllerProcessed=motionProcessorReady;
        const bool controllerOutputFinite=controllerProcessed;
        const bool controllerMotionPair=controllerProcessed;
        const char* neptuneProcessorPath=motionProcessorReady?"processed":"empty-result";
        controllerMotion->context={1,2};
        controllerMotion->neptuneRevision=22;
        controllerMotion->sequence=i;
        frame.readAttemptSequence=9000ull+i;
        const bool steamDeckUiNeutral=gateCycle && i==1000;
        struct { bool neutralCleanup; } focusPlan{gateCycle && divergence};
        const bool submitNeutral=steamDeckUiNeutral || focusPlan.neutralCleanup || (!gateCycle && i==0);
        if(gateCycle&&i==1000){
            gates.push_back(inputCaptureQueueEvidenceForExport());
            // Advance only the fixture observation clock, not the scripted producer tick.
            const auto first=gates.back().at("snapshotTickMs").get<uint64_t>();
            for(unsigned tries=0;tries<100 && GetTickCount64()<=first;++tries)Sleep(1);
            if(g_gyroStatusLastTick||fspath::exists(g_inputCapturePath)||fspath::exists(L"gyro-motion-samples.log"))return 45;
            gate(true);
        }
        if(gateCycle&&i==1005){
            gates.push_back(inputCaptureQueueEvidenceForExport());
            const auto second=gates.back().at("snapshotTickMs").get<uint64_t>();
            for(unsigned tries=0;tries<100 && GetTickCount64()<=second;++tries)Sleep(1);
            inputCaptureDrainQueuedSamples();
            gate(false);
        }
        if(pending && i+1==count)inputCaptureDrainQueuedSamples();
#include "neptune-capture.inc"
        if(gateCycle){
            // Exact sensor and one-second guards; only the producer clock is scripted.
            const ULONGLONG fixtureTick=now+1000+i*250ull;
#include "neptune-cadence.inc"
                    appendDomainLog("gyro","gyro-status-second",{
#include "neptune-admission.inc"
#include "neptune-status.inc"
                        {"sampleTickMs",statusTick},{"gyroSeq",0}});
                }
            }
            continue;
        }
        if(i==0||i+1==count){
            const auto statusTick=GetTickCount64();
            appendDomainLog("gyro","gyro-status-second",{
#include "neptune-status.inc"
                {"sampleTickMs",statusTick},{"gyroSeq",0}});
        }
        if(i==0 && pending){
            controllerMotion.reset();
            motionProcessorReady=false;
            neptuneProcessorPath="no-snapshot";
            const auto statusTick=GetTickCount64();
            auto emit=[&]{
                appendDomainLog("gyro","gyro-status-second",{
#include "neptune-status.inc"
                    {"sampleTickMs",statusTick},{"motionEnabled",true},{"hostAlive",true}});
            };
            t_commonFrameSource=nullptr;emit();
            t_commonFrameSource=&frame;frame.live=false;emit();
            frame.live=true;frame.readContextStable=false;emit();
            frame.readContextStable=true;frame.neptuneRevision=0;emit();
            frame.neptuneRevision=22;frame.inputSource="other";emit();
            frame.inputSource="neptune-hid";frame.neptuneMotion.observed=false;emit();
            frame.neptuneMotion.observed=true;emit();
        }
    }
    if(gateCycle){
        gates.push_back(inputCaptureQueueEvidenceForExport());
        if(g_gyroStatusLastTick!=now+1000+1004*250ull)return 46;
        if(g_domainLogStreams[3].evidenceSnapshot().appendCalls!=(gyroOff?0u:2u))return 62;
        g_inputCaptureLog.close();
        g_domainLogStreams[3].close();
        std::ofstream out("gate-cycle.json");
        out<<gates.dump();
        out.close();
        return out.fail()||g_inputCaptureLog.fail()?47:0;
    }
    if(!pending)inputCaptureDrainQueuedSamples();
    auto& evidence=ymcc::neptune_source::fixtureEvidence;
    evidence.nonzero=count;
    evidence.lastNonzeroTick=now;
    evidence.lastNonzeroRevision=22;
    ymcc::neptune_source::fixtureSample.motion.sequence=count-1;
    const auto pid=GetCurrentProcessId();
    const json operation={{"schema",1},{"id",std::to_string(pid)+"-1000-1"},{"writerPid",pid},
        {"writerProcessCreation100ns",ymcc::sleepfactlog::writerCreation100nsJson()},
        {"ordinal","1"},{"startedTickMs","1000"},{"scope","admitted-ordinary-log-export;diagnostic-correlation-only"}};
    if(exportControllerMotionEvidence(operation).empty())return 26;
    std::ofstream("queue.json")<<inputCaptureQueueEvidenceForExport().dump();
    if(!domainLogExportSourceBoundary("gyro-sampling",[]{
        fspath::copy_file("gyro-motion-samples.log","status-boundary.log");
    }))return 24;
    if(!inputCaptureExportSourceBoundary([]{
        fspath::copy_file("input-capture.jsonl","capture-boundary.log");
    }))return 25;
    if(pending)inputCaptureDrainQueuedSamples();
    g_inputCaptureLog.close();
    g_domainLogStreams[3].close();
    if(g_inputCaptureLog.fail()||fspath::exists(L"gyro-motion.log"))return 22;
    std::cout<<json{{"writerPid",GetCurrentProcessId()},
        {"writerProcessCreation100ns",ymcc::sleepfactlog::writerCreation100nsJson()}}.dump()<<'\n';
    return 0;
}

// Offline only. Snapshot the same live tail twice, cross the 16-copy
// boundary, then drain and submit the identical key to a fresh queue.
static int neptuneWindowFixture() {
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    const ymcc::logging::NeptuneCapture sample{100,1,2,90,10,22,0,{1,2,3,0,4,5}};
    json snapshots=json::array();
    for(unsigned count:{7u,9u,1u,7u,7u,4u,0u}){
        const auto step=snapshots.size();
        for(unsigned i=0;i<count;++i)inputCaptureQueueNeptune(sample);
        if(step==5){
            // The old seven-copy tail took four more, then two new slots
            // took twelve and two folds. The snapshots alone cannot tell.
            auto next=sample;
            next.sequence=1;
            for(unsigned i=0;i<13;++i)inputCaptureQueueNeptune(next);
            next.sequence=2;
            for(unsigned i=0;i<3;++i)inputCaptureQueueNeptune(next);
        }
        if(step==2 || step==3 || step==6){
            inputCaptureDrainQueuedSamples();
            g_inputCaptureLog.flush();
            if(g_inputCaptureLog.fail())return 41;
            fspath::copy_file(g_inputCapturePath,step==2?"first.jsonl":step==3?"last.jsonl":"mixed.jsonl");
        }
        const auto start=GetTickCount64();
        // Toggle only the isolated fixture gate at snapshot time, after offers.
        g_sensorDetailLogging.store(snapshots.size()%2==0,std::memory_order_release);
        snapshots.push_back({{"start",start},{"queue",inputCaptureQueueEvidenceForExport()}});
        const auto tick=snapshots.back().at("queue").at("snapshotTickMs").get<std::uint64_t>();
        for(int i=0;i<100 && GetTickCount64()<=tick;++i)Sleep(1);
        if(GetTickCount64()<=tick)return 42;
    }
    g_inputCaptureLog.close();
    std::ofstream out("windows.json");
    out<<snapshots.dump();
    out.close();
    return out.fail() || g_inputCaptureLog.fail()?43:0;
}

static int neptuneConcurrentFixture() {
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    const ymcc::logging::NeptuneCapture same{100,1,2,90,10,22,0,{1,2,3,0,4,5}};
    for(unsigned i=0;i<7;++i)inputCaptureQueueNeptune(same);
    // Hold the real writer until a second, identical run is in the fresh queue.
    std::unique_lock<std::mutex> hold(g_inputCaptureMx);
    std::thread detached([]{inputCaptureDrainQueuedSamples();});
    const auto start=GetTickCount64();
    while(g_inputCaptureSampleQueuePending.load() && GetTickCount64()-start<3000)std::this_thread::yield();
    const bool swapped=!g_inputCaptureSampleQueuePending.load();
    for(unsigned i=0;i<7;++i)inputCaptureQueueNeptune(same);
    hold.unlock();
    detached.join();
    if(!swapped)return 31;
    inputCaptureDrainQueuedSamples();
    for(unsigned round=0;round<32;++round){
        std::atomic<bool> ready{false};
        const auto produce=[&](unsigned raw){
            auto sample=same;
            sample.tick+=round+1;
            sample.raw=raw;
            while(!ready.load(std::memory_order_acquire))std::this_thread::yield();
            for(unsigned i=0;i<96;++i){
                sample.sequence=(i/12u)-1u; // wrap after the first run
                inputCaptureQueueNeptune(sample);
            }
        };
        std::thread other(produce,4u);
        std::thread writer([&]{
            while(!ready.load(std::memory_order_acquire))std::this_thread::yield();
            inputCaptureDrainQueuedSamples();
        });
        ready.store(true,std::memory_order_release);
        produce(3u);
        other.join();
        writer.join();
        inputCaptureDrainQueuedSamples();
    }
    g_inputCaptureLog.close();
    std::ofstream("after.json")<<inputCaptureQueueEvidenceForExport().dump();
    return g_inputCaptureLog.fail()?32:0;
}

static int neptuneRepeatFixture(bool overflow=false) {
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    // Leave room for the independent age and capture tick increments below.
    const ymcc::logging::NeptuneCapture sample{100,1,2,90,9,22,0,{1,2,3,0,4,5}};
    if(overflow){
        for(unsigned i=0;i<19;++i)inputCaptureQueueNeptune(sample);
        for(unsigned i=0;i<256;++i)inputCaptureQueueSample({{"kind","sample"},{"index",i}});
        std::ofstream("before.json")<<inputCaptureQueueEvidenceForExport().dump();
        inputCaptureDrainQueuedSamples();
        for(unsigned i=0;i<257;++i)inputCaptureQueueSample({{"kind","sample"},{"index",i}});
        const auto nextQueue=inputCaptureQueueEvidenceForExport();
        std::ofstream("next.json")<<nextQueue.dump();
        inputCaptureDrainQueuedSamples();
        // Preserve the immediate snapshot even when the two ticks coincide.
        const auto nextTick=nextQueue.at("snapshotTickMs").get<uint64_t>();
        for(unsigned tries=0;tries<100 && GetTickCount64()<=nextTick;++tries)Sleep(1);
        std::ofstream("later.json")<<inputCaptureQueueEvidenceForExport().dump();
        g_inputCaptureLog.close();
        if(g_inputCaptureLog.fail())return 29;
        maintenanceRoot=(fspath::current_path()/L"startup-queue").wstring();
        if(!fspath::create_directory(maintenanceRoot))return 30;
        inputCaptureQueueSample({{"kind","sample"},{"testLaneConfig",json::object()}});
        for(unsigned i=0;i<16;++i)inputCaptureQueueNeptune(sample);
        for(unsigned i=0;i<256;++i)inputCaptureQueueSample({{"kind","sample"},{"index",i}});
        const auto beforeReset=inputCaptureQueueEvidenceForExport();
        resetFixture();
        const auto afterReset=inputCaptureQueueEvidenceForExport();
        const auto resetTick=afterReset.at("snapshotTickMs").get<uint64_t>();
        for(unsigned tries=0;tries<100 && GetTickCount64()<=resetTick;++tries)Sleep(1);
        std::ofstream("startup-queue.json")<<json{{"before",beforeReset},{"after",afterReset},
            {"later",inputCaptureQueueEvidenceForExport()}}.dump();
        g_inputCapturePath.clear();
        for(unsigned i=0;i<257;++i)inputCaptureQueueSample({{"kind","sample"}});
        inputCaptureDrainQueuedSamples();
        std::ofstream("notice-failure.json")<<inputCaptureQueueEvidenceForExport().dump();
        return 0;
    }
    for(unsigned i=0;i<33;++i)inputCaptureQueueNeptune(sample);
    auto changed=sample;
    changed.axes[3]=-0.0;
    inputCaptureQueueNeptune(changed);
    for(auto* key:{&changed.tick,&changed.raw,&changed.power,&changed.age,&changed.captured}){
        ++*key;
        inputCaptureQueueNeptune(changed);
    }
    ++changed.sequence;
    inputCaptureQueueNeptune(changed);
    inputCaptureQueueSample({{"kind","controller-motion-owner"}});
    inputCaptureQueueNeptune(changed);
    inputCaptureDrainQueuedSamples();
    inputCaptureQueueNeptune(changed);
    auto legion=changed.record();
    legion["family"]="legion-controller";
    inputCaptureQueueSample(legion);
    inputCaptureQueueSample(legion);
    inputCaptureDrainQueuedSamples();
    g_inputCaptureLog.close();
    return g_inputCaptureLog.fail()?27:0;
}

#include "input_capture_recipe_log.h"
namespace deckContextFixture {
#include "deck-context-ports.inc"
static int writeRows(bool drainEarly,bool evict=false){
    const std::string gyroProvider="g",accelProvider="a";
    const bool deckMotionRoute=true;
    sensorMeta={true,true,"sensorapi","sensorapi"};
    for(unsigned i=0;i<=128;++i){
        const ULONGLONG now=5000ull+i*50ull;
        json rec={{"kind","sample"},{"t",now},{"busTick",i},{"connected",false},{"inputSource","none"}};
#include "deck-context-sample.inc"
        inputCaptureQueueSample(std::move(rec));
        if(evict && i==0){
            // One refresh, one config-only row, one selector-only row.
            inputCaptureQueueSample({{"kind","sample"},{"testLaneConfig",json::object()}});
            inputCaptureQueueSample({{"kind","sample"},{"hcSelectorCandidate",json::object()}});
            for(unsigned j=0;j<256;++j)inputCaptureQueueSample({{"kind","filler"}});
            std::ofstream("before-drain.json")<<inputCaptureQueueEvidenceForExport().dump();
            if(g_inputCaptureLogFailureEvidence.contextRevision()!=0)return 56;
            inputCaptureDrainQueuedSamples();
            if(g_inputCaptureLogFailureEvidence.contextRevision()!=1)return 57;
        }
        if(evict && i==1){
            inputCaptureDrainQueuedSamples();
            for(unsigned j=0;j<257;++j)inputCaptureQueueSample({{"kind","filler"}});
            inputCaptureDrainQueuedSamples();
            const auto after=inputCaptureQueueEvidenceForExport();
            std::ofstream("after-drain.json")<<after.dump();
            // Keep the original immediate observation, then obtain another
            // real timestamp without assigning a fabricated interval.
            const auto tick=after.at("snapshotTickMs").get<ULONGLONG>();
            for(unsigned tries=0;tries<100 && GetTickCount64()<=tick;++tries)Sleep(1);
            if(GetTickCount64()<=tick)return 62;
            std::ofstream("later-drain.json")<<inputCaptureQueueEvidenceForExport().dump();
            if(g_inputCaptureLogFailureEvidence.contextRevision()!=1)return 58;
        }
        if(drainEarly && i==1)inputCaptureDrainQueuedSamples();
    }
    inputCaptureDrainQueuedSamples();
    g_inputCaptureLog.close();
    return calls!=129 || g_inputCaptureLog.fail()?55:0;
}
}

int wmain(int argc, wchar_t** argv) {
    if(argc==3 && std::wstring_view(argv[1])==L"--neptune"){
        const std::wstring_view scenario(argv[2]);
        if(scenario==L"context-eviction"){
            ymcc::logging::CaptureDrainEvidence reset;
            const json config={{"testLaneConfig",json::object()}};
            reset.observeEvictedSlot(config);
            if(reset.takeContextSlotsDropped(false)!=1||reset.snapshot().contextDrained!=0)return 60;
            reset.observeEvictedSlot(config);
            reset.clearQueued(1,1);
            if(reset.snapshot().contextPending!=0||reset.snapshot().contextDrained!=0||reset.snapshot().contextCleared!=1)return 61;
            g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
            if(fspath::exists(g_inputCapturePath))return 59;
            return deckContextFixture::writeRows(false,true);
        }
        if(scenario==L"sample-sequence-rotation" || scenario==L"sample-context-rotation" || scenario==L"context-early-drain"){
            const auto path=fspath::current_path()/L"input-capture.jsonl";
            if(fspath::exists(path)||fspath::exists(L"input-capture.jsonl.prev"))return 51;
            // Exactly at the threshold: first append crosses, the next rotates.
            {
                std::ofstream seed(path,std::ios::binary);
                const std::string line="{\"pad\":\""+std::string(8192-11,'x')+"\"}\n";
                if(line.size()!=8192)return 52;
                for(size_t n=0;n<kLogMaxBytes/line.size();++n)seed<<line;
                seed.close();
                if(!seed.good()||fspath::file_size(path)!=kLogMaxBytes)return 53;
            }
            g_inputCapturePath=path.wstring();
            g_inputCaptureBytes=kLogMaxBytes;
            if(scenario==L"sample-context-rotation" || scenario==L"context-early-drain")
                return deckContextFixture::writeRows(scenario==L"context-early-drain");
            const auto sample=[](unsigned bus,unsigned sequence){
                auto rec=controllerSampleFixture(true,true,true,sequence);
                rec.update(json{{"kind","sample"},{"t",10},{"busTick",bus},{"connected",true},
                    {"inputSource","neptune-hid"},{"buttons",0},{"lx",0},{"ly",0},{"rx",0},{"ry",0},{"lt",0},{"rt",0}});
                inputCaptureQueueSample(std::move(rec));
            };
            for(unsigned i=0;i<16;++i)inputCaptureQueueNeptune({10,1,3,9,1,17,0,{1,2,3,4,5,6}});
            sample(1,0);
            inputCaptureQueueNeptune({10,1,3,9,1,17,1,{9,2,3,4,5,6}});
            sample(2,1);
            sample(3,0xffffffffu);
            inputCaptureDrainQueuedSamples();
            g_inputCaptureLog.close();
            return g_inputCaptureLog.fail()||!fspath::exists(L"input-capture.jsonl.prev")?54:0;
        }
        if(scenario==L"repeat-window")return neptuneWindowFixture();
        if(scenario==L"repeat-concurrent")return neptuneConcurrentFixture();
        if(scenario==L"repeat")return neptuneRepeatFixture();
        if(scenario==L"repeat-overflow")return neptuneRepeatFixture(true);
        if(scenario==L"replay"){
            // Offline queue replay, no device or file writer. Drain at fixed offer
            // boundaries so both packed and uncompressed inputs fit in the queue.
            std::string line;
            unsigned offered=0;
            const auto emit=[]{
                for(const auto& row:g_inputCaptureSampleQueue)std::cout<<row.dump()<<'\n';
                g_inputCaptureSampleQueue.clear();
            };
            while(std::getline(std::cin,line)){
                auto row=json::parse(line);
                if(row.value("family","")=="neptune-hid" && row.contains("neptuneRevSeqV1")){
                    const auto& pair=row.at("neptuneRevSeqV1");
                    const auto& g=row.at("g");
                    const auto& d=row.at("dps");
                    ymcc::logging::NeptuneCapture offer{row.at("t"),row.at("powerGeneration"),row.at("rawGeneration"),
                        row.at("capturedAt"),row.at("sampleAgeMs"),pair.at(0),pair.at(1),
                        {d.at("x"),d.at("y"),d.at("z"),g.at("x"),g.at("y"),g.at("z")}};
                    row.erase("writerPid");row.erase("writerProcessCreation100ns");
                    if(offer.record().dump()!=row.dump())return 30;
                    inputCaptureQueueNeptune(offer);
                } else inputCaptureQueueSample(std::move(row));
                if(++offered%256==0)emit();
            }
            emit();
            return g_inputCaptureSampleQueueDrops==0 && std::cout.good()?0:28;
        }
        if(scenario==L"gate-cycle")return neptuneFixture(2005,false,false,true);
        if(scenario==L"gate-divergence")return neptuneFixture(2005,false,false,true,true);
        if(scenario==L"gyro-domain-off")return neptuneFixture(2005,false,false,true,false,true);
        if(scenario==L"normal")return neptuneFixture(5,false);
        if(scenario==L"overflow")return neptuneFixture(257,false);
        if(scenario==L"mixed")return neptuneFixture(256,true);
        if(scenario==L"pending")return neptuneFixture(5,false,true);
        return 23;
    }
    if (argc!=2) return 1;
    if(std::wstring_view(argv[1])==L"--restart-window-stdin"){
        if(_setmode(_fileno(stdin),_O_BINARY)==-1)return 17;
        ymcc::logging::CaptureRestart view;
        if(!(std::cin>>view.priorBytes)||!view.priorBytes||std::cin.get()!='\n')return 18;
        std::string bytes(static_cast<size_t>((std::min)(view.priorBytes,std::uint64_t{32768})),'\0');
        if(!std::cin.read(bytes.data(),static_cast<std::streamsize>(bytes.size()))||std::cin.peek()!=EOF)return 19;
        ymcc::logging::projectCaptureWindow(bytes,view);
        if(!view.window)return 20;
        std::cout<<view.window->dump()<<'\n';
        return 0;
    }
    g_inputCapturePath=argv[1];
    if (fspath::exists(g_inputCapturePath)) return 2;
    FILETIME start{}, end{}, kernel{}, user{};
    if (!GetProcessTimes(GetCurrentProcess(),&start,&end,&kernel,&user)) return 3;
    const auto pid=GetCurrentProcessId();
    const auto birth=std::to_string((static_cast<uint64_t>(start.dwHighDateTime)<<32)|start.dwLowDateTime);
    const json sample={{"kind","sample"},{"pid",1234},{"writerPid",42},{"writerProcessCreation100ns","1"},
        {"busTick",6789},{"buttons",32800},{"connected",true},{"inputSource","xinput"},{"slot",0}};
    for (unsigned i=0;i<16;++i) {
        auto owned=sample;
        owned["t"]=100+i*50;
        inputCaptureAppendOwned(std::move(owned));
    }
    if (g_inputCaptureSampleWrites!=16) return 4;
    {
        std::ifstream in(g_inputCapturePath);
        std::string line;
        for (unsigned i=0;i<16;++i) {
            if (!std::getline(in,line)) return 5;
            auto expected=sample;
            expected["writerPid"]=pid;
            expected["writerProcessCreation100ns"]=birth;
            expected["t"]=100+i*50;
            if (json::parse(line)!=expected) return 6;
        }
        if (std::getline(in,line)) return 7;
    }
    const json stop={{"kind","stop"},{"t",999}};
    inputCaptureAppend(stop);
    {
        std::ifstream in(g_inputCapturePath);
        std::string line,last;
        while (std::getline(in,line)) last=line;
        if (json::parse(last)!=json{{"kind","stop"},{"t",999},{"writerPid",pid},
            {"writerProcessCreation100ns",birth}}) return 8;
    }
    const auto root=g_inputCapturePath;
    const bool first=checkVisibleRows(root+L".short",{3329,3320,3322,3318,3330},pid,birth);
    const bool second=checkVisibleRows(root+L".long",
        {3331,3332,3322,3312,3335,3327,3311,3329,3331,3328,3340,3343,3330},pid,birth);
    const bool edges=checkVisibleRows(root+L".edges",{4095,4096,4097,4953,128,16385},pid,birth);
    if(!first||!second||!edges)return 9;
    if(!checkQueue(root,sample,birth))return 10;
    if(!checkRotation(root))return 11;
    if(!checkMaintenance(root))return 12;
    if(!checkClearQueue(root))return 13;
    if(!checkClearControls(root))return 14;
    if(!checkRestart(root))return 15;
    if(!checkRestartWindow(root))return 16;
    if(!checkCaptureEncoding(root+L".encoding",pid,birth))return 27;
    std::cout << json{{"writerPid",pid},{"writerProcessCreation100ns",birth}}.dump() << '\n';
}
