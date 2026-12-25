namespace win4Replay {
namespace duty=tr;
namespace history=duty::psLegacyHistory;
namespace pnp=duty::pnpAbsence;
namespace fspath=std::filesystem;
struct Replay {
    Environment io;
    std::string mode,setupLog;
    timeline::PairFingerprint pair=observedPsPair;
    PTP_SIMPLE_CALLBACK callback=nullptr;
    void* callbackArg=nullptr;
    bool worker=false,fencedAtUninstall=false,newBoot=false;
    std::uint64_t ticket=21;
    unsigned submissions=0,historyReads=0,ownerReads=0;
    J workerCensus=J::array(),workerLogs=J::array();
};
Replay* replay=nullptr;
struct State {
    std::wstring path;
    tr::Session* session=nullptr;
};
// Only the active fixture row owns the process-global production bindings.
State state;
enum class YmccFamily { Gpd };
struct MachineIdentity {
    bool resolved=true;
    YmccFamily family=YmccFamily::Gpd;
    std::string deviceClass="HandheldCompanion.Devices.GPDWin4",product="G1618-04";
} g_machineIdentity;
bool nativeForegroundIsExactWin5(){return false;}
#include "win4-replay-model.inc"

using InputHostMutex=std::mutex;
InputHostMutex g_inputHostMx;
std::atomic<bool> g_exitRequested{false},g_inputHostVirtualIntentWriters{false};
std::uint64_t g_inputHostSwitchRecoveryStartDeadline=200,g_inputHostSwitchRecoveryStartRequestId=0,
    g_inputHostSwitchRecoveryStartPower=0;
std::uint64_t inputHostStartProtectionNow(){return 100;}
bool hardwareWriteAllowed(){return replay->io.active;}
bool physicalWritersQuiescent(){return replay->io.writersQuiet();}
bool win5PsLiveReclaimAllowed(std::uint64_t,std::uint64_t){return false;}
const tr::Obligation* win5PsCurrentQuarantineGroup(const tr::Record&){return nullptr;}
std::string bootModeStartupIdentity(){return replay->newBoot?
    "windows-volatile-v2|{00000000-0000-0000-0000-00000000001B}":
    "windows-volatile-v2|{00000000-0000-0000-0000-00000000001A}";}
void appendNativeLifecycleLog(const char*,const J& fields){replay->workerLogs.push_back(fields);}

pnp::Result replayAbsence(const std::vector<std::string>& ids){
    check(ids==std::vector<std::string>{win5Pin.sdkRootInstanceId,win5Pin.hidInstanceIds.front()},
          "every replay census receives both exact historical IDs");
    const bool secondUnknown=replay->worker&&replay->workerCensus.size()==1&&replay->mode=="second-unknown";
    const bool absent=replay->io.targetAbsent(ids)&&!secondUnknown;
    pnp::Result result;
    if(absent){result.state=pnp::State::Absent;result.reason=pnp::Reason::CompleteAbsence;}
    else if(replay->io.target==Fact::Alive){
        result.state=pnp::State::Present;result.reason=pnp::Reason::ExactIdPresent;
        result.matchedHistoricalInstanceId=replay->io.matchedPsId;
    }else result.reason=pnp::Reason::EnumerationFailed;
    if(replay->worker){
        check(replay->io.reclaimHeld,"worker absence read stays under the SDK claim");
        replay->workerCensus.push_back(pnp::stateName(result.state));
    }
    return result;
}
pnp::Result inputHostTargetReturnColdAbsence(const std::vector<std::string>& ids,const std::string& neptuneRoot){
    check(neptuneRoot.empty(),"Win4 legacy replay must not claim a Steam Deck physical root");
    if(!neptuneRoot.empty())return {};
    return replayAbsence(ids);
}
struct ColdEnvironment {
    std::uint64_t ticket,power;
    std::string persona;
    std::uint64_t intent;
    bool absenceObserved=false;
    pnp::Result absenceResult;
    std::vector<std::string> initialHistoricalTargetIds;
    std::string initialNeptuneRoot;
    bool current() const {return ticket==replay->ticket&&power==22&&intent==23&&replay->io.current()&&
        inputHostStartProtectionNow()<g_inputHostSwitchRecoveryStartDeadline;}
    const tr::Record* record() const {return replay->io.record();}
    bool nativeDead(const tr::ProcessIdentity& value){return replay->io.nativeDead(value);}
    bool hostDead(const tr::ProcessIdentity& value){return replay->io.hostDead(value);}
    bool writersQuiet(){return replay->io.writersQuiet();}
    bool visibility(std::vector<std::string>& ids){return replay->io.visibility(ids);}
    bool pathProven(const std::string& physical,const std::string& id){return replay->io.pathProven(physical,id);}
    bool unhide(const std::string& id){return replay->io.unhide(id);}
    bool consumePath(const tr::Origin& o,const std::string& id){return replay->io.consumePath(o,id);}
    duty::eliteWitness::ReturnCheck eliteReturnInfo(const tr::Obligation&) const {return {};}
    cold::ReclaimDispatch dispatchWin5PsReclaim(const tr::Obligation&,const std::vector<std::string>&);
#include "win4-replay-methods.inc"
};

struct ReplayClaimPort : Environment::ClaimPort {
    bool lockPnp(){return replay->io.reclaimHeld=Environment::ClaimPort::lockPnp();}
    void unlockPnp(){Environment::ClaimPort::unlockPnp();replay->io.reclaimHeld=false;}
};
struct ReplayPnpPort : Environment::ReclaimLease::Port {
    ReplayPnpPort():Environment::ReclaimLease::Port(replay->io){
        pair=replay->pair;
        afterUninstall=[] {
            const auto* ledger=state.session->record();
            const auto fencePath=fspath::path(state.path).parent_path()/L"ps-legacy-reclaim-fence.json";
            const auto stored=tr::load(fencePath.wstring(),ledger->machineBinding,tr::RecordRole::PsLegacyFence);
            replay->fencedAtUninstall=stored.record&&tr::psLegacyFenceBlocksAbsence(*ledger,ledger->obligations.front(),
                *stored.record,bootModeStartupIdentity());
        };
    }
};
struct ReplayHistory {
    history::FileImage read(bool archive){
        ++replay->historyReads;
        if(archive)return {history::FileState::Missing};
        if(replay->mode=="missing-history")return {};
        return {history::FileState::Present,replay->setupLog,1,2,3};
    }
};
struct ReplayUtc {
    std::optional<std::uint64_t> operator()(const SYSTEMTIME& wall) const {
        FILETIME stamp{};
        if(!SystemTimeToFileTime(&wall,&stamp))return {};
        return (std::uint64_t(stamp.dwHighDateTime)<<32)|stamp.dwLowDateTime;
    }
};
bool replayRootTransportMatches(const duty::psOwnerEvidence::Binding& binding,const duty::psOwnerEvidence::RootIdentity& scope){
    return binding.revision==3&&scope.token==L"HM_0000"&&scope.defaultIndex==0u;
}
J replayOwnerObservation(const duty::psOwnerEvidence::Binding& binding,const duty::psOwnerEvidence::RootIdentity*){
    ++replay->ownerReads;
    const bool foreign=replay->mode=="foreign-owner";
    const tr::ProcessIdentity writer=foreign?tr::ProcessIdentity{24421,binding.origin.host.creationTime}:binding.origin.host;
    const auto* match=duty::psOwnerEvidence::match(binding,writer,binding.pin.sdkRootInstanceId);
    return {{"registryStatus","observation-returned"},{"win32Error",ERROR_SUCCESS},
        {"matches",replay->mode=="unknown-owner"?J::array():J::array({{
            {"match",match},{"claim","not-found"},{"claimWin32Error",ERROR_FILE_NOT_FOUND},
            {"ownerPid",writer.pid},{"ownerBirth100ns",writer.creationTime},
            {"matchedHistoricalInstance",binding.pin.sdkRootInstanceId}}})}};
}
BOOL replaySubmit(PTP_SIMPLE_CALLBACK callback,void* argument,PTP_CALLBACK_ENVIRON){
    if(replay->callback){check(false,"cannot queue duplicate legacy worker");return FALSE;}
    replay->callback=callback;replay->callbackArg=argument;++replay->submissions;
    return TRUE;
}
#include "win4-replay-work.inc"
std::shared_ptr<Win5PsReclaimWork> win5PsReclaimWork;
#define TrySubmitThreadpoolCallback replaySubmit
#include "win4-replay-dispatch.inc"
#undef TrySubmitThreadpoolCallback
} // namespace win4Replay

void win4LegacyReplay(){runCase("win4/ps-edge-present-after-writer-exit",[]{
    using namespace win4Replay;
    auto prior=origin("r-23024-134410251118316605-24420-134410251162314954-1","dualsense-edge",false);
    prior.parent={23024,"134410251118316605"};prior.host={24420,"134410251162314954"};
    prior.runId="5D9018A2-0193-4227-9322-CB9EB321E5F2";
    prior.hostInstanceId="d3b29fd9fe434f31bb558eafd0de0747";prior.targetId="ymcc-hidmaestro-gamepad";
    const auto reason=[](const cold::Result& value){return std::string(cold::reasonName(value.reason));};
    J rows=J::array();
    for(const bool rootMatch:{true,false})for(const char* modeName:{"start","off","foreign-owner","unknown-owner",
        "native-alive","host-unknown","missing-history","second-unknown","wrong-model","other-persona"}){
        Replay test;auto& io=test.io;
        const std::string mode=modeName;test.mode=mode;
        replay=&test;
        state.path=io.file;
        struct ClearReplay {~ClearReplay(){win5PsReclaimWork.reset();state.session=nullptr;replay=nullptr;}} clear;
        tr::Record ledger;ledger.machineBinding=io.binding;ledger.revision=3;
        ledger.obligations.push_back({prior,{},win5Pin,true});
        const auto before=encoded(ledger);raw(io.file,before);io.reopen();
        need(io.session->historyBindingMatched()&&io.revision()==3&&read(io.file)==before,"open captured ledger shape");
        // Ownership, installation history and a complete census were not in the field export.
        test.pair.root.first=test.pair.root.last=134410251163000000ULL;
        test.pair.child.first=test.pair.child.last=134410251163100000ULL;
        test.setupLog=">>>  [Device Install (DiInstallDevice) - "+win5Pin.sdkRootInstanceId+"]\r\n"
            ">>>  Section start 2026/12/06 10:05:16.250\r\n"
            "      cmd: \"C:\\YMCC Fixture\\YeManInputHost.exe\" --pipe \"YeManInputHost-"+prior.runId+
            "\" --nonce \"12345678-90ab-cdef-1234-567890abcdef\" --parent-pid 23024\r\n"
            "<<<  Section end 2026/12/06 10:05:16.350\r\n<<<  [Exit status: SUCCESS]\r\n";
        io.target=Fact::Alive;io.matchedPsId=rootMatch?win5Pin.sdkRootInstanceId:win5Pin.hidInstanceIds.front();
        io.reclaim=Environment::Reclaim::UninstallAccepted;
        if(mode=="native-alive")io.native=Fact::Alive;
        if(mode=="host-unknown")io.host=Fact::Unknown;
        g_machineIdentity.product=mode=="wrong-model"?"G1618-OTHER":"G1618-04";
        const std::string persona=mode=="off"?"disabled":mode=="other-persona"?"elite":"dualsense-edge";
        const auto pass=[&]{
            state.session=io.session.get();
            ColdEnvironment entry{test.ticket,22,persona,23};
            return cold::run(entry);
        };
        const auto first=pass(),pending=pass();
        check(read(io.file)==before&&!io.reclaimWrites,"dispatch and pending observation do not commit early");
        if(test.callback){
            test.worker=true;
            std::exchange(test.callback,nullptr)(nullptr,std::exchange(test.callbackArg,nullptr));
            test.worker=false;
            check(win5PsReclaimWork&&win5PsReclaimWork->done.load()&&!io.reclaimHeld,"actual callback publishes done after releasing claims");
        }
        const auto afterWorker=read(io.file);
        io.reopen();
        const bool emptyAfterReopen=io.session->record()->obligations.empty();
        const auto reentered=pass();
        std::optional<std::string> freshTicketReason;
        // Simulate a new startup on the same boot, with no remembered work
        // item. The only carry-over is the private files and device facts.
        if(emptyAfterReopen||test.fencedAtUninstall){
            win5PsReclaimWork.reset();
            ++test.ticket;
            io.reopen();
            freshTicketReason=reason(pass());
        }
        const bool unchanged=read(io.file)==before;
        const auto fence=tr::load(io.directory+L"\\ps-legacy-reclaim-fence.json",io.binding,tr::RecordRole::PsLegacyFence);
        const bool fenceArmed=fence.record&&tr::psLegacyFenceBlocksAbsence(ledger,ledger.obligations.front(),*fence.record,bootModeStartupIdentity());
        const bool settled=test.workerLogs.size()==1&&test.workerLogs.front().value("settled",false);
        const auto reasons=J::array({reason(first),reason(pending),reason(reentered)});
        if(mode=="start"||mode=="off"){
            check(first.reason==cold::Reason::ContextRetired&&pending.reason==cold::Reason::ContextRetired&&
                test.submissions==1&&io.reclaimWrites==1&&test.fencedAtUninstall&&test.workerCensus==J::array({"absent","absent"})&&
                settled&&!fenceArmed&&afterWorker!=before&&emptyAfterReopen&&reentered.clean()&&io.revision()==4&&read(io.file)==afterWorker,
                "field replay reclaims exactly once and durably settles after two complete absence reads");
        }else{
            check(!first.clean()&&!pending.clean()&&!reentered.clean()&&unchanged&&!emptyAfterReopen&&!settled,
                "incomplete or foreign proof leaves the canonical ledger byte for byte");
            check(mode=="second-unknown"||(!io.reclaimWrites&&!fenceArmed),"no write or fence without ownership and provenance");
        }
        check(!io.unhideCalls&&!io.refreshCalls&&!io.consumePaths,"target-only replay never changes physical duties");
        io.verifySafety();
        rows.push_back({{"match",rootMatch?"root":"hid-child"},{"mode",mode},{"persona",persona},
            {"reasons",reasons},{"submissions",test.submissions},{"uninstalls",io.reclaimWrites},{"ownerReads",test.ownerReads},
            {"historyReads",test.historyReads},{"fencedAtUninstall",test.fencedAtUninstall},{"fenceArmed",fenceArmed},
            {"workerCensus",test.workerCensus},{"workerLogs",test.workerLogs},{"settled",settled},{"emptyAfterReopen",emptyAfterReopen},
            {"unchanged",unchanged},{"revision",io.revision()},{"census",io.census},
            {"freshTicketReason",freshTicketReason?J(*freshTicketReason):J(nullptr)}});
        if(mode=="second-unknown"&&fenceArmed){
            const auto censusBefore=io.census.size();
            win5PsReclaimWork.reset();
            test.newBoot=true;
            ++test.ticket;
            io.reopen();
            io.target=Fact::Unknown;
            const auto unknown=pass();
            const auto censusAfterUnknown=io.census.size();
            check(!unknown.clean()&&read(io.file)==before&&io.revision()==3,
                "verified new boot does not settle an unknown census");
            io.transientAbsentAt=io.targetCalls+1;
            const auto lost=pass();
            const auto censusAfterLoss=io.census.size();
            io.reopen();
            check(!lost.clean()&&read(io.file)==before&&io.revision()==3&&
                io.session->record()->obligations.size()==1&&io.reclaimWrites==1&&test.submissions==1,
                "verified new boot retains debt when absence is lost before commit");
            io.target=Fact::Proven;
            const auto absent=pass();
            io.reopen();
            check(absent.clean()&&io.revision()==4&&io.session->record()->obligations.empty()&&
                io.reclaimWrites==1&&test.submissions==1&&!io.unhideCalls&&!io.refreshCalls&&!io.consumePaths,
                "verified new boot with complete absence settles without another uninstall or physical write");
            rows.back()["newBoot"]={{"unknownReason",reason(unknown)},{"lostReason",reason(lost)},{"absentReason",reason(absent)},
                {"revision",io.revision()},{"uninstalls",io.reclaimWrites},{"submissions",test.submissions},
                {"unknownCensusReads",censusAfterUnknown-censusBefore},
                {"lostCensusReads",censusAfterLoss-censusAfterUnknown},
                {"absentCensusReads",io.census.size()-censusAfterLoss}};
        }
    }
    observation["fieldReplay"]=std::move(rows);
});}
