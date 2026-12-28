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
#include "windows_motion_processing.h"
#include "sensor_device_change.h"
#include "log_frequency_policy.h"
#include "log_jsonl_boundary.h"
#include "virtual_output_status.h"

namespace fspath = std::filesystem;
using json = nlohmann::json;
static std::mutex g_inputCaptureMx;
static std::atomic<bool> g_sensorDetailLogging{false};
static std::atomic<bool> g_oemInputCaptureOnly{false},g_inputCaptureReady{false},
    g_oemInputCaptureInitRequested{false},g_inputCaptureStop{false};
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
    g_oemInputCaptureOnly=true;
    g_oemInputCaptureInitRequested=true;
    const auto queued=inputCaptureQueueEvidenceForExport();
    g_oemInputCaptureOnly=false;
    g_oemInputCaptureInitRequested=false;
    g_inputCaptureReady=true;
    std::unique_lock<std::mutex> hold(g_inputCaptureMx);
    std::thread worker([]{inputCaptureDrainQueuedSamples();});
    const auto started=GetTickCount64();
    while(g_inputCaptureSampleQueuePending.load() && GetTickCount64()-started<3000)std::this_thread::yield();
    const auto detached=inputCaptureQueueEvidenceForExport();
    inputCaptureQueueSample(sample);
    const auto both=inputCaptureQueueEvidenceForExport();
    hold.unlock();
    worker.join();
    g_inputCaptureStop=true;
    const auto retired=inputCaptureQueueEvidenceForExport();
    g_inputCaptureStop=false;
    g_inputCaptureReady=false;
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
    if(retry().at("rotationStartsV1")!=json::array({4000,5000}))return false;
    probe.observeRotation(6000,true,false,5);
    if(retry().at("rotationRetryV1")!=json{{"firstFailureTickMs",6000},{"failedAttempts",1},
        {"sharingFailures",0},{"successStartTickMs",nullptr}})return false;
    if(retry().at("rotationStartsV1")!=json::array({4000,5000}))return false;
    probe.observeRotation(7000,true,true,0);
    probe.observeRotation(7000,true,true,0);
    if(retry().at("rotationStartsV1")!=json::array({7000,7000}))return false;
    probe.observeReset(false,false,0,7000);
    if(retry().contains("rotationStartsV1"))return false;
    probe.observeRotation(7000,true,true,0);
    if(retry().at("rotationStartsV1")!=json::array({7000}))return false;
    probe.beginClear(7000);
    probe.clearQueueApplied();
    if(retry().contains("rotationStartsV1") || retry().at("rotationV1").at("replaced")!=3)return false;
    TestRotation zeroStart;
    zeroStart.observeRotation(0,true,true,0);
    if(TestRotation::describe(zeroStart.snapshot(false,true),1).at("rotationStartsV1")!=json::array({0}))return false;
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
#include "neptune_gamepad.h"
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
        uint64_t tick{},power=7,rawGeneration=8;
        unsigned topology=9,identity=10;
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

struct InputCaptureGamepadSnapshot {
        bool live=true,connectedMask=false,readContextStable=true;
        unsigned neptuneRevision=22;
        uint64_t neptuneTick=0,neptuneRawGeneration=8;
        unsigned long long readStartedTick=0,readCompletedTick=0;
        unsigned long long readAttemptSequence=0,readPowerGeneration=1;
        unsigned readTopologyGeneration=71,readIdentityGeneration=72;
        std::string inputSource="neptune-hid";
        struct {bool observed=true;unsigned sequence=0; double gyro[3]{},accel[3]{};
            ymcc::neptune_input::ZeroTailBatch zeroTailBatch=ymcc::neptune_input::ZeroTailBatch::Unknown;} neptuneMotion;
};
#include "neptune-missing-selection.inc"
namespace selectionFixture {
    enum class YmccFamily { ValveSteamDeck };
    enum class PowerLifecycle { Ready };
    static struct { YmccFamily family=YmccFamily::ValveSteamDeck; } g_machineIdentity;
    static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
    static std::atomic<unsigned> g_hidResolveCacheGeneration{8},g_xinputTopologyEpoch{71},g_xinputSlotIdentityEpoch{72};
    static const InputCaptureGamepadSnapshot* t_commonFrameSource=nullptr;
#include "neptune-selection.inc"
}
static json controllerSampleFixture(bool controllerMotionRoute,bool deckMotionRoute,bool observed,unsigned sequence,
                                    const InputCaptureGamepadSnapshot* t_commonFrameSource=nullptr, const char* neptuneSelectionRefusal=nullptr){
    std::optional<ymcc::legion_motion::Sample> controllerMotion;
    if(observed){
        controllerMotion.emplace();
        controllerMotion->sequence=sequence;
        controllerMotion->capturedAt=9;
        controllerMotion->context={1,3};
        controllerMotion->source.captureEpoch=17;
        controllerMotion->source.physicalIdentity=deckMotionRoute?"neptune-hid":"fixture";
    }
    const unsigned long long capabilityPower=9007199254740993ULL; // not the selected report power
    const char* neptuneProcessorPath=sequence==1?"reused":"processed";
    const std::optional<int> controllerProcessed=observed?std::optional<int>(1):std::nullopt;
    const bool controllerMotionPair=observed;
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
    bool deckMotionRoute=true;
    unsigned long long g_inputCaptureBusTickGlobal=9007199254740992ULL;
    const unsigned long long capabilityPower=9007199254740993ULL;
    const long long frameStartedMs=100;
    long long g_inputCaptureDetailSampleLastMs=0;
#include "neptune-detail-window.inc"
    InputCaptureGamepadSnapshot frame;
    const InputCaptureGamepadSnapshot* t_commonFrameSource=&frame;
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
        {
            const auto tickCostEnabled=[](){return true;};
            const auto busWindowMs=1007LL;
            ++g_inputCaptureBusTickGlobal;
#include "cost-window.inc"
            --g_inputCaptureBusTickGlobal;
        }
        appendDomainLog("virtual","system-xinput-heartbeat",json::object());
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
    json gates=json::array(),decisions=json::array();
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
        const char* neptuneSelectionRefusal=nullptr;
        const char* neptuneProcessorPath=motionProcessorReady?"processed":"empty-result";
        controllerMotion->context={1,2};
        controllerMotion->neptuneRevision=22;
        controllerMotion->sequence=i;
        frame.readStartedTick=now-(i==1004?1:0);
        frame.readCompletedTick=now;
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
                    json gyroStatus = {
#include "neptune-admission.inc"
#include "neptune-status.inc"
                        {"sampleTickMs",statusTick},{"gyroSeq",0}};
#include "neptune-status-finish.inc"
                }
            }
#include "detail-decision.inc"
            if(statusAdmission)decisions.push_back(inputCaptureQueueEvidenceForExport());
            continue;
        }
        constexpr std::uint64_t statusAdmission=0; // Non-cadence status probes have no predecessor.
        if(i==0||i+1==count){
            const auto statusTick=GetTickCount64();
            json gyroStatus = {
#include "neptune-status.inc"
                {"sampleTickMs",statusTick},{"gyroSeq",0}};
#include "neptune-status-finish.inc"
        }
        if(i==0 && pending){
            controllerMotion.reset();
            motionProcessorReady=false;
            neptuneProcessorPath="no-snapshot";
            const auto statusTick=GetTickCount64();
            std::ofstream omitted("missing-selections.jsonl");
            auto emit=[&]{
                selectionFixture::t_commonFrameSource=t_commonFrameSource;
                if(selectionFixture::neptuneMotionSnapshot(now,neptuneSelectionRefusal))throw std::logic_error("unexpected selection");
                constexpr long long prior[]{0,51,50,49,100,101,1};
                g_inputCaptureDetailSampleLastMs=prior[g_inputCaptureBusTickGlobal-9007199254740992ULL];
                ++g_inputCaptureBusTickGlobal;
                omitted<<controllerSampleFixture(true,true,false,0,t_commonFrameSource,neptuneSelectionRefusal).dump()<<'\n';
                json gyroStatus = {
#include "neptune-status.inc"
                    {"sampleTickMs",statusTick},{"motionEnabled",true},{"hostAlive",true}};
#include "neptune-status-finish.inc"
            };
            t_commonFrameSource=nullptr;emit();
            t_commonFrameSource=&frame;frame.live=false;emit();
            frame.live=true;frame.readContextStable=false;emit();
            frame.readContextStable=true;frame.neptuneRevision=0;emit();
            frame.neptuneRevision=22;frame.inputSource="other";emit();
            frame.inputSource="neptune-hid";frame.neptuneMotion.observed=false;
            frame.neptuneTick=now;frame.neptuneMotion.sequence=0;
            frame.neptuneMotion.zeroTailBatch=ymcc::neptune_input::ZeroTailBatch::EarlierMotionInvalid;
            emit();
            frame.neptuneMotion.observed=true;frame.neptuneTick=123;frame.neptuneMotion.sequence=4294967295u;
            ymcc::neptune_source::publishedRevision=0;
            emit();
            // Same frame throughout: the deadline precedes the one publication load.
            const auto refused=[&](ULONGLONG at,std::string_view expected){
                return !selectionFixture::neptuneMotionSnapshot(at,neptuneSelectionRefusal) &&
                    neptuneSelectionRefusal && std::string_view(neptuneSelectionRefusal)==expected;
            };
            if(!refused(122,"report-future") || !refused(174,"report-expired") ||
               !refused(173,"report-unpublished"))return 94;
            frame.neptuneTick=0;
            if(!refused(173,"report-zero-tick"))return 95;
            frame.neptuneTick=123;
            ymcc::neptune_source::publishedRevision=23;
            if(!refused(173,"report-revision"))return 96;
            ymcc::neptune_source::publishedRevision=22;
            if(!selectionFixture::neptuneMotionSnapshot(173,neptuneSelectionRefusal)||neptuneSelectionRefusal)return 92;
            ++frame.readIdentityGeneration;
            if(selectionFixture::neptuneMotionSnapshot(173,neptuneSelectionRefusal)||
               !neptuneSelectionRefusal||std::string_view(neptuneSelectionRefusal)!="identity")return 93;
            ymcc::neptune_source::publishedRevision=0;
            selectionFixture::t_commonFrameSource=nullptr;
        }
    }
    if(gateCycle){
        gates.push_back(inputCaptureQueueEvidenceForExport());
        if(g_gyroStatusLastTick!=now+1000+1004*250ull)return 46;
        if(g_domainLogStreams[3].evidenceSnapshot().appendCalls!=(gyroOff?0u:2u))return 62;
        g_inputCaptureLog.close();
        g_domainLogStreams[3].close();
        // Isolated final probe after all original gate-cycle observations.
        g_domainLogEnabled[1].store(false);
        const auto statusAdmission=g_inputCaptureDrainEvidence.noteGyroStatusDue(true);
#include "detail-decision.inc"
        decisions.push_back(inputCaptureQueueEvidenceForExport());
        std::ofstream("detail-decisions.json")<<decisions.dump();
        {
            ymcc::logging::CaptureDrainEvidence history;
            const auto limit=ymcc::logging::CaptureDrainEvidence::limit;
            if(history.priorDetailDecision(2) || history.priorDeckFrameQuiet(2))return 120;
            history.noteDeckFrameQuiet(1);
            if(!history.priorDeckFrameQuiet(2) || history.priorDeckFrameQuiet(1) ||
               history.priorDeckFrameQuiet(3))return 160;
            history.noteDeckFrameQuiet(limit-1);
            if(history.priorDeckFrameQuiet(limit))return 161;
            history.noteDetailDecision(1,true,false);
            if(history.priorDetailDecision(1)||history.priorDetailDecision(3)||
               !history.priorDetailDecision(2)||std::string_view(history.priorDetailDecision(2))!="window-closed")return 121;
            history.noteDetailDecision(2,false,false);
            if(!history.priorDetailDecision(3)||std::string_view(history.priorDetailDecision(3))!="gate-off")return 122;
            history.noteDetailDecision(limit-1,true,true);
            if(history.priorDetailDecision(limit))return 123;
            const auto exitProbe=[](bool deckMotionRoute,std::uint64_t statusAdmission){
                static ymcc::logging::CaptureDrainEvidence exitHistory;
#define g_inputCaptureDrainEvidence exitHistory
                json gyroStatus=json::object();
#include "neptune-prior.inc"
#undef g_inputCaptureDrainEvidence
                exitHistory.noteDetailDecision(statusAdmission,true,statusAdmission==1);
                if(deckMotionRoute && statusAdmission==1)exitHistory.noteDeckFrameQuiet(statusAdmission);
                return gyroStatus;
            };
            if(!exitProbe(true,1).empty())return 150;
            const auto exitRow=exitProbe(false,2);
            if(exitRow.at("priorDeckExitV1")!=true || exitRow.at("priorDeckFrameQuietV1")!=1 ||
               exitRow.at("priorDetailDecisionV1")!=json::array({1,"build"}) ||
               exitRow.at("priorDetailProgressV1")!=json::array({1,false,"unobserved"}))return 151;
            if(!exitProbe(false,3).empty() || exitProbe(true,4).contains("priorDeckExitV1") ||
               !exitProbe(false,6).empty())return 152;
            exitProbe(true,7);
            const auto closedExit=exitProbe(false,8);
            if(closedExit.contains("priorDeckFrameQuietV1") || closedExit.at("priorDetailDecisionV1")!=json::array({7,"window-closed"}) ||
               closedExit.contains("priorDetailProgressV1"))return 153;
        }
        // Separate probe after the original controls. Script only the sample payload.
        json queueSteps=json::array();
        const auto probe=[&](std::uint64_t statusAdmission){
#include "detail-decision.inc"
            queueSteps.push_back(inputCaptureQueueEvidenceForExport());
            if(wantFullSample){
                json rec={{"kind","sample"},{"t",now},{"busTick",++g_inputCaptureBusTickGlobal}};
#include "detail-queued.inc"
            }
            queueSteps.push_back(inputCaptureQueueEvidenceForExport());
        };
        g_domainLogEnabled[1].store(true);
        g_inputCaptureDetailSampleLastMs=0;
        probe(g_inputCaptureDrainEvidence.noteGyroStatusDue(true));
        probe(g_inputCaptureDrainEvidence.noteGyroStatusDue(true));
        g_inputCaptureDetailSampleLastMs=0;
        probe(0);
        std::ofstream("detail-queued.json")<<queueSteps.dump();
        g_inputCapturePath=(fspath::current_path()/L"detail-retained.jsonl").wstring();
        g_inputCaptureBytes=0;
        inputCaptureDrainQueuedSamples();
        g_inputCaptureLog.close();
        std::ofstream("detail-drained.json")<<inputCaptureQueueEvidenceForExport().dump();
        json appendCases=json::array(),progressCases=json::array();
        const auto observeProgress=[&](std::uint64_t ordinal){
            const auto value=g_inputCaptureDrainEvidence.detailProgress(ordinal);
            progressCases.push_back(json::array({ordinal,value.queueReturned,value.append}));
        };
        observeProgress(4);
        observeProgress(5);
        const auto tryDrain=[&](const std::wstring& path){
            g_inputCapturePath=path;
            g_inputCaptureDetailSampleLastMs=0;
            probe(g_inputCaptureDrainEvidence.noteGyroStatusDue(true));
            inputCaptureDrainQueuedSamples();
            appendCases.push_back(inputCaptureQueueEvidenceForExport());
            observeProgress(appendCases.size()+5);
        };
        tryDrain(L"");
        tryDrain((fspath::current_path()/L"missing"/L"detail.jsonl").wstring());
        tryDrain((fspath::current_path()/L"recovered-detail.jsonl").wstring());
        g_inputCaptureLog.close();
        std::ofstream("detail-append.json")<<appendCases.dump();
        observeProgress(7);
        std::ofstream("detail-progress.json")<<progressCases.dump();
        // Independent batch lifetime controls, no filesystem manipulation.
        using Evidence=ymcc::logging::CaptureDrainEvidence;
        using Result=ymcc::logging::CaptureAppendResult;
        Evidence evidence;
        Evidence::Batch older,newer;
        older.start(evidence,1,0);newer.start(evidence,1,0);
        auto marked=[](unsigned n){return json{{"kind","sample"},{"detailAdmissionV1",n}};};
        older.beginRow(marked(1));newer.beginRow(marked(2));
        newer.finishRow(Result::Flush);older.finishRow(Result::Accepted);
        if(evidence.detailProgress(2).queueReturned ||
           std::string_view(evidence.detailProgress(2).append)!="stream-flush" ||
           std::string_view(evidence.detailProgress(1).append)!="unobserved")return 124;
        if(evidence.snapshot().detailAppend!=((2ULL<<3)|static_cast<unsigned>(Result::Flush)))return 112;
        // Even a duplicate ordinal cannot revise a published terminal stage.
        {Evidence::Batch duplicate;duplicate.start(evidence,1,0);
         duplicate.beginRow(marked(2));duplicate.finishRow(Result::Accepted);}
        if(evidence.snapshot().detailAppend!=((2ULL<<3)|static_cast<unsigned>(Result::Flush)) ||
           std::string_view(evidence.detailProgress(2).append)!="stream-flush")return 125;
        {Evidence::Batch failed;failed.start(evidence,1,0);failed.beginRow(marked(3));}
        if(evidence.snapshot().detailAppend!=((3ULL<<3)|static_cast<unsigned>(Result::Threw)))return 113;
        {Evidence::Batch clear;clear.start(evidence,2,0);clear.beginRow(marked(4));clear.stopAfterClear();}
        if(evidence.snapshot().detailAppend!=((4ULL<<3)|static_cast<unsigned>(Result::NotAttempted)))return 114;
        // Exercise actual writer-locked append ordering; deliberately finish a
        // smaller ordinal later. A failed replacement must not advance either.
        g_inputCapturePath=(fspath::current_path()/L"detail-order.jsonl").wstring();
        g_inputCaptureLog.clear();
        g_inputCaptureBytes=0;
        const auto accepted=[&](unsigned n){
            Evidence::Batch batch;batch.start(evidence,1,0);
            auto row=marked(n);
            row["t"]=GetTickCount64();row["busTick"]=n;
            batch.beginRow(row);
            const auto result=inputCaptureAppendOwned(std::move(row),&batch);
            batch.finishRow(result);
            return result==Result::Accepted;
        };
        const auto order=[&]{
            return inputCaptureIoEvidenceForExport().value("detailRotationOrderV1",json::array());
        };
        g_inputCaptureLogFailureEvidence.observeReset(false,false,0,1);
        if(!accepted(9)||!accepted(8))return 131;
        const auto unrotated=[&]{
            return inputCaptureIoEvidenceForExport().value("detailUnrotatedV1",json::array());
        };
        if(unrotated()!=json::array({9,8}))return 141;
        g_inputCaptureLogFailureEvidence.observeRotation(2,true,false,32);
        if(!order().empty()||unrotated()!=json::array({9,8}))return 132;
        g_inputCaptureLogFailureEvidence.observeRotation(3,true,true,0);
        if(order()!=json::array({json::array({9,1}),json::array({8,1})}))return 133;
        if(!unrotated().empty()||!accepted(10)||unrotated()!=json::array({10}))return 134;
        g_inputCaptureLogFailureEvidence.observeRotation(3,true,true,0);
        if(order()!=json::array({json::array({9,2}),json::array({8,2}),json::array({10,1})}))return 135;
        for(unsigned n=11;n<=43;++n)if(!accepted(n))return 136;
        g_inputCaptureLogFailureEvidence.observeRotation(4,true,true,0);
        const auto bounded=order();
        if(bounded.size()!=32||bounded.front()!=json::array({12,1})||bounded.back()!=json::array({43,1}))return 137;
        g_inputCaptureLogFailureEvidence.clearQueueApplied();
        if(!order().empty()||!unrotated().empty())return 138;
        g_inputCaptureLog.close();
        // Also exercise the real size guard, close, MoveFileEx and reopen.
        g_inputCaptureLog.clear();
        g_inputCapturePath=(fspath::current_path()/L"detail-physical.jsonl").wstring();
        g_inputCaptureBytes=0;
        g_inputCaptureLogFailureEvidence.observeReset(true,true,0,GetTickCount64());
        const auto fill=[]{
            const json pad={{"kind","rotation-padding"},{"padding",std::string(64*1024,'x')}};
            for(unsigned i=0;i<81&&g_inputCaptureBytes<=kLogMaxBytes;++i)inputCaptureAppend(pad);
            return g_inputCaptureBytes>kLogMaxBytes;
        };
        if(!accepted(45)||!fill()||!accepted(46)||!fill()||!accepted(47))return 139;
        if(order()!=json::array({json::array({45,2}),json::array({46,1})}))return 140;
        if(unrotated()!=json::array({47}))return 142;
        std::ofstream("detail-physical.json")<<inputCaptureIoEvidenceForExport().dump();
        g_inputCaptureLog.close();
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

// Synthetic shape from a retained Deck burst. Repeated reports at four
// different ages, with explicit drain barriers inside two same-age runs.
// This is a packing control, not a reconstruction of device read timing.
static int neptuneBurstFixture() {
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    const auto emit=[](unsigned age,unsigned count) {
        const ymcc::logging::NeptuneCapture offer{100+age,1,2,100,age,22,0,{1,-0.0,3,0,4,5}};
        for(unsigned i=0;i<count;++i)inputCaptureQueueNeptune(offer);
    };
    emit(0,116);emit(15,250);inputCaptureDrainQueuedSamples();
    emit(15,255);emit(31,1);inputCaptureDrainQueuedSamples();
    emit(31,277);emit(46,1);inputCaptureDrainQueuedSamples();
    g_inputCaptureLog.close();
    std::ofstream result("burst.json");
    result<<inputCaptureQueueEvidenceForExport().dump();
    result.close();
    return result.fail() || g_inputCaptureLog.fail()?125:0;
}

// Hold the offer constant and vary only the queue detach boundary.
// Deliberately synthetic clocks: this is not a replay of device timing.
static int neptuneDrainBoundaryFixture(unsigned interval) {
    g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
    const ymcc::logging::NeptuneCapture offer{100,1,2,100,0,22,7,{1,-0.0,3,0,4,5}};
    for(unsigned i=1;i<=109;++i){
        inputCaptureQueueNeptune(offer);
        if(i%interval==0 || i==109)inputCaptureDrainQueuedSamples();
    }
    g_inputCaptureLog.close();
    std::ofstream out("boundary.json");
    out<<inputCaptureQueueEvidenceForExport().dump();
    out.close();
    return out.fail()||g_inputCaptureLog.fail()?143:0;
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
    const bool deckMotionRoute=true,live=false,hcMatrixAdmitted=false;
    sensorMeta={true,true,"sensorapi","sensorapi"};
    for(unsigned i=0;i<=128;++i){
        const ULONGLONG now=5000ull+i*50ull;
        json rec={{"kind","sample"},{"t",now},{"busTick",i},{"connected",false},{"inputSource","none"}};
#include "deck-context-sample.inc"
        if(evict && i==0){
            rec["connected"]=true;
            rec["inputSource"]="neptune-hid";
            rec["busTick"]=9007199254740993ULL;
        }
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

namespace ageFixture {
struct Part {uint64_t receipt=8500,sequence=1,timestamp100ns=2;};
struct WindowsSensorView {Part parts[2];ymcc::windows_motion::Stamp submission;};
static ymcc::sensors::processing::Owner g_windowsProcessingOwner;
static unsigned clocks=0,calls=0;
static uint64_t GetTickCount64(){return 10000ULL+clocks++;}
static void* g_gm=nullptr;
static auto g_gmProcess=+[](void*,float,float,float,float,float,float,float){++calls;};
static bool inputCaptureWindowsProcessingFrameCurrent(const WindowsSensorView&){return true;}
static void inputCaptureWindowsProcessingRetire(){throw std::runtime_error("unexpected retirement");}
#include "windows-age-process.inc"
static int run(){
    auto& id=g_windowsProcessingOwner.identity;
    id.recipe.deviceClass="HandheldCompanion.Devices.XboxROGAllyX";
    id.metadata.gyroApi=id.metadata.accelApi="winrt";
    for(unsigned i=0;i<6;++i){
        WindowsSensorView view{};
        if(i==1||i==3||i==4)view.parts[0].receipt=8499;
        if(i==2)view.parts[1].receipt=8499;
        id.privateSource=i==3;
        id.metadata.accelApi=i==4?"other":"winrt";
        clocks=calls=0;
        std::optional<std::pair<uint64_t,bool>> windowsAgeGate;
        const bool processed=inputCaptureWindowsProcessingProcess(view,1,2,3,4,5,6,i==5?-1.f:0.008f,&windowsAgeGate);
        const bool expected=i==0||i==3||i==4;
        if(processed!=expected||calls!=unsigned(expected)||clocks!=(i==5?0u:expected?2u:1u))return 65;
        const json status={
#include "windows-age-field.inc"
        };
        std::cout<<status.dump()<<'\n';
    }
    return 0;
}
}
namespace resumeFixture {
enum class SensorThreadRequest { Resume };
static unsigned scenario=0;
static std::string trace;
struct Power {
    char marker;
    bool current() const {trace+=marker;return scenario!=(marker=='P'?4u:5u);}
};
struct Scope {Power* publicPower;Power* sleepRepairPower;unsigned retryOf;};
struct Ticket {Scope scope;unsigned id=2;SensorThreadRequest request=SensorThreadRequest::Resume;};
static std::mutex g_sensorThreadMx;
static bool inputCaptureSensorResumeScopeCurrent(const Scope&){trace+='S';return scenario!=0;}
static Power primary{'P'},repair{'H'};
static struct Active {
    Power* load(std::memory_order) const {
        const bool after=trace.find('R')!=std::string::npos;
        trace+='O';return scenario==(after?6u:1u)?nullptr:&primary;
    }
} g_sensorActivePower;
static struct Mailbox {
    bool stopRequested() const {trace+='T';return scenario==2;}
    unsigned latestTicketId() const {trace+='L';return scenario==3?3:2;}
} g_sensorThreadMailbox;
static struct Suspended {
    void store(bool value,std::memory_order){trace+=value?'!':'W';}
    bool load(std::memory_order) const {trace+='A';return scenario==7;}
} g_inputCaptureSensorsSuspended;
static void inputCaptureResubscribeWinRtSensorsImpl(Power*,Power*){
    trace+='R';
    if(scenario==10)throw std::runtime_error("fixture");
    if(scenario==11)throw 1;
}
static int run(){
    for(scenario=0;scenario<12;++scenario){
        trace.clear();
        Ticket item{{&primary,scenario==9?nullptr:&repair,scenario==3||scenario==9?1u:0u}};
        const auto ticket=&item;
#include "resume-gate.inc"
        json detail={
#include "resume-field.inc"
            ,{"success",success},{"trace",trace}};
        std::cout<<detail.dump()<<'\n';
    }
    return 0;
}
}
namespace hintFixture {
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes) noexcept {
    if(bytes!=sizeof(*out))return 0;
    *out={};out->generation=7;out->publicationRevision=1;
    out->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return 1;
}
static int run(){
    ymcc::sensors::device_change::Hint g_windowsSensorDeviceChange;
    ymcc::sleeppower::RevocationMirrors g_sharedPowerRevocations;
    ymcc::sensors::inventory::Ticket scope{};
    scope.power=7;scope.binding.bindingGeneration=73;
    scope.binding.activeBinding=std::make_shared<std::atomic<std::uint64_t>>(73);
    unsigned wakes=0;
    const auto wake=[&]{return ++wakes!=2;};
    const auto appendDomainLog=[](const char* domain,const char* event,const json& row){
        if(std::string_view(domain)=="gyro"&&std::string_view(event)=="windows-sensor-device-change")
            std::cout<<row.dump()<<'\n';
    };
    const auto note=[&](std::uint64_t now){
#include "device-hint.inc"
    };
    auto& h=g_windowsSensorDeviceChange;
    note(1000);note(1200);
    if(wakes!=1||h.claim(scope,1249))return 70;
    auto first=h.claim(scope,1250);
    if(!first||first->serial!=1)return 71;
    note(1300);
    if(wakes!=2||h.claim(scope,3249))return 72;
    h.reset();note(1400);
    auto third=h.claim(scope,3250);
    if(!third||third->serial!=3||wakes!=3)return 73;
    if(h.note({},4000,&readSharedSystemPower,g_sharedPowerRevocations))return 74;
    return 0;
}
}
int wmain(int argc, wchar_t** argv) {
    if(argc==3 && std::wstring_view(argv[1])==L"--neptune"){
        const std::wstring_view scenario(argv[2]);
        if(scenario==L"deck-clear-history"){
            maintenanceRoot=fspath::current_path().wstring();
            g_inputCapturePath=(fspath::current_path()/L"missing"/L"capture.jsonl").wstring();
            const json row={{"kind","sample"},{"inputSource","neptune-hid"},
                            {"connected",true},{"t",GetTickCount64()},{"busTick",4ULL}};
            const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
            json history=json::array();
            const auto take=[&]{
                history.push_back(inputCaptureIoEvidenceForExport());
                const auto tick=history.back().at("snapshotTickMs").get<uint64_t>();
                for(unsigned n=0;n<100 && GetTickCount64()<=tick;++n)Sleep(1);
            };
            if(!clearFixture(permit).at("ok").get<bool>())return 113;
            take();
            inputCaptureAppend(row);take();
            inputCaptureAppend({{"kind","other"}});
            if(!clearFixture(permit).at("ok").get<bool>())return 114;
            take();
            inputCaptureAppend(row);take();
            if(clearFixture(json::object()).at("ok").get<bool>())return 115;
            take();
            std::cout<<history.dump();
            return 0;
        }
        if(scenario==L"deck-fault-history"){
            g_inputCapturePath=(fspath::current_path()/L"missing"/L"capture.jsonl").wstring();
            const json row={{"kind","sample"},{"inputSource","neptune-hid"},
                            {"connected",true},{"t",GetTickCount64()},{"busTick",9ULL}};
            json history=json::array();
            const auto take=[&]{
                history.push_back(inputCaptureIoEvidenceForExport());
                const auto tick=history.back().at("snapshotTickMs").get<uint64_t>();
                for(unsigned n=0;n<100 && GetTickCount64()<=tick;++n)Sleep(1);
            };
            inputCaptureAppend(row);take();
            take();
            inputCaptureAppend({{"kind","other"}});take();
            inputCaptureAppend(row);take();
            std::cout<<history.dump();
            return 0;
        }
        if(scenario==L"deck-fault-one" || scenario==L"deck-fault-two" || scenario==L"deck-fault-separate"){
            const auto path=fspath::current_path()/L"input-capture.jsonl";
            if(fspath::exists(path))return 111;
            {std::ofstream seed(path,std::ios::binary);seed<<std::string(kLogMaxBytes,'x')<<"\n";}
            g_inputCapturePath=path.wstring();
            g_inputCaptureBytes=fspath::file_size(path);
            HANDLE held=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,
                                    OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 112;
            // Deliberately repeat identical sample keys. Only the batch row can disambiguate.
            const json row={{"kind","sample"},{"inputSource","neptune-hid"},
                            {"connected",true},{"t",GetTickCount64()},{"busTick",9ULL}};
            inputCaptureQueueSample(row);
            if(scenario==L"deck-fault-separate")inputCaptureDrainQueuedSamples();
            if(scenario!=L"deck-fault-one")inputCaptureQueueSample(row);
            inputCaptureDrainQueuedSamples();
            CloseHandle(held);
            const auto io=inputCaptureIoEvidenceForExport();
            std::cout<<json{{"inputCaptureLogFailureEvidence",io},
                            {"inputCaptureQueueEvidence",inputCaptureQueueEvidenceForExport()}}.dump();
            return 0;
        }
        if(scenario==L"deck-fault-batch"){
            const auto root=fspath::current_path();
            maintenanceRoot=root.wstring();
            const auto sample=[](uint64_t bus){
                return json{{"kind","sample"},{"inputSource","neptune-hid"},
                            {"connected",true},{"t",GetTickCount64()},{"busTick",bus}};
            };
            json views=json::array();
            const auto save=[&]{
                const auto io=inputCaptureIoEvidenceForExport();
                views.push_back({{"inputCaptureLogFailureEvidence",io},
                                 {"inputCaptureQueueEvidence",inputCaptureQueueEvidenceForExport()}});
            };
            resetFixture();
            // Force an old batch across reset. No concurrent product lifecycle owners.
            {
                auto row=sample(11);
                ymcc::logging::CaptureDrainEvidence::Batch old;
                {
                    std::lock_guard<std::mutex> lock(g_inputCaptureSampleQueueMx);
                    old.start(g_inputCaptureDrainEvidence,1,0);
                }
                resetFixture();
                g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
                old.beginRow();
                const auto result=inputCaptureAppendOwned(std::move(row),&old);
                old.finishRow(result);
                if(result!=ymcc::logging::CaptureAppendResult::OpenOrTail)return 110;
            }
            save();
            inputCaptureQueueSample(sample(12));inputCaptureDrainQueuedSamples();save();
            resetQueueOnlyFixture();
            inputCaptureQueueSample(sample(13));inputCaptureDrainQueuedSamples();save();
            resetFixture();save();
            inputCaptureAppend(sample(14));
            g_inputCaptureLog.setstate(std::ios::badbit);
            inputCaptureAppend(sample(15));save();
            std::cout<<views.dump();
            return 0;
        }
        if(scenario==L"queue-file-reset"){
            maintenanceRoot=fspath::current_path().wstring();
            json snapshots=json::array();
            const auto save=[&]{
                if(!snapshots.empty()){
                    const auto prior=snapshots.back().at("inputCaptureQueueEvidence").at("snapshotTickMs").get<ULONGLONG>();
                    for(unsigned tries=0;tries<100 && GetTickCount64()<=prior;++tries)Sleep(1);
                }
                const auto io=inputCaptureIoEvidenceForExport();
                snapshots.push_back({{"inputCaptureLogFailureEvidence",io},
                                     {"inputCaptureQueueEvidence",inputCaptureQueueEvidenceForExport()}});
            };
            resetFixture();save();
            resetQueueOnlyFixture();save();
            HANDLE held=CreateFileW(g_inputCapturePath.c_str(),GENERIC_READ,FILE_SHARE_READ,
                                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 109;
            resetFixture();save();
            CloseHandle(held);
            resetFixture();save();
            std::cout<<snapshots.dump();
            return 0;
        }
        if(scenario==L"queue-reset-drain"){
            maintenanceRoot=fspath::current_path().wstring();
            resetFixture();
            json snapshots=json::array();
            // Keep real queue snapshot clocks. Only the fixture waits, never the writer.
            const auto save=[&]{
                if(!snapshots.empty()){
                    const auto prior=snapshots.back().at("snapshotTickMs").get<ULONGLONG>();
                    for(unsigned tries=0;tries<100 && GetTickCount64()<=prior;++tries)Sleep(1);
                }
                snapshots.push_back(inputCaptureQueueEvidenceForExport());
            };
            save();
            inputCaptureQueueSample({{"kind","sample"},{"inputSource","neptune-hid"},{"connected",true},
                                     {"t",1ULL},{"busTick",7ULL}});
            // Force a detached drain to wait on the existing writer mutex.
            // Exercise the queue boundary only, not concurrent lifecycle owners.
            std::unique_lock<std::mutex> hold(g_inputCaptureMx);
            std::thread worker([]{inputCaptureDrainQueuedSamples();});
            const auto started=GetTickCount64();
            while(g_inputCaptureSampleQueuePending.load() && GetTickCount64()-started<3000)
                std::this_thread::yield();
            const bool detached=!g_inputCaptureSampleQueuePending.load();
            if(detached){
                inputCaptureQueueSample({{"kind","sample"},{"busTick",8ULL}});
                resetQueueOnlyFixture();
                save();
            }
            hold.unlock();
            worker.join();
            if(!detached)return 107;
            save();
            g_inputCaptureLog.close();
            std::ifstream file(g_inputCapturePath,std::ios::binary);
            std::string row;
            if(!std::getline(file,row)||json::parse(row).at("busTick")!=7||std::getline(file,row))return 108;
            file.close();
            resetFixture();
            save();
            std::cout<<snapshots.dump();
            return 0;
        }
        if(scenario==L"deck-reset-order"){
            const auto root=fspath::current_path();
            maintenanceRoot=root.wstring();
            const auto active=root/L"input-capture.jsonl",previous=root/L"input-capture.jsonl.prev";
            if(fspath::exists(active)||fspath::exists(previous))return 101;
            const auto sample=[](uint64_t bus){
                inputCaptureQueueSample({{"kind","sample"},{"inputSource","neptune-hid"},
                    {"connected",true},{"t",GetTickCount64()},{"busTick",bus}});
                inputCaptureDrainQueuedSamples();
            };
            json views=json::array();
            const auto save=[&]{views.push_back(inputCaptureIoEvidenceForExport());};
            g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
            sample(1);
            {
                std::ofstream seed(active,std::ios::binary);
                const std::string pad="{\"pad\":\""+std::string(8192-11,'x')+"\"}\n";
                for(size_t n=0;n<kLogMaxBytes/pad.size();++n)seed<<pad;
                seed<<"{}\n";
            }
            g_inputCapturePath=active.wstring();
            g_inputCaptureBytes=fspath::file_size(active);
            HANDLE held=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 102;
            sample(2);
            g_inputCaptureLog.close();
            save();
            resetFixture();
            save();
            CloseHandle(held);
            if(!fspath::exists(active)||fspath::exists(previous))return 103;
            fspath::copy_file(active,L"before.jsonl");
            resetFixture();
            save();
            if(!fspath::exists(previous)||fspath::file_size(active)!=0)return 104;
            g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
            sample(3);
            save();
            const json key={{"kind","sample"},{"inputSource","neptune-hid"},{"connected",true},
                            {"t",0ULL},{"busTick",0ULL}};
            ymcc::logging::CaptureLogFailureEvidence probe;
            const auto order=[&]{return ymcc::logging::CaptureLogFailureEvidence::describe(
                probe.snapshot(false,true),1).at("deckResetOrderV1");};
            probe.observeRotation(1,true,false,32,&key);
            probe.observe(ymcc::logging::CaptureLogFailureStage::Write,1001,&key);
            probe.observeReset(true,true,0,1001);
            if(order().at("appendBeforeReset")!=true||order().at("rotationBeforeReset")!=true)return 105;
            probe.observeRotation(1001,true,false,32,&key);
            probe.observe(ymcc::logging::CaptureLogFailureStage::Write,1001,&key);
            if(order().at("appendBeforeReset")!=false||order().at("rotationBeforeReset")!=false)return 106;
            std::cout<<views.dump();
            return 0;
        }
        if(scenario==L"deck-clear-fence"){
            const auto root=fspath::current_path();
            maintenanceRoot=root.wstring();
            const auto active=root/L"input-capture.jsonl",previous=root/L"input-capture.jsonl.prev";
            if(fspath::exists(active)||fspath::exists(previous))return 93;
            const json permit={{"powerScope",json::array({7,2,11})},{"powerPublicationRevision",13}};
            const auto sample=[](uint64_t bus){
                inputCaptureQueueSample({{"kind","sample"},{"inputSource","neptune-hid"},
                    {"connected",true},{"t",GetTickCount64()},{"busTick",bus}});
                inputCaptureDrainQueuedSamples();
            };
            const auto waitDue=[]{
                const auto start=GetTickCount64();
                while(!g_inputCaptureLogFailureEvidence.rotationDue(GetTickCount64())){
                    if(GetTickCount64()-start>3000)return false;
                    Sleep(10);
                }
                return true;
            };
            g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
            sample(1);
            {std::ofstream seed(active,std::ios::binary);seed<<std::string(kLogMaxBytes,'x')<<"\n";}
            g_inputCapturePath=active.wstring();
            g_inputCaptureBytes=fspath::file_size(active);
            HANDLE held=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 94;
            json views=json::array();
            const auto save=[&]{views.push_back(inputCaptureIoEvidenceForExport());};
            sample(2);save();
            if(!waitDue()){CloseHandle(held);return 95;}
            sample(3);save();
            const auto denied=clearFixture(permit);
            CloseHandle(held);
            if(denied.at("ok")!=false||!fspath::exists(active))return 96;
            save();
            if(!waitDue())return 97;
            sample(4);save();
            if(!fspath::exists(previous)||!clearFixture(permit).at("ok").get<bool>()||
               fspath::exists(previous)||fspath::exists(active))return 98;
            save();
            g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
            sample(5);save();
            {std::ofstream seed(active,std::ios::binary);seed<<std::string(kLogMaxBytes,'x')<<"\n";}
            g_inputCapturePath=active.wstring();
            g_inputCaptureBytes=fspath::file_size(active);
            held=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                             nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 99;
            const auto again=clearFixture(permit);
            if(again.at("ok")!=false){CloseHandle(held);return 100;}
            save();
            sample(6);save();
            CloseHandle(held);
            g_inputCaptureLog.close();
            std::cout<<views.dump();
            return 0;
        }
        if(scenario==L"deck-rotation-retention"){
            const auto active=fspath::current_path()/L"input-capture.jsonl";
            const auto previous=fspath::current_path()/L"input-capture.jsonl.prev";
            if(fspath::exists(active)||fspath::exists(previous))return 85;
            {
                std::ofstream seed(active,std::ios::binary);
                const std::string pad="{\"pad\":\""+std::string(8192-11,'x')+"\"}\n";
                for(size_t n=0;n<kLogMaxBytes/pad.size();++n)seed<<pad;
                seed<<"{}\n";
            }
            g_inputCapturePath=active.wstring();
            g_inputCaptureBytes=fspath::file_size(active);
            if(g_inputCaptureBytes<=kLogMaxBytes)return 86;
            const auto sample=[](uint64_t bus){
                inputCaptureQueueSample({{"kind","sample"},{"inputSource","neptune-hid"},
                    {"connected",true},{"t",GetTickCount64()},{"busTick",bus}});
                inputCaptureDrainQueuedSamples();
            };
            HANDLE held=CreateFileW(active.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
            if(held==INVALID_HANDLE_VALUE)return 87;
            sample(9007199254740993ULL);
            const auto blocked=inputCaptureIoEvidenceForExport();
            CloseHandle(held);
            if(!inputCaptureFlushLockedForExport())return 88;
            fspath::copy_file(active,L"blocked.jsonl");
            const auto tick=blocked.at("rotationV1").at("lastFailure").at("tickMs").get<ULONGLONG>();
            const auto elapsed=GetTickCount64()-tick;
            if(elapsed<1000)Sleep(static_cast<DWORD>(1001-elapsed));
            sample(9007199254740994ULL);
            if(!inputCaptureFlushLockedForExport())return 89;
            const auto recovered=inputCaptureIoEvidenceForExport();
            g_inputCaptureLog.close();
            if(!fspath::exists(previous))return 90;
            const json key={{"kind","sample"},{"inputSource","neptune-hid"},{"connected",true},
                            {"t",0ULL},{"busTick",0ULL}};
            ymcc::logging::CaptureLogFailureEvidence probe;
            const auto view=[&]{return ymcc::logging::CaptureLogFailureEvidence::describe(probe.snapshot(false,true),1);};
            probe.observeRotation(1,false,false,0,&key);
            if(!view().contains("lastRotationDeckSampleV1"))return 91;
            probe.observeRotation(1001,true,false,32);
            if(view().contains("lastRotationDeckSampleV1"))return 92;
            std::cout<<json::array({blocked,recovered}).dump();
            return 0;
        }
        if(scenario==L"deck-append-fault"){
            const auto root=fspath::current_path();
            const json marker={{"kind","controller-motion-owner"}};
            const auto sample=[](uint64_t bus){
                inputCaptureQueueSample({{"kind","sample"},{"inputSource","neptune-hid"},
                    {"connected",true},{"t",1ULL},{"busTick",bus}});
                inputCaptureDrainQueuedSamples();
            };
            json evidence=json::array();
            g_inputCapturePath=(root/L"missing"/L"capture.jsonl").wstring();
            sample(0);
            evidence.push_back(inputCaptureIoEvidenceForExport());
            g_inputCapturePath=(root/L"capture.jsonl").wstring();
            inputCaptureAppend(marker);
            g_inputCaptureLog.setstate(std::ios::badbit);
            sample(1);
            evidence.push_back(inputCaptureIoEvidenceForExport());
            for(bool failWrite:{true,false}){
                inputCaptureAppend(marker);
                g_inputCaptureSampleWrites=15;
                FailingCaptureStream fault(failWrite);
                auto& stream=static_cast<std::ostream&>(g_inputCaptureLog);
                auto* original=stream.rdbuf(&fault);
                sample(failWrite?2ULL:9007199254740993ULL);
                stream.rdbuf(original);
                evidence.push_back(inputCaptureIoEvidenceForExport());
            }
            sample(5);
            g_inputCaptureLog.setstate(std::ios::badbit);
            inputCaptureAppend(marker);
            evidence.push_back(inputCaptureIoEvidenceForExport());
            std::cout<<evidence.dump();
            return 0;
        }
        if(scenario==L"windows-age")return ageFixture::run();
        if(scenario==L"device-hint")return hintFixture::run();
        if(scenario==L"resume-gate")return resumeFixture::run();
        if(scenario==L"mouse-observer"){
            struct Request {
                uint64_t logSequence=9007199254740993ull,power=17,started=50;
                std::atomic<bool> visibilityStarted{false};
                std::atomic<uint64_t> refreshedAt{0},rootReturnedAt{0},desktopResumeAt{0};
                std::atomic<unsigned> reconnect{0};
                bool externalLoan=false,refreshVetoRetrySpent=false;
            } value;
            for(unsigned i=0;i<6;++i){
                const auto* request=i==5?nullptr:&value;
                const bool cached=i==1;
                if(i==4)value.logSequence=0;
                const json pendingRequest=i==2?json("waiting"):i==3?json(nullptr):json{{"requestSequence",7}};
                json sample=json::object();
#include "mouse-observer.inc"
                std::cout<<sample.dump()<<'\n';
            }
            return 0;
        }
        if(scenario==L"windows-probe"){
            const auto appendDomainLog=[](const char* domain,const char* event,const json& detail){
                if(std::string_view(domain)=="gyro" && std::string_view(event)=="gyro-unavailable")
                    std::cout<<detail.dump()<<'\n';
            };
            for(unsigned i=0;i<4;++i){
                const bool gyroOk=i==3,legacyPending=i==1,hcWindowsLegacyPending=i==2;
                const uint64_t fallbackGeneration=4294967297ull+i;
                const char* winrtProbeException=i==1?"winrt-hresult":i==2?"unknown-exception":"none";
                const struct {bool accelPresent;} meta{i==0};
#include "windows-probe.inc"
            }
            return 0;
        }
        if(scenario==L"controller-edges"){
            g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
            if(fspath::exists(g_inputCapturePath))return 59;
            // Capture the real lifecycle call arguments, not a disk-write acknowledgment.
            const auto gamepadLogControllerConnectionEdge=[](bool connected,bool changed,const json& row){
                std::cout<<json{{"connected",connected},{"cacheChanged",changed},{"row",row}}.dump()<<'\n';
            };
            for(const bool live:{true,false}){
                const ULONGLONG diagnosticReadSequence=live?4294967296ULL:4294967297ULL;
                const DWORD g_xinputConnectedMask=live?3u:2u;
                const DWORD physicalMask=live?3u:0u;
                const DWORD prevAdmittedMask=live?0u:1u,admittedMask=live?1u:0u;
                const bool connectionChanged=live;
                if(live){
                    const auto slots=json::array({0,1});
#include "controller-wake.inc"
                }else{
#include "controller-sleep.inc"
                }
            }
            return inputCaptureFlushLockedForExport()?0:58;
        }
        if(scenario==L"deck-cancel"){
            // Exercise the original rejection branches only, not recording or dispatch.
            struct Probe {
                unsigned& trace;
                unsigned digit,value;
                unsigned load(std::memory_order order) const {
                    trace=trace*10+(order==std::memory_order_acquire?digit:9u);
                    return value;
                }
            };
            unsigned seen[6]{},passed=0,events=0;
            for(unsigned i=0;i<6;++i){
                unsigned& trace=seen[i];
                const unsigned source=1;
                struct {unsigned source,generation,sequence,ruleEpoch; ULONGLONG capturedAt; bool observationPower;}
                    receipt{source,17,i+1,9,4294967297ULL,i>0};
                const auto sharedPowerLifecycleCurrent=[&](bool v){trace=trace*10+1;return v;};
                const auto oemProducerCurrent=[&](unsigned,unsigned){trace=trace*10+2;return i>1;};
                const Probe g_oemShortcutEdgeEpoch{trace,3,i>2?9u:10u};
                const Probe g_exitRequested{trace,4,i<=3?1u:0u};
                const Probe g_shortcutRecordingActive{trace,5,i<=4?1u:0u};
                const auto oemProducerName=[](unsigned){return "neptune-hid";};
                const auto appendNativeLifecycleLog=[&](std::string_view event,const json& row){
                    if(event=="oem-producer-edge")++events;
                    std::cout<<row.dump()<<'\n';
                };
#include "deck-cancel.inc"
                ++passed;
            }
            return events==5 && passed==1 && seen[0]==1 && seen[1]==12 && seen[2]==123 &&
                seen[3]==1234 && seen[4]==12345 && seen[5]==12345 ? 0:64;
        }
        if(scenario==L"deck-source"){
            // Scripted input and sinks; use the actual revision latch and event body.
            unsigned events=0,wakes=0;
            const auto appendNativeLifecycleLog=[&](std::string_view event,const json& row){
                if(event=="gamepad-physical-source-admission")++events;
                std::cout<<row.dump()<<'\n';
            };
            const auto inputHostQueueWakePhysicalHide=[&](std::string_view reason){
                if(reason=="neptune-source-returned")++wakes;
            };
            for(ULONGLONG diagnosticReadSequence=1;diagnosticReadSequence<=7;++diagnosticReadSequence){
                const auto t=diagnosticReadSequence;
                const bool deckVirtual=t!=1;
                ymcc::neptune_source::Sample deckRead;
                deckRead.tick=t==2?0:t+100;
                deckRead.revision=t<5?21u:t<7?22u:23u;
                deckRead.motion.observed=t!=5;
                deckRead.motion.sequence=t==3?0u:0xffffffffu;
#include "deck-source.inc"
            }
            return events==3 && wakes==3 && std::cout.good()?0:63;
        }
        if(scenario==L"runtime-admission"){
            g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
            if(fspath::exists(g_inputCapturePath))return 59;
            struct : deckContextFixture::Config {
                bool motionTriggerResolved=true,steamControlled=false;
                std::string targetSource="fixture";
            } g_realStickTest;
            using deckContextFixture::inputHostConfiguredPersona;
            using deckContextFixture::g_hcMotionSelector;
            const auto inputCaptureMotionProofId=[](bool proven){return proven?"paired":"unproven";};
            const std::string gyroProvider="gyro",accelProvider="accel";
            const bool selectorBound=true,sameProvider=true;
            bool g_realStickTestAdmissionLogged=false;
            // Disabled tick, then each route with a latched repeat whose observations differ.
            for(unsigned now=0;now<=10;++now){
                if(now%2==1)g_realStickTestAdmissionLogged=false;
                g_realStickTest.enabled=now!=0;
                const UINT64 capabilityPower=now,capabilityBinding=now?((now-1)/2):0;
                const bool controllerMotionRoute=now<=8,deckMotionRoute=now<=4;
                const bool pairProven=!controllerMotionRoute;
                g_realStickTest.steamControlled=deckMotionRoute;
                std::optional<int> controllerMotion;
                if(controllerMotionRoute&&(now==1||now==5))controllerMotion=1;
#include "runtime-admission.inc"
            }
            return inputCaptureFlushLockedForExport()?0:58;
        }
        if(scenario==L"windows-pair"){
            g_inputCapturePath=(fspath::current_path()/L"input-capture.jsonl").wstring();
            if(fspath::exists(g_inputCapturePath))return 59;
            struct {bool enabled=false,standaloneTestLane=false;} g_realStickTest;
            bool g_gmPairUnprovenLogged=false;
            const bool g_gm=true,gyro=true,accel=true,pairProven=false,live=false;
            const bool windowsSensorViewCurrent=true,sameProvider=true,sameBindingGeneration=true;
            const bool currentBindingGeneration=true,selectorBound=true;
            const UINT64 activeBindingGeneration=9;
            for(unsigned now=1;now<=5;++now){
                const bool controllerMotionRoute=now==1;
                if(now==4)g_gmPairUnprovenLogged=false;
                g_realStickTest.enabled=now>=3;
#include "windows-pair.inc"
            }
            return inputCaptureFlushLockedForExport()?0:58;
        }
        if(scenario==L"context-eviction"){
            ymcc::logging::CaptureDrainEvidence reset;
            const json config={{"testLaneConfig",json::object()}};
            const json sample={{"kind","sample"},{"inputSource","neptune-hid"},{"connected",true},
                               {"t",100ULL},{"busTick",0ULL}};
            for(const auto& patch: {json{{"inputSource","other"}},json{{"connected",false}},
                                    json{{"kind","other"}},json{{"busTick",true}},json{{"t",-1}}}){
                auto invalid=sample;invalid.update(patch);
                reset.observeEvictedSlot(invalid);
                if(reset.takeDeckDrop().present)return 81;
            }
            reset.observeEvictedSlot(sample);
            auto later=sample;later["busTick"]=8ULL;
            reset.observeEvictedSlot(later);
            const auto first=reset.takeDeckDrop();
            if(!first.present || first.tick!=100 || first.bus!=0 || reset.takeDeckDrop().present)return 82;
            reset.observeEvictedSlot(sample);
            reset.resetQueued(1,1);
            if(reset.takeDeckDrop().present)return 83;
            reset.observeEvictedSlot(sample);
            reset.clearQueued(1,1);
            if(reset.takeDeckDrop().present)return 84;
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
        for(unsigned n:{1u,2u,16u,109u})
            if(scenario==L"drain-"+std::to_wstring(n))return neptuneDrainBoundaryFixture(n);
        if(scenario==L"repeat-burst")return neptuneBurstFixture();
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
