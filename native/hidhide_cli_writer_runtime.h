#pragma once
#include "hidhide_cli_writer_store.h"
#include "virtual_target_return_process.h"
#include <memory>
#include <string_view>

// Called under the existing g_hidHideMx. This is an exact native CLI-writer
// fence, not another virtual-controller state machine or target return owner.
static std::string inputHostTargetReturnMachineBinding();
static std::wstring hidHideCliWriterRecordPath() {
    const auto directory=fspath::path(yemancc_data_dir())/L"controller-return";
    std::error_code error;fspath::create_directories(directory,error);
    return (directory/L"hidhide-cli-writer.json").wstring();
}
static std::string hidHideCliWriterMachineBinding() {
    return inputHostTargetReturnMachineBinding();
}
static std::optional<ymcc::targetReturn::ProcessIdentity> hidHideCliWriterCapture(HANDLE process) {
    return ymcc::targetReturn::process::capture(process);
}
static ymcc::targetReturn::process::Probe hidHideCliWriterProbe(
        const ymcc::targetReturn::ProcessIdentity& identity) {
    return ymcc::targetReturn::process::probeRecordedOwner(identity);
}
namespace ymcc::hidHideCliWriterRuntime {
namespace writer=ymcc::hidhideCliWriter;
namespace process=ymcc::targetReturn::process;
enum class JobState { Absent, Idle, Active, Unknown };
enum class OwnedSettlementRoute { OtherCommand, NonzeroExit, Cleanup, PendingReap };
inline constexpr wchar_t visibilitySnapshotBatchArguments[]=L"--dev-list --app-list --cloak-state --inv-state --cancel";
inline constexpr char visibilitySnapshotBatchTag[]="visibility-snapshot-batch";
static const char* normalCommandTag(std::wstring_view arguments) noexcept {
    if(arguments==visibilitySnapshotBatchArguments)return visibilitySnapshotBatchTag;
    if(arguments==L"--dev-list")return "dev-list";
    if(arguments==L"--app-list")return "app-list";
    if(arguments==L"--cloak-state")return "cloak-state";
    if(arguments==L"--inv-state")return "inv-state";
    if(arguments==L"--dev-all")return "dev-all";
    const auto verb=arguments.substr(0,arguments.find_first_of(L" \t"));
    if(verb==L"--dev-hide")return "dev-hide";
    if(verb==L"--dev-unhide")return "dev-unhide";
    if(verb==L"--app-reg")return "app-reg";
    if(verb==L"--app-unreg")return "app-unreg";
    if(arguments==L"--cloak-on")return "cloak-on";
    if(arguments==L"--cloak-off")return "cloak-off";
    return "other";
}
}
static ymcc::hidHideCliWriterRuntime::JobState hidHideCliWriterProbeJob(const std::string& name) {
    using State=ymcc::hidHideCliWriterRuntime::JobState;
    const auto wide=U2W(name);
    HANDLE handle=OpenJobObjectW(JOB_OBJECT_QUERY,FALSE,wide.c_str());
    if(!handle)return GetLastError()==ERROR_FILE_NOT_FOUND?State::Absent:State::Unknown;
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
    const bool known=QueryInformationJobObject(handle,JobObjectBasicAccountingInformation,&info,sizeof(info),nullptr)!=FALSE;
    CloseHandle(handle);
    return !known?State::Unknown:info.ActiveProcesses?State::Active:State::Idle;
}
namespace ymcc::hidHideCliWriterRuntime {
static void note(const std::wstring& recordPath,const char* phase,const char* reason,
                 const writer::Attempt* attempt=nullptr,const char* successfulQuery=nullptr,
                 const char* residentRoute=nullptr,const char* normalCommand=nullptr) noexcept {
    // Successful read settlements have no resident sink when detail is off.
    if(successfulQuery && !domainLogEnabled("virtual") && !domainLogEnabled("gyro"))return;
    try {json detail={
        {"phase",phase},{"reason",reason},{"recordPath",W2U(recordPath)},
        {"attemptId",attempt?attempt->attemptId:std::string{}},
        {"parentPid",attempt?attempt->parent.pid:0},{"parentBirth",attempt?attempt->parent.creationTime:std::string{}},
        {"childPid",attempt&&attempt->child?attempt->child->pid:0},
        {"childBirth",attempt&&attempt->child?attempt->child->creationTime:std::string{}},
        {"jobName",attempt?attempt->jobName:std::string{}},
        {"scope","CLI writer only; no target/physical-return/game proof"}};
        if(successfulQuery) detail["writerReadSettlementV1"]=successfulQuery;
        else if(residentRoute) {
            detail["writerResidentSettlementV1"]=residentRoute;
            if(normalCommand)detail["writerNormalCommandV1"]=normalCommand;
        }
        appendNativeLifecycleLog("hidhide-cli-writer",detail);
    }catch(...){}
}
static std::unique_ptr<writer::Session> open() {
    std::wstring path;
    try {
        path=hidHideCliWriterRecordPath();
        auto result=std::unique_ptr<writer::Session>(new writer::Session(
            writer::Session::open(path,hidHideCliWriterMachineBinding())));
        if(!result->ready()){note(path,"deferred",result->error().reason.c_str());return {};}
        if(!result->historyBindingMatched())note(result->recordPath(),"history-hint","empty-history-cache-miss-current-owner-acquired");
        return result;
    }catch(...){note(path,"deferred","writer-record-open-exception");return {};}
}
// A Reserved record precedes process creation; MayRun is committed BEFORE any
// ResumeThread. Old native death never proves its child/subtree has finished.
// No old process or job is terminated here. Existing calls observe only once.
static bool clearSettled(writer::Session& session) {
    if(!session.ready())return false;
    const auto* record=session.record();if(!record->active)return true;
    const auto attempt=*record->active;
    const auto current=hidHideCliWriterCapture(GetCurrentProcess());
    const bool same=current&&ymcc::targetReturn::detail::sameProcess(*current,attempt.parent);
    if(!same&&hidHideCliWriterProbe(attempt.parent).state!=process::State::Dead) {
        note(session.recordPath(),"deferred","recorded-native-owner-alive-or-unknown",&attempt);return false;
    }
    if(attempt.child&&hidHideCliWriterProbe(*attempt.child).state!=process::State::Dead) {
        note(session.recordPath(),"deferred","recorded-CLI-child-alive-or-unknown",&attempt);return false;
    }
    const auto job=hidHideCliWriterProbeJob(attempt.jobName);
    if(job!=JobState::Absent&&job!=JobState::Idle) {
        note(session.recordPath(),"deferred","recorded-CLI-subtree-active-or-unknown",&attempt);return false;
    }
    if(!session.settle(record->revision,attempt.attemptId)) {
        note(session.recordPath(),"deferred",session.error().reason.c_str(),&attempt);return false;
    }
    note(session.recordPath(),"settled","exact-native-child-and-job-writer-quiescent",&attempt);return true;
}
static bool settleOwned(writer::Session& session,const std::string& id,OwnedSettlementRoute route,
                        const char* successfulQuery=nullptr,const char* normalCommand=nullptr) {
    const auto* record=session.record();if(!record)return false;
    if(!record->active)return true;
    if(record->active->attemptId!=id)return false;
    const auto attempt=*record->active;
    if(!session.settle(record->revision,id)){note(session.recordPath(),"deferred",session.error().reason.c_str(),&attempt);return false;}
    const char* residentRoute=route==OwnedSettlementRoute::OtherCommand?"normal-other-command":
        route==OwnedSettlementRoute::NonzeroExit?"normal-nonzero-exit":
        route==OwnedSettlementRoute::PendingReap?"pending-reap":"cleanup";
    const bool normal=route==OwnedSettlementRoute::OtherCommand||route==OwnedSettlementRoute::NonzeroExit;
    note(session.recordPath(),"settled","exact-owned-CLI-root-and-subtree-exited",&attempt,successfulQuery,residentRoute,
        normal?normalCommand:nullptr);return true;
}
static bool quiescent() {
    auto session=open();return session&&clearSettled(*session);
}
} // namespace ymcc::hidHideCliWriterRuntime
