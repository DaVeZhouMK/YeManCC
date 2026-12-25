#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <memory>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>
#ifdef YMCC_FIXTURE_WIN4_LEGACY_REPLAY
#include <atomic>
#include <mutex>
#endif
#include "virtual_target_return_session.h"
#ifdef YMCC_FIXTURE_SESSION_END
#include "input_host_shared_power.h"
#endif
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
#include "input_host_remote_power.h"
#include "session-remote-peer.inc"
#endif
// Product execution may reach only Environment ports. Session above retains
// real private file APIs; these fences catch accidental new direct OS/device IO.
#define DeviceIoControl forbidden_DeviceIoControl
#define CreateProcessW forbidden_CreateProcessW
#define OpenProcess forbidden_OpenProcess
#define GetProcessTimes forbidden_GetProcessTimes
#define SetupDiGetClassDevsW forbidden_SetupDiGetClassDevsW
#define CM_Get_DevNode_Status forbidden_CM_Get_DevNode_Status
#include "virtual_target_return_cold_execution.h"
#include "win5_ps_return_reclaim_pnp.h"
#include "win5_ps_return_reclaim_claim.h"
#include "win5_ps_legacy_setupapi_reader.h"
#include "elite_target_return_witness.h"
#include "elite_target_return_reclaim.h"
#ifdef YMCC_FIXTURE_WIN4_LEGACY_REPLAY
#include "virtual_target_return_pnp_absence.h"
#endif
namespace tr=ymcc::targetReturn;namespace cold=tr::coldExecution;using J=nlohmann::json;
namespace timeline=tr::psPnpTimeline;
namespace reclaimPnp=tr::psReclaimPnp;
namespace reclaimClaim=tr::psReclaimClaim;
namespace {
const std::string strong="windows-machine-guid:private130",weak="fixture-machine:weak";
const std::string A="HID\\VID_1234&PID_5678\\OWNED-A",C="HID\\VID_1234&PID_5678\\OWNED-C",B="HID\\VID_7777&PID_7777\\FOREIGN-B",root="USB\\VID_1234&PID_5678\\ROOT-A";
const std::string win5Root="USB\\VID_045E&PID_028E\\7&2EA17D0F&0&1";
const std::vector<std::string> win5Paths={"HID\\VID_045E&PID_028E&IG_03\\9&37035FDC&0&0000",win5Root,"HID\\VID_045E&PID_028E&IG_01\\9&2C0E73F0&0&0000"};
const tr::AcceptedPsPin win5Pin{"ROOT\\HIDClass\\HM_0000",{"HID\\HIDCLASS\\1&74102611&0&0000"},1};
// Dec. 4 11:54:21 HKT read-only receipt. These are test inputs, not a legacy ownership grant.
const timeline::PairFingerprint observedPsPair={
    {134407481507210332ULL,134407481508190000ULL,"{745A17A0-74D3-11D0-B6FE-00A0C90F57DA}\\0051","OEM40.INF"},
    {134407481508070194ULL,134407481508070194ULL,"{745A17A0-74D3-11D0-B6FE-00A0C90F57DA}\\0052","INPUT.INF"},
    "MSHIDUMDF"};
struct ScopedPairReader {
    timeline::PairFingerprint pair=observedPsPair;
    bool siblingPresent=false,missingChildStamp=false;
    ULONGLONG now() const {return 0;}
    CONFIGRET locate(const std::wstring& id,DEVINST& node) const {
        for(DEVINST n:{41u,42u})if(exactId(n,id)){node=n;return CR_SUCCESS;}
        return CR_NO_SUCH_DEVNODE;
    }
    bool exactId(DEVINST node,const std::wstring& id) const {
        const auto* expected=node==41?&win5Pin.sdkRootInstanceId:node==42?&win5Pin.hidInstanceIds.front():nullptr;
        return expected&&*expected==std::string(id.begin(),id.end());
    }
    CONFIGRET parent(DEVINST node,DEVINST& result) const {if(node!=42)return CR_FAILURE;result=41;return CR_SUCCESS;}
    CONFIGRET child(DEVINST node,DEVINST& result) const {if(node!=41)return CR_NO_SUCH_DEVNODE;result=42;return CR_SUCCESS;}
    CONFIGRET sibling(DEVINST,DEVINST& result) const {if(!siblingPresent)return CR_NO_SUCH_DEVNODE;result=43;return CR_SUCCESS;}
    timeline::Stamp stamp(DEVINST node,const DEVPROPKEY& key) const {
        if(node==42&&missingChildStamp)return {};
        const auto& entry=node==41?pair.root:pair.child;
        return {CR_SUCCESS,key.pid==timeline::firstInstallKey.pid?entry.first:entry.last};
    }
    std::string text(DEVINST node,const DEVPROPKEY& key) const {
        const auto& entry=node==41?pair.root:pair.child;
        if(key.pid==timeline::driverKey.pid)return entry.driver;
        if(key.pid==timeline::driverInfKey.pid)return entry.inf;
        return node==41?pair.rootService:std::string{};
    }
};
#ifdef YMCC_FIXTURE_PS_CREATE_RECEIPT
}
#include "ps-create-context.inc"
namespace {
#endif
std::wstring outputRoot;J cases=J::array(),failures=J::array();unsigned assertions=0,caseSequence=0;std::string active;
std::string onlyAlgorithmCase;
void check(bool value,const char* assertion){++assertions;if(!value)failures.push_back({{"case",active},{"assertion",assertion}});}
void need(bool value,const char* reason){if(!value)throw std::runtime_error(reason);}
#ifdef YMCC_FIXTURE_CLI_READBACK
unsigned readbackCalls=0;
bool exactDevList=false;
DWORD readbackError=ERROR_SUCCESS;
bool hidHideRun(const wchar_t* command,std::string* raw,DWORD* code){
    ++readbackCalls;
    exactDevList=command&&std::wstring(command)==L"--dev-list";
    need(raw&&code,"production readback must request output and exit status");
    raw->clear();
    *code=readbackError=ERROR_FILE_NOT_FOUND;
    return false;
}
#include "cold-readback.inc"
#endif
std::string read(const std::wstring& path){std::ifstream in(std::filesystem::path(path),std::ios::binary);need(bool(in),"read only own private file");return {std::istreambuf_iterator<char>(in),{}};}
void raw(const std::wstring& path,const std::string& bytes){std::ofstream out(std::filesystem::path(path),std::ios::binary);out.write(bytes.data(),std::streamsize(bytes.size()));need(bool(out),"write private test file");}
std::string encoded(const tr::Record& r){std::string bytes;need(tr::encode(r,bytes),"encode actual durable record");return bytes;}
tr::Origin origin(const std::string& id="origin130",const std::string& persona="elite",bool physical=true,unsigned protocol=1){tr::Origin o;o.transactionId=id;o.parent={1101,"12345"};o.host={2202,"23456"};o.hostInstanceId="host130";o.runId="run130";o.targetId="target130";o.epoch=1;o.persona=persona;o.physicalRoot=physical?root:"";o.cliWriterProtocol=protocol;return o;}
tr::AcceptedPsPin pin(bool lower=false){tr::AcceptedPsPin p;p.sdkRootInstanceId=lower?"swd\\hidmaestro_vid_054c_pid_0df2\\ps-root":"SWD\\HIDMAESTRO_VID_054C_PID_0DF2\\PS-ROOT";p.hidInstanceIds={lower?"hid\\vid_054c&pid_0df2\\ps-hid":"HID\\VID_054C&PID_0DF2\\PS-HID"};p.bindingGeneration=1;return p;}
struct Handle {HANDLE h=INVALID_HANDLE_VALUE;explicit Handle(HANDLE value):h(value){}~Handle(){if(h&&h!=INVALID_HANDLE_VALUE)CloseHandle(h);}bool valid()const{return h&&h!=INVALID_HANDLE_VALUE;}Handle(const Handle&)=delete;};
enum class Fact {Proven,Alive,Unknown};
struct Environment {
    std::wstring directory,file;std::string binding;std::unique_ptr<tr::Session> session;
    bool active=true,ancestry=true,visibilityKnown=true,apply=true,ack=true,throwVisibility=false;
    bool win5Off=false,exactWin5=false,knownWin4=false,refreshAccepted=true,dropPsOnRefresh=false,requireRootDutyForRefresh=false;
    std::string persona="disabled";
    std::wstring reclaimWitnessFile;
    std::string reclaimBoot;
    bool targetOriginMaySettle(const tr::Obligation& group) const {
        if(reclaimWitnessFile.empty())return true;
        const auto proof=tr::load(reclaimWitnessFile,binding,tr::RecordRole::PsWitness);
        return proof.state==tr::LoadState::Valid&&proof.record&&
            !tr::psReclaimBlocksAbsence(*session->record(),group,*proof.record,reclaimBoot);
    }
    std::string matchedPsId,unlinkedPath,rehideAfterFirstWrite;
    unsigned refreshCalls=0,transientAbsentAt=0;
    enum class Reclaim {Unavailable, Owned, Reused, ChildStillPresent, AbsenceThenUnknown, Refused, Late, LedgerChanged,
                        ClaimContended, WriterDuringLastReadback, ExtraChild, MissingInstall, NoAnchor,
                        CapabilityUnknown, SurpriseRemoval, LostAdmission, AccessDenied, ReuseBeforeRead,
                        IndexContended, PnpContended, LegacyOccupied, LegacyUnknown, LegacyAppears, LegacyDuringReadback,
                        QueryAckRootStayed, SameIdLiveOwner, UninstallAccepted, UninstallRestart,
                        UninstallDenied, UninstallPairReplaced, UninstallLate};
    Reclaim reclaim=Reclaim::Unavailable;
    bool reclaimHeld=false,reclaimTrustsCensusCaller=false,reclaimRequiresCreateWitness=false;
    unsigned reclaimRequests=0,reclaimAcquire=0,reclaimWrites=0,reclaimReleased=0,reclaimReadbacksHeld=0;
    unsigned reclaimCapabilityReads=0;
    reclaimPnp::Result reclaimResult{};
    Fact lastCensus=Fact::Unknown;
    std::string lastCensusMatch;
    bool reclaimCommitHeld=false;
    struct ClaimPort {
        enum class Slot { Identity, Index };
        using Handle=unsigned;
        static constexpr Handle missing=0;
        Reclaim mode=Reclaim::Unavailable;
        unsigned legacyProbes=0;
        bool locked=false;
        std::string trail;
        Handle claim(const std::wstring& name,Slot slot){
            if(slot==Slot::Identity){
                check(name==L"\\\\.\\pipe\\ProtectedPrefix\\Administrators\\HIDMaestro.Identity.HM_0000",
                    "claim exact SDK identity name");
                trail+='I';return mode==Reclaim::ClaimContended||mode==Reclaim::SameIdLiveOwner?missing:1;
            }
            check(name==L"\\\\.\\pipe\\ProtectedPrefix\\Administrators\\HIDMaestro.Index.0",
                "claim exact SDK index name");
            trail+='X';return mode==Reclaim::IndexContended?missing:2;
        }
        void unclaim(Handle h){trail+=h==1?'i':'x';}
        bool lockPnp(){trail+='P';return locked=mode!=Reclaim::PnpContended;}
        void unlockPnp(){trail+='p';locked=false;}
        bool pnpCurrent() const noexcept {return locked;}
        DWORD legacyProbe(const std::wstring& name){
            check(locked&&name==L"\\\\.\\pipe\\HIDMaestroOwner0","probe exact legacy index while PnP lock held");
            ++legacyProbes;
            if(mode==Reclaim::LegacyOccupied||(mode==Reclaim::LegacyAppears&&legacyProbes==5))return ERROR_SEM_TIMEOUT;
            if(mode==Reclaim::LegacyUnknown)return ERROR_ACCESS_DENIED;
            return ERROR_FILE_NOT_FOUND;
        }
    } claimPort;
    struct ReclaimLease {
        Environment& env;
        std::unique_ptr<reclaimClaim::Lease<ClaimPort>> claim;
        ReclaimLease(Environment& value,std::unique_ptr<reclaimClaim::Lease<ClaimPort>> held):env(value),claim(std::move(held)){
            env.reclaimHeld=true;
        }
        ~ReclaimLease(){claim.reset();env.reclaimHeld=false;++env.reclaimReleased;}
        bool stillExclusive() const noexcept {return claim->legacyPipeAbsent();}
        reclaimPnp::Attempt attempt;
        struct Port : ScopedPairReader {
            Environment& env;
            std::function<void()> afterUninstall;
            explicit Port(Environment& e):env(e){
                if(env.reclaim==Reclaim::ReuseBeforeRead){++pair.root.first;++pair.root.last;}
            }
            std::optional<DWORD> capabilities(DEVINST node){
                check(node==41&&env.reclaimHeld,"read capabilities on exact root under lease");
                ++env.reclaimCapabilityReads;
                if(env.reclaim==Reclaim::Reused){++pair.root.first;++pair.root.last;}
                if(env.reclaim==Reclaim::ExtraChild)siblingPresent=true;
                if(env.reclaim==Reclaim::MissingInstall)missingChildStamp=true;
                if(env.reclaim==Reclaim::CapabilityUnknown)return {};
                return env.reclaim==Reclaim::SurpriseRemoval?CM_DEVCAP_SURPRISEREMOVALOK:0;
            }
            reclaimPnp::Reply queryRemove(DEVINST node){
                check(node==41&&env.reclaimHeld&&env.active,"query/remove exact root under current lease");
                ++env.reclaimWrites;
                if(env.reclaim==Reclaim::Refused)return {CR_REMOVE_VETOED,PNP_VetoOutstandingOpen};
                if(env.reclaim==Reclaim::AccessDenied)return {CR_ACCESS_DENIED,PNP_VetoTypeUnknown};
                if(env.reclaim==Reclaim::Late)env.active=false;
                if(env.reclaim==Reclaim::ChildStillPresent)env.matchedPsId=win5Pin.hidInstanceIds.front();
                else if(env.reclaim==Reclaim::AbsenceThenUnknown){env.target=Fact::Unknown;env.transientAbsentAt=env.targetCalls+1;}
                else if(env.reclaim==Reclaim::QueryAckRootStayed){env.target=Fact::Alive;env.matchedPsId=win5Pin.sdkRootInstanceId;}
                else env.target=Fact::Proven;
                return {CR_SUCCESS,PNP_VetoTypeUnknown};
            }
            template<class Final> reclaimPnp::UninstallReply uninstallExact(DEVINST node,const tr::AcceptedPsPin& pin,Final&& final){
                check(node==41&&env.reclaimHeld&&tr::detail::samePin(pin,win5Pin),"bind uninstall to the one pinned root under lease");
                if(env.reclaim==Reclaim::UninstallPairReplaced){++pair.root.first;++pair.root.last;}
                if(!final())return {};
                ++env.reclaimWrites;
                if(env.reclaim==Reclaim::UninstallDenied)return {true,false,false,ERROR_ACCESS_DENIED};
                if(env.reclaim==Reclaim::UninstallLate)env.active=false;
                // The OS can report success and ask for reboot even with the immediate samples absent.
                env.target=Fact::Proven;
                if(afterUninstall)afterUninstall();
                return {true,true,env.reclaim==Reclaim::UninstallRestart,ERROR_SUCCESS};
            }
        };
        bool removeIfStillOwned(){
            Port port(env);
            const std::optional<timeline::PairFingerprint> anchor=env.reclaim==Reclaim::NoAnchor?
                std::nullopt:std::optional<timeline::PairFingerprint>{observedPsPair};
            // Lose admission only after both exact reads, at the final dispatch check.
            unsigned checks=0;
            const auto current=[&]{return env.reclaimHeld&&env.active&&claim->legacyPipeAbsent()&&
                (++checks!=4||env.reclaim!=Reclaim::LostAdmission);};
            const bool uninstall=env.reclaim==Reclaim::UninstallAccepted||env.reclaim==Reclaim::UninstallRestart||
                env.reclaim==Reclaim::UninstallDenied||env.reclaim==Reclaim::UninstallPairReplaced||env.reclaim==Reclaim::UninstallLate;
            env.reclaimResult=uninstall?attempt.runUninstall(port,win5Pin,anchor,current):attempt.run(port,win5Pin,anchor,current);
            if(uninstall){
                using Outcome=reclaimPnp::Outcome;
                const auto expected=env.reclaim==Reclaim::UninstallRestart?Outcome::RestartRequired:
                    env.reclaim==Reclaim::UninstallDenied?Outcome::RequestFailed:
                    env.reclaim==Reclaim::UninstallPairReplaced?Outcome::NotAdmitted:Outcome::Acknowledged;
                check(env.reclaimResult.outcome==expected,"uninstall outcome preserves restart, transport rejection and pre-dispatch replacement");
                check(env.reclaimResult.uninstall.issued==(env.reclaim!=Reclaim::UninstallPairReplaced),"only an actual mutator call reports issued");
                check(env.reclaimResult.uninstall.win32==(env.reclaim==Reclaim::UninstallDenied?ERROR_ACCESS_DENIED:ERROR_SUCCESS),"preserve Win32 rejection");
                const auto retry=attempt.runUninstall(port,win5Pin,anchor,[]{return true;});
                check(retry.outcome==Outcome::NotAdmitted&&!retry.uninstall.issued,"no retry in the same uninstall lease");
            }else if(env.reclaimWrites){
                const auto duplicate=attempt.run(port,win5Pin,anchor,[]{return true;});
                check(duplicate.outcome==reclaimPnp::Outcome::NotAdmitted&&env.reclaimWrites==1,
                    "one dispatched query/remove per lease, even on veto or delay");
            }
            return env.reclaimResult.acknowledged();
        }
    };
    bool exactPinnedTargetSeen(const tr::AcceptedPsPin& pin) const {
        return lastCensus==Fact::Alive&&!lastCensusMatch.empty()&&
            (tr::detail::fold(lastCensusMatch)==tr::detail::fold(pin.sdkRootInstanceId)||
             cold::containsPath(pin.hidInstanceIds,lastCensusMatch));
    }
    std::unique_ptr<ReclaimLease> acquireWin5PsReclaim(const tr::Obligation& candidate){
        ++reclaimRequests;
        if(reclaim==Reclaim::Unavailable||!cold::psColdTargetReclaimRequest(persona,exactWin5||knownWin4,exactWin5)||
            !candidate.acceptedPsPin||(!reclaimTrustsCensusCaller&&!exactPinnedTargetSeen(*candidate.acceptedPsPin)))return {};
        if(reclaimRequiresCreateWitness){
            const auto proof=tr::load(reclaimWitnessFile,binding,tr::RecordRole::PsWitness);
            if(proof.state!=tr::LoadState::Valid||!proof.record||
                !tr::matchingPsWitness(*session->record(),candidate,*proof.record))return {};
        }
        claimPort.mode=reclaim;
        auto held=reclaimClaim::Lease<ClaimPort>::acquire(claimPort,candidate,[&]{return active;});
        if(!held)return {};
        ++reclaimAcquire;
        if(reclaim==Reclaim::LedgerChanged)addTarget(origin("interleaved-reclaim-owner","elite",false));
        return std::make_unique<ReclaimLease>(*this,std::move(held));
    }
#ifdef YMCC_FIXTURE_CLI_READBACK
    bool missingReadbackCli=false;
#endif
    Fact native=Fact::Proven,host=Fact::Proven,cli=Fact::Proven,target=Fact::Proven;
    unsigned writerReturnsOnCensus=0,retireOnCensus=0;
    unsigned failVisibilityFrom=0,visibilityCalls=0,targetCalls=0,proofCalls=0,unhideCalls=0,consumePaths=0,consumeOrigins=0,ioCount=0,expireAfter=0,lateWrites=0,failPathAt=0,failOriginAt=0,currentCalls=0,recordCalls=0;
    std::vector<std::string> hidden={A,B};J events=J::array(),mutations=J::array(),census=J::array(),storeFailures=J::array();
    explicit Environment(const std::string& machine=strong):binding(machine){directory=outputRoot+L"\\c"+std::to_wstring(++caseSequence);need(CreateDirectoryW(directory.c_str(),nullptr)!=FALSE,"fresh private case directory");file=directory+L"\\record.json";reopen();}
    void reopen(){session.reset();session.reset(new tr::Session(tr::Session::open(file,binding)));}
    std::uint64_t revision()const{need(session&&session->record(),"actual ready Session record required");return session->record()->revision;}
    void addPath(const tr::Origin& o,const std::string& path=A){need(session->reservePath(revision(),o,path,{true,true,true}),"actual Session path seed commit");}
    void addTarget(const tr::Origin& o){need(session->reserveTarget(revision(),o,{true,true}),"actual Session target-only seed commit");}
    void addPin(const tr::Origin& o,const tr::AcceptedPsPin& p){need(session->attachAcceptedPsPin(revision(),o,p),"actual Session pin seed commit");}
    bool current(){++currentCalls;return active;}
    const tr::Record* record(){++recordCalls;return session->record();}
    void finish(const char* operation,bool mutation=false,J detail=J::object()){
        const bool before=active;if(mutation&&!before)++lateWrites;++ioCount;detail["operation"]=operation;detail["index"]=ioCount;detail["currentAtCall"]=before;detail["mutation"]=mutation;events.push_back(detail);if(expireAfter==ioCount)active=false;
    }
    bool nativeDead(const tr::ProcessIdentity& p){const bool ok=native==Fact::Proven;finish("nativeDead",false,{{"pid",p.pid},{"birth",p.creationTime},{"proven",ok}});return ok;}
    bool hostDead(const tr::ProcessIdentity& p){const bool ok=host==Fact::Proven;finish("hostDead",false,{{"pid",p.pid},{"birth",p.creationTime},{"proven",ok}});return ok;}
    bool writersQuiet(){const bool ok=cli==Fact::Proven;finish("writersQuiet",false,{{"proven",ok}});return ok;}
    bool targetAbsent(const std::vector<std::string>& known){
        ++targetCalls;if(reclaimHeld)++reclaimReadbacksHeld;
        if(targetCalls==writerReturnsOnCensus)cli=Fact::Alive;
        if(targetCalls==retireOnCensus)active=false;
        if(reclaim==Reclaim::WriterDuringLastReadback && reclaimReadbacksHeld==2)cli=Fact::Alive;
        if(reclaim==Reclaim::LegacyDuringReadback && reclaimReadbacksHeld==2)claimPort.mode=Reclaim::LegacyOccupied;
        census.push_back(known);const bool ok=target==Fact::Proven||targetCalls==transientAbsentAt;
        lastCensus=ok?Fact::Proven:target;lastCensusMatch=matchedPsId;
        finish("targetAbsent",false,{{"knownIds",known},{"completeAbsence",ok}});return ok;
    }
    bool visibility(std::vector<std::string>& out){++visibilityCalls;if(throwVisibility){finish("visibility");throw std::runtime_error("controlled readback exception");}
#ifdef YMCC_FIXTURE_CLI_READBACK
        if(missingReadbackCli){const bool ok=inputHostTargetReturnColdHidden(out);finish("visibility",false,{{"known",ok},{"hidden",hidden},{"readbackError",readbackError}});return ok;}
#endif
        if(unhideCalls==1&&!rehideAfterFirstWrite.empty())hidden.push_back(std::exchange(rehideAfterFirstWrite,{}));
        const bool ok=visibilityKnown&&(!failVisibilityFrom||visibilityCalls<failVisibilityFrom);if(ok)out=hidden;finish("visibility",false,{{"known",ok},{"hidden",hidden}});return ok;}
    bool pathProven(const std::string& physical,const std::string& path){++proofCalls;const bool ok=ancestry&&((physical==root&&cold::containsPath({A,C,root},path))||(physical==win5Root&&cold::containsPath(win5Paths,path)));finish("pathProven",false,{{"root",physical},{"path",path},{"proven",ok}});return ok;}
    bool selectedWin5PsReturn() const {return cold::selectedWin5PsPhysicalReturn(persona,exactWin5);}
    bool blockedPsPhysicalReturnAllowed(const std::string& physical,const std::vector<std::string>& ids,bool allowAbsent) const {
        return physical==win5Root && (win5Off||selectedWin5PsReturn()) &&
            ((target==Fact::Alive&&!matchedPsId.empty()&&cold::containsPath(ids,matchedPsId)) ||
                (selectedWin5PsReturn()&&allowAbsent&&target==Fact::Proven));
    }
    bool linkedPhysicalPathProven(const std::string& physical,const std::string& path){return path!=unlinkedPath&&pathProven(physical,path);}
    bool finishBlockedPsPhysicalReturn(const tr::Origin& o,const std::vector<std::string>& ids){
        if(requireRootDutyForRefresh && std::none_of(session->record()->obligations.begin(),session->record()->obligations.end(),[&](const auto& group){
            return tr::sameOrigin(group.origin,o)&&cold::rootReturnRecorded(group);}))return true;
        ++refreshCalls;finish("refreshExactPhysicalRoot",true,{{"root",o.physicalRoot}});
        if(dropPsOnRefresh)target=Fact::Proven;
        return refreshAccepted&&blockedPsPhysicalReturnAllowed(o.physicalRoot,ids,true)&&hidden==std::vector<std::string>{B};
    }
    bool unhideBlockedPsPhysicalPath(const std::string& path){
        if(selectedWin5PsReturn()&&path==win5Root){
            const auto groups=session->record()->obligations;
            const auto item=std::find_if(groups.begin(),groups.end(),[](const auto& group){return group.origin.physicalRoot==win5Root;});
            if(item==groups.end()||!session->markMayHaveIssued(revision(),item->origin,path))return false;
        }
        return unhide(path);
    }
    bool consumeReturnedPhysicalPath(const tr::Origin& o,const std::string& path){return consumePath(o,path);}
    bool unhide(const std::string& path){++unhideCalls;mutations.push_back({{"operation","unhide"},{"path",path},{"current",active},{"ack",ack},{"applied",apply}});if(apply)hidden.erase(std::remove_if(hidden.begin(),hidden.end(),[&](const auto& p){return tr::detail::fold(p)==tr::detail::fold(path);}),hidden.end());finish("unhide",true,{{"path",path}});return ack;}
    bool consumePath(const tr::Origin& o,const std::string& path){
        ++consumePaths;std::unique_ptr<Handle> denyDelete;if(failPathAt==consumePaths){denyDelete.reset(new Handle(CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr)));need(denyDelete->valid(),"private destination handle denies replacement");}
        const auto before=encoded(*session->record()),diskBefore=read(file);const bool result=session->consumePath(revision(),o,path);if(!result)storeFailures.push_back({{"phase","path"},{"reason",session->error().reason},{"win32Error",session->error().win32Error},{"memoryUnchanged",before==encoded(*session->record())},{"diskUnchanged",diskBefore==read(file)}});finish("consumePath",true,{{"path",path},{"committed",result}});return result;
    }
    bool consumeOrigin(const tr::Origin& o){
        if(reclaimHeld)reclaimCommitHeld=true;
        ++consumeOrigins;std::unique_ptr<Handle> denyDelete;if(failOriginAt==consumeOrigins){denyDelete.reset(new Handle(CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr)));need(denyDelete->valid(),"private origin destination handle denies replacement");}
        const auto before=encoded(*session->record()),diskBefore=read(file);const bool result=session->consumeOrigin(revision(),o);if(!result)storeFailures.push_back({{"phase","origin"},{"reason",session->error().reason},{"win32Error",session->error().win32Error},{"memoryUnchanged",before==encoded(*session->record())},{"diskUnchanged",diskBefore==read(file)}});finish("consumeOrigin",true,{{"origin",o.transactionId},{"committed",result}});return result;
    }
    J observe(const cold::Result& result){return {{"clean",result.clean()},{"reason",cold::reasonName(result.reason)},{"unhideAttempts",result.unhideAttempts},{"settledPaths",result.settledPaths},{"settledOrigins",result.settledOrigins},{"originKey",result.originKey},{"pathInstanceId",result.pathInstanceId},{"events",events},{"mutations",mutations},{"hiddenAfter",hidden},{"census",census},{"storeFailures",storeFailures},{"remaining",session->record()?J::parse(encoded(*session->record())):J(nullptr)},{"lateWrites",lateWrites},{"privateFile",std::string(file.begin(),file.end())}};}
    void verifySafety(){check(std::none_of(mutations.begin(),mutations.end(),[](const auto& m){return m.at("path")==B;}),"foreign path never reaches unhide");check(cold::containsPath(hidden,B),"foreign prehidden path remains");check(lateWrites==0,"no driver or persistent write after context expiry");}
};
J observation;
void runCase(const std::string& name,const std::function<void()>& body){if(!onlyAlgorithmCase.empty()&&name!=onlyAlgorithmCase)return;active=name;observation=J::object();const auto old=assertions;const auto count=failures.size();try{body();}catch(const std::exception& e){check(false,(std::string("fixture-exception:")+e.what()).c_str());}observation["name"]=name;observation["assertions"]=assertions-old;observation["failures"]=failures.size()-count;cases.push_back(observation);}
#ifdef YMCC_FIXTURE_WIN4_LEGACY_REPLAY
#include "win4-legacy-replay.inc"
#endif
void normalCase(const std::string& name,const std::function<void(Environment&)>& setup,cold::Reason reason,bool clean,unsigned unhide=0,bool preserve=false,const std::function<void(const Environment&)>& verify={}){runCase(name,[&]{Environment env;const auto o=origin();env.addPath(o);setup(env);const auto before=encoded(*env.session->record()),disk=read(env.file);const auto result=cold::run(env);check(result.reason==reason,"actual reason matches proof/settlement outcome");check(result.clean()==clean,"actual clean state matches committed duties");check(env.unhideCalls==unhide,"only bounded exact owned unhide attempted");if(preserve){check(encoded(*env.session->record())==before,"rejected proof leaves actual Session record unchanged");check(read(env.file)==disk,"rejected proof leaves actual file unchanged");}env.verifySafety();observation=env.observe(result);if(verify)verify(env);});}
constexpr char visibilityUnknownName[]="guard/visibility-unknown";
constexpr char win5PsColdOffName[]="win5/ps-edge-cold-off-physical-return";
constexpr char sharedLateWriterName[]="settlement/all-personas-late-writer";
void sharedLateWriterCase(){runCase(sharedLateWriterName,[]{
    J rows=J::array();
    for(const std::string selected:{"dualsense-edge","steamdeck","elite"})for(const bool targetDuty:{true,false}){
        const auto seed=[&](Environment& env){
            env.persona=selected;env.hidden={B};
            const auto o=origin("shared-late-writer",selected,!targetDuty);
            if(targetDuty){env.addTarget(o);if(selected=="dualsense-edge")env.addPin(o,pin());}
            else env.addPath(o);
            env.reopen();
        };
        Environment stale;seed(stale);stale.writerReturnsOnCensus=2;
        const auto before=read(stale.file);
        const auto interrupted=cold::run(stale);
        const auto staleRead=stale.observe(interrupted);
        check(!interrupted.clean()&&interrupted.reason==cold::Reason::CliWriterUnproven,
            "a writer returning during the final absence scan blocks completion");
        check(stale.targetCalls==2&&!stale.consumePaths&&!stale.consumeOrigins&&read(stale.file)==before,
            "late writer preserves the exact persistent debt and does not settle it");
        check(!stale.unhideCalls&&!stale.refreshCalls&&stale.hidden==std::vector<std::string>{B},
            "late writer cannot trigger a device change");

        stale.reopen();stale.cli=Fact::Proven;
        const auto done=cold::run(stale);
        check(done.clean()&&stale.session->record()->obligations.empty()&&stale.targetCalls==4,
            "a new cold pass with two complete reads settles the same debt");
        check(stale.consumeOrigins==(targetDuty?1:0)&&stale.consumePaths==(targetDuty?0:1),
            "exactly one persistent write settles the original duty");
        check(stale.persona==selected&&!stale.unhideCalls&&!stale.refreshCalls,
            "successful retry preserves intent and needs no device change");

        Environment retired;seed(retired);retired.retireOnCensus=2;
        const auto retiredBefore=read(retired.file);
        const auto paused=cold::run(retired);
        check(!paused.clean()&&paused.reason==cold::Reason::ContextRetired&&read(retired.file)==retiredBefore&&
            !retired.consumePaths&&!retired.consumeOrigins&&!retired.lateWrites,
            "a retired context never consumes old debt after a late census");

        Environment incomplete;seed(incomplete);incomplete.target=Fact::Unknown;incomplete.transientAbsentAt=1;
        const auto incompleteBefore=read(incomplete.file);
        const auto pending=cold::run(incomplete);
        check(!pending.clean()&&pending.reason==cold::Reason::TargetAbsenceUnproven&&incomplete.targetCalls==2&&
            !incomplete.consumePaths&&!incomplete.consumeOrigins&&read(incomplete.file)==incompleteBefore,
            "single successful read never substitutes for complete second read");
        rows.push_back({{"persona",selected},{"targetDuty",targetDuty},{"lateWriter",staleRead},
            {"quietRetry",stale.observe(done)},{"retired",retired.observe(paused)},{"incomplete",incomplete.observe(pending)}});
    }
    observation["personas"]=std::move(rows);
    J beforeUnhide=J::array();
    for(const std::string selected:{"dualsense-edge","steamdeck","elite"})for(const Fact observed:{Fact::Alive,Fact::Unknown}){
        Environment env;env.persona=selected;
        env.target=observed;env.transientAbsentAt=1;
        env.addPath(origin("shared-before-unhide-physical",selected));
        const auto target=origin("shared-before-unhide-target",selected,false);
        env.addTarget(target);
        if(selected=="dualsense-edge")env.addPin(target,pin());
        env.reopen();const auto before=read(env.file);
        need(env.session->record()->obligations.front().origin.transactionId=="shared-before-unhide-physical",
            "physical duty precedes the target so its mutation gate is exercised");
        const auto denied=cold::run(env);
        check(!denied.clean()&&denied.reason==cold::Reason::TargetAbsenceUnproven&&env.targetCalls==2&&env.proofCalls==1,
            "a fresh unknown or present target defers the shared physical return");
        check(!env.unhideCalls&&!env.refreshCalls&&env.hidden==std::vector<std::string>{A,B}&&
            !env.consumePaths&&!env.consumeOrigins&&read(env.file)==before,
            "a stale initial absence cannot unhide the physical path or settle either duty");
        const auto deniedRead=env.observe(denied);
        const auto beforeRetry=env.unhideCalls;
        env.reopen();env.target=Fact::Proven;
        const auto resumed=cold::run(env);
        check(resumed.clean()&&env.unhideCalls==beforeRetry+1&&env.hidden==std::vector<std::string>{B}&&
            env.consumePaths==1&&env.consumeOrigins==1&&env.session->record()->obligations.empty(),
            "complete absence later resumes the same physical and target duties exactly once");
        check(env.persona==selected,"shared return never changes the selected virtual type");
        beforeUnhide.push_back({{"persona",selected},{"laterTopology",observed==Fact::Alive?"present":"unknown"},
            {"retained",deniedRead},{"resumed",env.observe(resumed)}});
    }
    observation["beforeUnhide"]=std::move(beforeUnhide);
    constexpr const char* modes[]={"dualsense-edge","steamdeck","elite"};
    J stuckTargets=J::array();
    for(const auto* oldMode:modes){
        Environment env;
        const auto prior=origin("shared-stuck-target",oldMode,false);
        env.addTarget(prior);
        if(std::string_view(oldMode)=="dualsense-edge")env.addPin(prior,pin());
        env.reopen();env.target=Fact::Alive;
        const auto before=read(env.file);
        const auto revision=env.revision();
        for(const auto* requestedMode:{"disabled",modes[0],modes[1],modes[2]}){
            env.persona=requestedMode;
            const auto result=cold::run(env);
            check(!result.clean()&&result.reason==cold::Reason::TargetAbsenceUnproven&&
                read(env.file)==before&&env.revision()==revision&&!env.consumeOrigins,
                "a still-present old endpoint is never settled based on the newly requested persona");
            check(!env.reclaimWrites&&!env.unhideCalls&&!env.refreshCalls&&env.persona==requestedMode,
                "without exact backend authority neither OFF nor switching persona can mutate endpoints or intent");
        }
        env.reopen();env.target=Fact::Proven;
        const auto result=cold::run(env);
        check(result.clean()&&env.consumeOrigins==1&&env.revision()==revision+1&&
            env.session->record()->obligations.empty()&&env.persona==modes[2],
            "once the old endpoint is proven absent the unchanged selected mode may continue");
        check(cold::run(env).clean()&&env.consumeOrigins==1&&env.revision()==revision+1,
            "a settled cold return is idempotent on the next pass");
        stuckTargets.push_back({{"oldPersona",oldMode},{"resumed",env.observe(result)}});
    }
    observation["stuckTargetsAcrossSwitches"]=std::move(stuckTargets);

    // The offline SteamDeck run left its SDK owner row and one target-only debt,
    // but all USB/IP devnodes vanished once the recorded Host exited.
    J steamDeckOff=J::array();
    for(const auto second:{Fact::Proven,Fact::Alive,Fact::Unknown}){
        Environment env;
        env.persona="disabled";
        const auto prior=origin("vm-steamdeck-dead-owner-row","steamdeck",false);
        env.addTarget(prior);env.reopen();
        const auto bytes=read(env.file);const auto revision=env.revision();
        env.target=second;env.transientAbsentAt=1;
        const auto result=cold::run(env);
        check(env.targetCalls==2&&!env.reclaimWrites&&!env.unhideCalls&&!env.refreshCalls,
            "SteamDeck OFF confirms absence without attempting device or physical-path removal");
        if(second==Fact::Proven){
            check(result.clean()&&env.consumeOrigins==1&&env.revision()==revision+1&&
                env.session->record()->obligations.empty(),"dead SDK metadata is not itself a present SteamDeck target");
            env.reopen();
            check(cold::run(env).clean()&&env.consumeOrigins==1&&env.revision()==revision+1,
                "subsequent OFF does not settle the retired SteamDeck origin again");
        }else{
            check(!result.clean()&&result.reason==cold::Reason::TargetAbsenceUnproven&&
                !env.consumeOrigins&&env.revision()==revision&&read(env.file)==bytes,
                "a late or unknown SteamDeck target retains the exact old debt");
        }
        steamDeckOff.push_back({{"secondRead",second==Fact::Proven?"absent":second==Fact::Alive?"present":"unknown"},
            {"result",env.observe(result)}});
    }
    observation["steamDeckOffAfterDeadOwner"]=std::move(steamDeckOff);

    // R2 stock-SDK residue and same-boot replacement: both creators used the
    // same nodes and index. The ledger and CLI guard inputs are modeled here.
    constexpr auto eliteRoot="SWD\\HIDMAESTRO_VID_045E_PID_0B00&IG_00\\HM_0000";
    constexpr auto eliteChild="HID\\HIDMAESTRO_VID_045E_PID_0B00&IG_00\\1&74102611&0&0000";
    J eliteOff=J::array();
    for(const bool reused:{false,true}){
        Environment env;
        auto prior=origin("vm-elite-r2-dead-sdk-writer","elite",false);
        prior.host={1180,"134409051570662080"};
        env.addTarget(prior);env.reopen();
        const auto bytes=read(env.file);const auto revision=env.revision();
        env.target=Fact::Alive;
        if(reused)env.cli=Fact::Alive;
        const auto result=cold::run(env);
        check(!result.clean()&&result.reason==(reused?cold::Reason::CliWriterUnproven:cold::Reason::TargetAbsenceUnproven),
            "an Elite residue blocks OFF even after creator death; a competing writer is an earlier veto");
        check(!env.reclaimRequests&&!env.reclaimWrites&&!env.consumeOrigins&&!env.unhideCalls&&!env.refreshCalls&&
            env.revision()==revision&&read(env.file)==bytes&&env.persona=="disabled",
            "an unqualified Elite residue or same-ID writer cannot authorize uninstall or clear its old duty");
        check(env.targetCalls==(reused?0u:1u),"the competing writer is rejected before the cold PnP census");
        eliteOff.push_back({{"provenance",reused?"stock-sdk-real-replacement-modeled-writer-veto":"stock-sdk-r2-observed"},
            {"root",eliteRoot},{"child",eliteChild},{"transportIndex",0},
            {"oldCreator",{{"pid",1180},{"birth100ns","134409051570662080"}}},
            {"replacementCreator",reused?J{{"pid",2336},{"birth100ns","134409057695551272"}}:J(nullptr)},
            {"result",env.observe(result)}});
    }
    observation["eliteOffAfterDeadOwner"]=std::move(eliteOff);

    namespace elite=tr::eliteWitness;
    const auto scope=elite::scope(eliteRoot,"HM_0000",0);
    need(scope.has_value(),"SDK observed Elite root, token and index agree");
    // Times are the guest's exported millisecond values expressed in FILETIME.
    // Dispatch bounds below are fixture inputs, not observed YMCC requests.
    const elite::DeviceTimes oldRoot={134409050812850000ULL,134409050814610000ULL,134409051575840000ULL};
    const elite::DeviceTimes oldChild={134409051575620000ULL,134409051575620000ULL,134409051576350000ULL};
    const elite::DeviceTimes newRoot={oldRoot.firstInstall,oldRoot.lastInstall,134409057707870000ULL};
    const elite::DeviceTimes newChild={134409057707700000ULL,134409057707700000ULL,134409057708450000ULL};
    struct Reader {
        const elite::Scope& scope;
        std::string childId;
        elite::DeviceTimes rootTimes,childTimes;
        bool extra=false,missingArrival=false,changed=false;
        unsigned locations=0;
        ULONGLONG now() const {return 0;}
        bool started(DEVINST) const {return true;}
        std::string id(DEVINST node) const {return node==52?childId:std::string{};}
        CONFIGRET locate(const std::wstring&,DEVINST& out){out=(++locations%2==0&&changed)?53:51;return CR_SUCCESS;}
        bool exactId(DEVINST node,const std::wstring& expected) const {
            return expected==std::wstring(node==51?scope.root.begin():childId.begin(),node==51?scope.root.end():childId.end());
        }
        CONFIGRET parent(DEVINST,DEVINST& out) const {out=51;return CR_SUCCESS;}
        CONFIGRET child(DEVINST node,DEVINST& out) const {if(node!=51)return CR_NO_SUCH_DEVNODE;out=52;return CR_SUCCESS;}
        CONFIGRET sibling(DEVINST,DEVINST& out) const {if(!extra)return CR_NO_SUCH_DEVNODE;out=54;return CR_SUCCESS;}
        std::string text(DEVINST,const DEVPROPKEY&) const {return "MSHIDUMDF";}
        timeline::Stamp stamp(DEVINST node,const DEVPROPKEY& key) const {
            const auto& t=node==51?rootTimes:childTimes;
            return key.pid==elite::lastArrivalKey.pid
                ?(missingArrival?timeline::Stamp{}:timeline::Stamp{CR_SUCCESS,t.lastArrival})
                :timeline::Stamp{CR_SUCCESS,key.pid==timeline::firstInstallKey.pid?t.firstInstall:t.lastInstall};
        }
    } reader{*scope,eliteChild,oldRoot,oldChild};
    const auto old=elite::readPresent(reader,*scope);
    const auto oldAgain=elite::readPresent(reader,*scope);
    check(old&&elite::withinCreate(old->fingerprint,134409051570662080ULL,134409051571000000ULL,134409051580000000ULL),
        "both observed arrivals qualify within the modeled old create window despite a reused root installation");
    need(old.has_value(),"R2 exact PnP observations give a fingerprint");
    check(elite::sameIncarnation(old->fingerprint,old,oldAgain),"two stable complete reads corroborate the old incarnation");
    reader.rootTimes=newRoot;reader.childTimes=newChild;
    const auto next=elite::readPresent(reader,*scope);
    check(next&&elite::withinCreate(next->fingerprint,134409057695551272ULL,134409057697000000ULL,134409057711000000ULL),
        "the replacement is a valid new incarnation on the same SDK scope");
    check(!elite::sameIncarnation(old->fingerprint,old,next)&&!elite::sameIncarnation(old->fingerprint,next,next),
        "same IDs, slot and root install timestamps cannot substitute for the old arrival and child generation");
    check(!elite::withinCreate(old->fingerprint,134409057695551272ULL,134409057697000000ULL,134409057711000000ULL),
        "a later create reply cannot borrow timestamps of the old arrival");
    check(!elite::scope(eliteRoot,"HM_0000",1)&&!elite::scope(eliteRoot,"HM_1234",0)&&!elite::scope(win5Root,"HM_0000",0),
        "mismatched token or slot and physical roots do not enter the Elite reader");
    reader.extra=true;
    check(!elite::readPresent(reader,*scope),"unknown extra child on the root refuses partial ownership");
    reader.extra=false;reader.missingArrival=true;
    check(!elite::readPresent(reader,*scope),"an unreadable arrival timestamp cannot become an install witness");
    reader.missingArrival=false;reader.changed=true;reader.locations=0;
    check(!elite::readPresent(reader,*scope),"a root which relocates during the scan cannot yield a fingerprint");

    Environment published;
    auto oldOrigin=origin("vm-elite-witness-old","elite",false);
    oldOrigin.host={1180,"134409051570662080"};
    auto replacement=origin("vm-elite-witness-replacement","elite",false);
    replacement.host={2336,"134409057695551272"};
    const std::string boot="windows-volatile-v2|{00000000-0000-0000-0000-000000000001}";
    const elite::CreateProof oldProof{old->fingerprint,"80970624BCF84DE5BD72E8E2B26E7DDE",boot,1};
    need(next.has_value(),"qualified replacement fingerprint required");
    const elite::CreateProof newProof{next->fingerprint,"7A63D8D760464E89ABBDF55E6662E45B",boot,2};
    reader.changed=false;reader.rootTimes=oldRoot;reader.childTimes=oldChild;
    unsigned ownerReads=0;
    bool changeOwner=false,retire=false;
    const auto collect=[&]{
        ownerReads=0;
        return elite::capture([&]() -> std::optional<elite::SdkOwner> {
            ++ownerReads;
            return elite::SdkOwner{changeOwner&&ownerReads==2?newProof.ownerToken:oldProof.ownerToken,*scope};
        },reader,[&]{return !(retire&&ownerReads>0);},134409051570662080ULL,134409051571000000ULL,
            boot,1,[]{return 134409051580000000ULL;});
    };
    check(collect()==oldProof&&ownerReads==2,"accepted Elite capture must bind both observations of the same live owner");
    changeOwner=true;
    check(!collect()&&ownerReads==2,"same root and slot cannot save a witness after the owner token changes");
    changeOwner=false;retire=true;
    check(!collect()&&ownerReads==1,"retired capture stops before the endpoint read and cannot publish");
    const auto legacyBirth=std::stoull(oldOrigin.host.creationTime);
    const auto freshBirth=newRoot.lastArrival;
    const auto collectRetired=[&](auto&& readOwner, std::uint64_t birth=0){
        return elite::captureRetired(readOwner,reader,[]{return true;},legacyBirth,birth?birth:freshBirth,boot);
    };
    const auto sameOwner=[&]() -> std::optional<elite::SdkOwner>{
        return elite::SdkOwner{oldProof.ownerToken,*scope};
    };
    const auto retiredProof=collectRetired(sameOwner);
    need(retiredProof.has_value(),"same retired SDK owner and old PnP arrivals produce a scoped candidate");
    check(retiredProof->recoveredRetiredOwner&&retiredProof->sequence==0&&
          retiredProof->fingerprint==oldProof.fingerprint,
        "reconstructed proof does not claim a create receipt");
    auto invalidProof=*retiredProof;invalidProof.recoveredRetiredOwner=false;
    check(!elite::valid(invalidProof),"zero sequence is accepted only with explicit retired-owner provenance");
    check(!collectRetired([]{return std::optional<elite::SdkOwner>{};})&&
          !collectRetired(sameOwner,oldChild.lastArrival),"unknown owner or child arriving at the current process birth refuses history");
    unsigned retiredCandidateReads=0;
    check(!collectRetired([&]() -> std::optional<elite::SdkOwner>{
        return elite::SdkOwner{++retiredCandidateReads==1?oldProof.ownerToken:newProof.ownerToken,*scope};
    })&&retiredCandidateReads==2,"an owner that changes while reading the pair cannot be recovered");
    const auto& exactScope=oldProof.fingerprint.endpoint;
    const auto observeOld=[&](elite::RetiredOwnerCensus& scan){
        return scan.observe(oldProof.ownerToken,oldOrigin.host,exactScope.token,exactScope.index,exactScope.root,true);
    };
    elite::RetiredOwnerCensus alone(oldProof,oldOrigin.host);
    check(alone.observe(newProof.ownerToken,replacement.host,"HM_0001",1,
          "SWD\\HIDMAESTRO_VID_045E_PID_0B00&IG_00\\HM_0001",true)&&
          !alone.complete(true,ERROR_FILE_NOT_FOUND)&&observeOld(alone)&&alone.complete(true,ERROR_FILE_NOT_FOUND),
        "retired owner requires the exact historical row; an unrelated complete row does not block it");
    check(!alone.complete(false,ERROR_FILE_NOT_FOUND)&&!alone.complete(true,ERROR_SEM_TIMEOUT)&&
          !alone.complete(true,ERROR_ACCESS_DENIED),"partial census, held owner pipe, and unknown absence each refuse");
    check(!observeOld(alone)&&!alone.complete(true,ERROR_FILE_NOT_FOUND),"repeated historical owner row is ambiguous");
    const auto otherRoot="SWD\\HIDMAESTRO_VID_045E_PID_0B00&IG_00\\HM_0001";
    const tr::ProcessIdentity reusedPid{oldOrigin.host.pid,replacement.host.creationTime};
    struct OwnerConflict { const char* name; std::string owner; tr::ProcessIdentity process;
        std::string token; std::uint32_t index; std::string root; bool eliteUmdf; };
    const OwnerConflict conflicts[]={
        {"same root, different token and index",newProof.ownerToken,replacement.host,"HM_0001",1,exactScope.root,true},
        {"same token, different root and index",newProof.ownerToken,replacement.host,exactScope.token,1,otherRoot,true},
        {"same index, different root and token",newProof.ownerToken,replacement.host,"HM_0001",exactScope.index,otherRoot,true},
        {"same PID but different birth",oldProof.ownerToken,reusedPid,exactScope.token,exactScope.index,exactScope.root,true},
        {"old owner token moved to another endpoint",oldProof.ownerToken,replacement.host,"HM_0001",1,otherRoot,true},
        {"old process under a different owner token",newProof.ownerToken,oldOrigin.host,"HM_0001",1,otherRoot,true},
        {"old owner with unknown profile or backend",oldProof.ownerToken,oldOrigin.host,exactScope.token,exactScope.index,exactScope.root,false},
    };
    for(const auto& row:conflicts){
        elite::RetiredOwnerCensus conflict(oldProof,oldOrigin.host);
        check(!conflict.observe(row.owner,row.process,row.token,row.index,row.root,row.eliteUmdf)&&
              !observeOld(conflict)&&!conflict.complete(true,ERROR_FILE_NOT_FOUND),
              row.name);
    }
    unsigned retiredOwnerReads=0;
    auto pair=elite::readRetiredPair(oldProof,[&]{++retiredOwnerReads;return true;},reader,[]{return true;});
    check(pair&&pair->fingerprint==oldProof.fingerprint&&retiredOwnerReads==2,
        "both owner observations enclose the exact PnP reads");
    retiredOwnerReads=0;
    check(!elite::readRetiredPair(oldProof,[&]{return ++retiredOwnerReads==1;},reader,[]{return true;})&&
          retiredOwnerReads==2,"late owner mismatch invalidates the exact PnP readback");
    retiredOwnerReads=0;
    check(!elite::readRetiredPair(oldProof,[&]{++retiredOwnerReads;return true;},reader,[&]{return retiredOwnerReads==0;})&&
          retiredOwnerReads==1,"retirement during the first owner observation prevents the census");
    retiredOwnerReads=0;reader.rootTimes=newRoot;reader.childTimes=newChild;
    check(!elite::readRetiredPair(oldProof,[&]{++retiredOwnerReads;return true;},reader,[]{return true;})&&
          retiredOwnerReads==1,"the old owner row does not authorize the same-ID new PnP incarnation");
    reader.rootTimes=oldRoot;reader.childTimes=oldChild;
    const auto witnessPath=published.directory+L"\\elite-create-witness.json";
    {
        auto witness=tr::Session::openEliteWitness(witnessPath,published.binding);
        check(witness.ready()&&!witness.saveEliteCreateProof(*published.session->record(),oldOrigin,oldProof),
            "an unreserved create cannot mint an Elite sidecar");
        published.addTarget(oldOrigin);
        const auto main=read(published.file);
        check(witness.saveEliteCreateProof(*published.session->record(),oldOrigin,oldProof)&&read(published.file)==main,
            "the exact Elite reservation permits an atomic sidecar write without mutating the canonical ledger");
        const auto bytes=read(witnessPath);
        const auto rev=witness.record()->revision;
        check(witness.saveEliteCreateProof(*published.session->record(),oldOrigin,oldProof)&&witness.record()->revision==rev,
            "repeated identical publication is idempotent");
        check(!witness.saveEliteCreateProof(*published.session->record(),oldOrigin,newProof)&&read(witnessPath)==bytes,
            "the same reservation cannot be rebound to a different incarnation");
        check(tr::load(witnessPath,published.binding).state==tr::LoadState::Invalid,
            "an Elite proof sidecar is never an ordinary target-return ledger");
    }
    published.reopen();
    auto witness=tr::Session::openEliteWitness(witnessPath,published.binding);
    const auto saved=tr::matchingEliteWitness(*published.session->record(),oldOrigin,*witness.record());
    check(saved&&*saved==oldProof,"the exact Elite origin and immutable generation survive a durable reopen");
    using Lease=reclaimClaim::Lease<Environment::ClaimPort>;
    using Reclaim=Environment::Reclaim;
    const auto& ledger=*published.session->record();
    const auto& sidecar=*witness.record();
    const auto savedLedgerBytes=read(published.file),savedWitnessBytes=read(witnessPath);
    const auto current=[] {return true;};
    Environment::ClaimPort claimed;
    {
        auto exact=Lease::acquireElite(claimed,ledger,oldOrigin,sidecar,boot,current);
        check(exact&&exact->active()&&claimed.trail=="IXP"&&claimed.legacyProbes==1,
            "the precise same-boot Elite witness acquires identity, index and PnP in SDK order");
    }
    check(claimed.trail=="IXPpxi"&&!claimed.pnpCurrent(),"the exact Elite lease releases in reverse order");
    const std::string otherBoot="windows-volatile-v2|{00000000-0000-0000-0000-000000000002}";
    auto invalid=sidecar;
    invalid.obligations.front().eliteCreateProof->fingerprint.endpoint.index=1;
    Environment::ClaimPort denied;
    check(!Lease::acquireElite(denied,ledger,oldOrigin,sidecar,otherBoot,current)&&
          !Lease::acquireElite(denied,ledger,replacement,sidecar,boot,current)&&
          !Lease::acquireElite(denied,ledger,oldOrigin,invalid,boot,current)&&denied.trail.empty(),
        "different boot, same-ID replacement and mismatched index each reject before acquiring any claim");
    for(const auto& [mode,trail]:std::initializer_list<std::pair<Reclaim,const char*>>{
            {Reclaim::SameIdLiveOwner,"I"},{Reclaim::IndexContended,"IXi"},
            {Reclaim::PnpContended,"IXPxi"},{Reclaim::LegacyOccupied,"IXPpxi"},{Reclaim::LegacyUnknown,"IXPpxi"}}){
        Environment::ClaimPort refused;
        refused.mode=mode;
        check(!Lease::acquireElite(refused,ledger,oldOrigin,sidecar,boot,current)&&
              refused.trail==trail&&!refused.pnpCurrent(),
            "Elite denies competition or unknown exclusivity and returns every acquired resource");
    }
    Environment::ClaimPort retired;
    check(!Lease::acquireElite(retired,ledger,oldOrigin,sidecar,boot,[&]{return retired.trail.empty();})&&
          retired.trail=="Ii"&&!retired.pnpCurrent(),"retired Elite work cannot acquire the next claim");
    check(read(published.file)==savedLedgerBytes&&read(witnessPath)==savedWitnessBytes,
        "Elite claim success and refusal do not mutate the ledger or witness");
    observation["eliteClaimQualification"]={{"matchedSameBoot",true},{"rejectedCrossBootAndReplacement",true},
        {"contendedOrUnknownControls",5},{"realClaims",false},{"deviceRemoval",false}};
    published.addTarget(replacement);
    check(!tr::matchingEliteWitness(*published.session->record(),replacement,*witness.record())&&
        !witness.saveEliteCreateProof(*published.session->record(),replacement,newProof),
        "same-ID replacement cannot borrow the witness or overwrite a still-unsettled duty");
    need(published.session->consumeOrigin(published.revision(),oldOrigin),"original private settlement test precondition");
    check(!tr::matchingEliteWitness(*published.session->record(),oldOrigin,*witness.record())&&
        witness.saveEliteCreateProof(*published.session->record(),replacement,newProof),
        "a retired obligation loses the sidecar binding; a distinct admitted replacement may publish its own witness");

    namespace reclaim=tr::eliteReclaim;
    using Fence=tr::EliteReclaimState;
    using Outcome=reclaim::Outcome;
    J reclaimCases=J::array();
    for(const std::string mode:{"accepted","foreign-at-final-check","wrong-boot","no-restart-ack-late","reboot-required",
                               "second-absence-unknown","retire-after-first-absence","denied","arm-io-failed",
                               "ack-io-failed","commit-io-failed","definitively-unsent"}){
        Environment attempt;
        attempt.addTarget(oldOrigin);
        const auto ledgerBefore=*attempt.session->record();
        const auto bytesBefore=read(attempt.file);
        const auto sidePath=attempt.directory+L"\\elite-create-witness.json";
        unsigned confirmCalls=0,uninstalls=0,absences=0,commits=0;
        bool active=true,resuming=false;
        const auto current=[&]{return active;};
        const auto confirm=[&](const elite::CreateProof& p)->std::optional<elite::PresentPair>{
            ++confirmCalls;
            if(p!=oldProof)return {};
            return mode=="foreign-at-final-check"&&confirmCalls>1?next:old;
        };
        const auto absent=[&](const elite::Fingerprint& expected){
            check(expected==oldProof.fingerprint&&active,"absence census remains on the original exact target and context");
            ++absences;
            if(!resuming&&mode=="retire-after-first-absence")active=false;
            return resuming||mode!="second-absence-unknown"||absences!=2;
        };
        const auto commit=[&]{
            ++commits;
            return attempt.session->consumeOrigin(ledgerBefore.revision,oldOrigin);
        };
        std::unique_ptr<Handle> hold;
        reclaim::Result first;
        Fence persisted=Fence::None;
        {
            auto side=tr::Session::openEliteWitness(sidePath,attempt.binding);
            need(side.ready()&&side.saveEliteCreateProof(ledgerBefore,oldOrigin,oldProof),"write private Elite creation witness");
            if(mode=="commit-io-failed"||mode=="arm-io-failed"){
                const auto& path=mode=="commit-io-failed"?attempt.file:sidePath;
                hold=std::make_unique<Handle>(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr));
                need(hold->valid(),"block the exact private file's atomic replacement");
            }
            const auto uninstall=[&](DEVINST node,std::string_view id,const auto& final)->reclaimPnp::UninstallReply{
                check(node==old->root&&id==exactScope.root,"dispatch is bound to the old root only");
                if(!final()||mode=="definitively-unsent")return {};
                ++uninstalls;
                const auto onDisk=tr::load(sidePath,attempt.binding,tr::RecordRole::EliteWitness);
                check(onDisk.record&&onDisk.record->eliteReclaim==Fence::MayHaveIssued,
                    "exact write-ahead fence must already be durable at dispatch");
                if(mode=="no-restart-ack-late")active=false;
                if(mode=="ack-io-failed"){
                    hold=std::make_unique<Handle>(CreateFileW(sidePath.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr));
                    need(hold->valid(),"block acknowledgement persistence after write-ahead");
                }
                return {true,mode!="denied",mode=="reboot-required",static_cast<DWORD>(mode=="denied"?ERROR_ACCESS_DENIED:ERROR_SUCCESS)};
            };
            first=reclaim::run(side,ledgerBefore,oldOrigin,mode=="wrong-boot"?otherBoot:boot,current,confirm,uninstall,absent,commit);
            persisted=side.record()->eliteReclaim;
            if(persisted!=Fence::None){
                const auto disk=read(sidePath);
                const auto rev=side.record()->revision;
                check(side.saveEliteCreateProof(ledgerBefore,oldOrigin,oldProof)&&side.record()->revision==rev&&read(sidePath)==disk,
                    "an identical creation-witness receipt cannot erase the attempt fence");
                tr::Record rejected;
                check(!tr::decode(disk,rejected)&&!tr::decode(disk,rejected,nullptr,tr::RecordRole::PsWitness),
                    "Elite dispatch state is private to the Elite witness role");
            }
        }
        hold.reset();
        const bool dispatch=mode=="accepted"||mode=="no-restart-ack-late"||mode=="reboot-required"||
            mode=="second-absence-unknown"||mode=="retire-after-first-absence"||mode=="denied"||
            mode=="ack-io-failed"||mode=="commit-io-failed";
        const bool accepted=mode=="accepted"||mode=="second-absence-unknown"||
            mode=="retire-after-first-absence"||mode=="commit-io-failed";
        check(first.uninstall.issued==dispatch&&uninstalls==(dispatch?1u:0u),"each proven Elite origin dispatches at most once");
        check(persisted==(accepted?Fence::AcceptedNoRestart:dispatch?Fence::MayHaveIssued:Fence::None),
            "only a current accepted no-restart result advances the durable fence");
        check((first.outcome==Outcome::Settled)==(mode=="accepted")&&
            (mode=="accepted"?attempt.session->record()->obligations.empty():read(attempt.file)==bytesBefore),
            "first call only settles after two complete reads and a successful durable commit");
        if(!accepted)check(!absences&&!commits,"unaccepted dispatch and unsent cases cannot request absence or commit");
        if(persisted!=Fence::None){
            auto reopen=tr::Session::openEliteWitness(sidePath,attempt.binding);
            check(reopen.ready()&&reopen.record()->eliteReclaim==persisted,"phase is durable across an independent reopen");
            if(!attempt.session->record()->obligations.empty()){
                active=true;resuming=true;
                const auto priorUninstalls=uninstalls,priorAbsences=absences,priorCommits=commits;
                const auto repeat=reclaim::run(reopen,ledgerBefore,oldOrigin,boot,current,confirm,
                    [&](DEVINST,std::string_view,const auto&)->reclaimPnp::UninstallReply{++uninstalls;return {};},absent,commit);
                check(uninstalls==priorUninstalls&&!repeat.uninstall.issued,"an existing durable attempt never redispatches");
                check(accepted?(repeat.outcome==Outcome::Settled&&absences==priorAbsences+2&&commits==priorCommits+1&&
                    attempt.revision()==ledgerBefore.revision+1&&attempt.session->record()->obligations.empty()):
                    (repeat.outcome==Outcome::PendingReceipt&&absences==priorAbsences&&commits==priorCommits&&read(attempt.file)==bytesBefore),
                    "reopen resumes verification only for a durable accepted reply and settles exactly once");
            }
        }
        reclaimCases.push_back({{"mode",mode},{"dispatches",uninstalls},{"firstOutcome",static_cast<int>(first.outcome)},
            {"firstFence",static_cast<int>(persisted)},{"absenceReads",absences},{"commitCalls",commits},
            {"debtRemaining",!attempt.session->record()->obligations.empty()}});
    }
    observation["eliteReclaimFence"]=std::move(reclaimCases);

    struct EliteCold : Environment {
        using Route=elite::ReturnRoute;
        std::wstring sidePath=directory+L"\\elite-create-witness.json";
        std::string boot;
        std::function<void()> onSecondCensus;
        unsigned dispatched=0,verified=0,recovered=0;
        elite::ReturnCheck eliteReturnInfo(const tr::Obligation& group) {
            return reclaim::inspect(*record(),group,tr::load(sidePath,binding,tr::RecordRole::EliteWitness),boot);
        }
        bool targetOriginMaySettle(const tr::Obligation& group){
            if(!elite::targetGroup(group))return Environment::targetOriginMaySettle(group);
            const auto route=eliteReturnInfo(group).route;
            return route!=Route::Blocked&&route!=Route::VerifyAccepted;
        }
        bool targetAbsent(const std::vector<std::string>& ids){
            const bool absent=Environment::targetAbsent(ids);
            if(targetCalls==2&&onSecondCensus)onSecondCensus();
            return absent;
        }
        cold::ReclaimDispatch dispatchWin5EliteReclaim(const tr::Obligation& group,const elite::ReturnCheck& info,bool initiallyAbsent){
            if(info.route!=Route::VerifyAccepted&&(initiallyAbsent||lastCensus!=Fact::Alive))
                return cold::ReclaimDispatch::NotAdmitted;
            ++dispatched;
            if(info.route==Route::VerifyAccepted)++verified;
            if(info.route==Route::RecoverRetiredOwner)++recovered;
            check(elite::targetGroup(group)&&std::any_of(record()->obligations.begin(),record()->obligations.end(),
                [&](const auto& existing){return tr::sameOrigin(group.origin,existing.origin);}),
                "only the old Elite target is passed to the worker");
            return cold::ReclaimDispatch::Pending;
        }
    };
    J routeCases=J::array();
    for(const std::string mode:{"present-linked","accepted-linked","pending-absent","late-fence","missing-absent",
            "missing-present","foreign-present","unknown-pnp","retired","live-old-writer","unrelated-duty","old-boot-absent"}){
        EliteCold env;
        env.boot=mode=="old-boot-absent"?"windows-volatile-v2|{00000000-0000-0000-0000-000000000002}":boot;
        env.persona=mode=="present-linked"?"steamdeck":mode=="accepted-linked"?"dualsense-edge":"disabled";
        auto physical=oldOrigin;physical.transactionId="phys-elite-return";physical.physicalRoot=root;
        if(mode=="missing-present")env.addPath(physical); // Physical group precedes the target in the field.
        env.addTarget(oldOrigin);
        if(mode=="present-linked"||mode=="accepted-linked")env.addPath(physical);
        if(mode=="unrelated-duty"){physical.epoch++;env.addPath(physical);}
        const auto ledger=*env.record();
        const auto setFence=[&](Fence to){
            auto side=tr::Session::openEliteWitness(env.sidePath,env.binding);
            need(side.transitionEliteReclaim(ledger,oldOrigin,boot,Fence::None,Fence::MayHaveIssued),"arm exact private route witness");
            if(to==Fence::AcceptedNoRestart)
                need(side.transitionEliteReclaim(ledger,oldOrigin,boot,Fence::MayHaveIssued,to),"accept exact private route witness");
        };
        const bool missing=mode=="missing-absent"||mode=="missing-present";
        if(!missing){
            auto side=tr::Session::openEliteWitness(env.sidePath,env.binding);
            need(side.saveEliteCreateProof(ledger,oldOrigin,oldProof),"seed exact private return-route witness");
        }
        if(mode=="accepted-linked")setFence(Fence::AcceptedNoRestart);
        if(mode=="pending-absent"||mode=="old-boot-absent")setFence(Fence::MayHaveIssued);
        if(mode=="late-fence")env.onSecondCensus=[&]{setFence(Fence::MayHaveIssued);};
        const bool present=mode=="present-linked"||mode=="missing-present"||mode=="foreign-present"||
            mode=="retired"||mode=="unrelated-duty";
        if(present){env.target=Fact::Alive;env.matchedPsId=mode=="missing-present"?"":mode=="foreign-present"?B:oldProof.fingerprint.endpoint.root;}
        if(mode=="unknown-pnp")env.target=Fact::Unknown;
        if(mode=="live-old-writer")env.host=Fact::Alive;
        if(mode=="retired")env.retireOnCensus=1;
        const auto before=read(env.file);
        const auto result=cold::run(env);
        const bool recovery=mode=="missing-present";
        const bool completes=mode=="present-linked"||mode=="accepted-linked"||recovery;
        const bool dispatch=completes||mode=="foreign-present";
        const bool clean=mode=="missing-absent"||mode=="old-boot-absent";
        check(env.dispatched==(dispatch?1u:0u)&&env.verified==(mode=="accepted-linked"?1u:0u)&&
              env.recovered==(recovery?1u:0u),"the missing-witness paired startup reaches retired-owner recovery");
        check(result.clean()==clean&&env.consumeOrigins==(clean?1u:0u)&&!env.consumePaths&&!env.unhideCalls&&
            (clean?env.record()->obligations.empty():read(env.file)==before),
            "no ordinary settlement or physical write can overtake an unfinished Elite target");
        if(mode=="live-old-writer"||mode=="pending-absent")check(!env.targetCalls,"live writer and uncertain receipt veto before census");
        else if(!missing)check(env.census.at(0)==std::vector<std::string>{oldProof.fingerprint.endpoint.root,oldProof.fingerprint.child},
            "both exact old nodes reach the complete presence census");
        if(mode=="late-fence")check(result.reason==cold::Reason::TargetReclaimBootPending,
            "late fence is read at final generic settlement");
        if(dispatch)check(result.reason==cold::Reason::ContextRetired,"pending worker does not spend an original R3 observation");
        if(mode=="foreign-present"){
            unsigned writes=0;
            auto side=tr::Session::openEliteWitness(env.sidePath,env.binding);
            const auto refused=reclaim::run(side,ledger,oldOrigin,boot,[]{return true;},
                [&](const auto&){return next;}, // Same instance strings, a different owner/incarnation.
                [&](DEVINST,std::string_view,const auto&){++writes;return reclaimPnp::UninstallReply{};},
                [](const auto&){return false;},[]{return false;});
            check(refused.outcome==Outcome::PairUnproven&&!writes&&read(env.file)==before,
                "a family census may wake the worker but cannot clear a replacement");
        }
        if(recovery&&dispatch&&env.recovered){
            unsigned writes=0,absences=0;
            auto side=tr::Session::openEliteWitness(env.sidePath,env.binding);
            need(side.saveEliteCreateProof(ledger,oldOrigin,*retiredProof),"persist exact retired owner candidate in a private Session");
            const auto proofFile=tr::load(env.sidePath,env.binding,tr::RecordRole::EliteWitness);
            need(proofFile.record.has_value(),"retired-owner source round trips through the actual store");
            check(proofFile.record->obligations.front().eliteCreateProof==retiredProof,
                "round trip retains fingerprint and distinguishes legacy recovery from a create ACK");
            const auto current=[&]{return env.current()&&env.revision()==ledger.revision;};
            const auto lease=reclaimClaim::Lease<Environment::ClaimPort>::acquireEliteEndpoint(env.claimPort,*scope,current);
            need(lease!=nullptr,"retired proof claims only the matched SDK scope");
            const auto recoveredResult=reclaim::run(side,ledger,oldOrigin,boot,current,[&](const auto& selected){
                return elite::readRetiredPair(selected,[&]{
                    elite::RetiredOwnerCensus census(selected,oldOrigin.host);
                    return lease->legacyPipeAbsent()&&observeOld(census)&&census.complete(true,ERROR_FILE_NOT_FOUND);
                },reader,current);
            },[&](DEVINST node,std::string_view id,const auto& final){
                if(!final())return reclaimPnp::UninstallReply{};
                check(node==old->root&&id==scope->root&&side.record()->eliteReclaim==Fence::MayHaveIssued,
                    "recovered startup writes only the exact old root after the durable fence");
                ++writes;return reclaimPnp::UninstallReply{true,true,false,ERROR_SUCCESS};
            },[&](const auto& fingerprint){++absences;return lease->legacyPipeAbsent()&&fingerprint==oldProof.fingerprint;},
            [&]{return absences==2&&env.session->consumeOrigin(ledger.revision,oldOrigin);});
            check(recoveredResult.outcome==Outcome::Settled&&writes==1&&absences==2&&env.record()->obligations.size()==1,
                "paired legacy startup settles the stale target once and leaves the exact physical duty for return");
        }else if(completes&&!recovery){
            check(env.session->consumeOrigin(ledger.revision,oldOrigin)&&env.record()->obligations.size()==1,
                "modeled exact worker commit retains the linked physical duty");
        }
        if(completes&&(!recovery||env.recovered)){
            env.target=Fact::Proven;
            const auto follow=cold::run(env);
            check(follow.clean()&&env.consumePaths==1&&env.unhideCalls==1&&env.dispatched==1&&
                env.record()->obligations.empty(),"existing physical return follows only after exact old target commit");
        }
        routeCases.push_back({{"mode",mode},{"dispatches",env.dispatched},{"verificationDispatches",env.verified},{"recoveredOwnerDispatches",env.recovered},{"initialReason",cold::reasonName(result.reason)}});
    }
    observation["eliteColdReturnRoutes"]=std::move(routeCases);

    struct StartupPhysical : EliteCold {
        bool eligible=true,changeRecordDuringLink=false,promoteRoot=false;
        bool requireCensus=false;
        tr::Origin physical;
        bool startupPhysicalFallbackCurrent() const {
            return active && eligible && (requireCensus ? lastCensus!=Fact::Unknown : target==Fact::Alive);
        }
        bool linkedPhysicalPathProven(const std::string& rootId,const std::string& path){
            if(changeRecordDuringLink){
                changeRecordDuringLink=false;
                auto separate=origin("fallback-new-generation","elite",false);
                addTarget(separate);
            }
            return Environment::linkedPhysicalPathProven(rootId,path);
        }
        bool unhideStartupPhysicalPath(const std::string& path){
            if(promoteRoot&&path==physical.physicalRoot)
                need(session->markMayHaveIssued(revision(),physical,path),"arm only exact recorded root duty");
            return unhide(path);
        }
        bool finishStartupPhysicalFallback(const tr::Origin& returned){
            check(tr::sameOrigin(returned,physical),"refresh can select only the recorded physical origin");
            ++refreshCalls;
            return refreshAccepted;
        }
    };
    J fallbackCases=J::array();
    for(const std::string mode:{"elite","dualsense-edge","steamdeck","root-refresh","mixed-flow","reserved",
            "foreign-child","target-overlap","live-owner","writer-unknown","not-startup","target-unknown",
            "visibility-unknown","changed-ledger","unhide-failed","refresh-failed","virtual-usb"}){
        StartupPhysical env;
        env.persona=mode=="dualsense-edge"||mode=="steamdeck"?mode:"elite";
        auto target=origin("fallback-target",env.persona,false);
        env.physical=target;
        env.physical.transactionId="fallback-physical";
        env.physical.physicalRoot=mode=="virtual-usb"?"USB\\VID_28DE&PID_1205\\fixture":root;
        if(mode=="mixed-flow")++target.epoch;
        const auto rootId=env.physical.physicalRoot;
        env.hidden={rootId,A,B};
        env.target=mode=="target-unknown"?Fact::Unknown:Fact::Alive;
        env.host=mode=="live-owner"?Fact::Alive:Fact::Proven;
        env.cli=mode=="writer-unknown"?Fact::Unknown:Fact::Proven;
        env.eligible=mode!="not-startup";
        env.visibilityKnown=mode!="visibility-unknown";
        env.changeRecordDuringLink=mode=="changed-ledger";
        env.apply=mode!="unhide-failed";
        env.ack=false; // Matching readback can settle after a lost reply.
        env.refreshAccepted=mode!="refresh-failed";
        env.promoteRoot=mode=="root-refresh"||mode=="refresh-failed";
        if(mode=="foreign-child")env.unlinkedPath=A;
        need(env.session->reservePath(env.revision(),env.physical,rootId,{true,true,true,true}),"seed exact issued root");
        need(env.session->reservePath(env.revision(),env.physical,A,{true,true,true,mode!="reserved"}),"seed exact child");
        env.addTarget(target);
        const auto oldBytes=read(env.file);
        const auto result=cold::returnStartupPhysicalFallback(env,{cold::State::Deferred,cold::Reason::TargetReclaimUnconfirmed},
            mode=="target-overlap"?std::vector<std::string>{A}:std::vector<std::string>{});
        check(!result.clean()&&env.consumeOrigins==0&&env.reclaimWrites==0,
            "physical fallback never settles a virtual target, issues target removal, or admits a new Host");
        if(mode=="elite"||mode=="dualsense-edge"||mode=="steamdeck"||mode=="root-refresh"){
            check(result.reason==cold::Reason::PhysicalReturnedTargetStillPresent&&env.unhideCalls==2&&env.refreshCalls==1&&
                env.consumePaths==2&&env.hidden==std::vector<std::string>{B}&&env.record()->obligations.size()==1&&
                tr::sameOrigin(env.record()->obligations.front().origin,target),"same-run physical duties return and virtual duty stays durable");
        }else if(mode=="unhide-failed"||mode=="refresh-failed"){
            check(env.unhideCalls==(mode=="unhide-failed"?1U:2U)&&!env.consumePaths&&env.record()->obligations.size()==2,
                "visibility or refresh failure retains the physical and virtual duties");
            if(mode=="refresh-failed")check(cold::rootReturnRecorded(env.record()->obligations.front()),"failed refresh retains durable root duty");
        }else{
            check(!env.unhideCalls&&!env.refreshCalls&&!env.consumePaths&&env.hidden==std::vector<std::string>{rootId,A,B},
                "unproven or retired history cannot touch the hidden set or settle duties");
            if(mode!="changed-ledger")check(read(env.file)==oldBytes,"negative case retains original bytes");
        }
        env.verifySafety();
        fallbackCases.push_back({{"mode",mode},{"result",env.observe(result)}});
    }
    observation["startupPhysicalFallback"]=std::move(fallbackCases);

    J fencedFallbackCases=J::array();
    for(const std::string mode:{"present","absent","unknown","retired"}){
        StartupPhysical env;
        env.boot=boot;
        env.persona="steamdeck";
        env.requireCensus=true;
        env.target=mode=="absent"?Fact::Proven:mode=="unknown"?Fact::Unknown:Fact::Alive;
        if(mode=="retired")env.retireOnCensus=1;
        env.physical=oldOrigin;
        env.physical.transactionId="fenced-physical";
        env.physical.physicalRoot=root;
        env.hidden={root,A,B};
        need(env.session->reservePath(env.revision(),env.physical,root,{true,true,true,true}),"seed issued physical root beside fenced target");
        need(env.session->reservePath(env.revision(),env.physical,A,{true,true,true,true}),"seed issued physical child beside fenced target");
        env.addTarget(oldOrigin);
        {
            auto side=tr::Session::openEliteWitness(env.sidePath,env.binding);
            const auto ledger=*env.record();
            need(side.saveEliteCreateProof(ledger,oldOrigin,oldProof),"seed matching Elite create witness");
            need(side.transitionEliteReclaim(ledger,oldOrigin,boot,Fence::None,Fence::MayHaveIssued),
                "persist outstanding uninstall fence before boot fallback");
        }
        const auto fenceBytes=read(env.sidePath);
        const auto ledgerBytes=read(env.file);
        const auto first=cold::run(env);
        check(first.reason==cold::Reason::TargetReclaimBootPending && env.targetCalls==0 &&
            env.unhideCalls==0 && read(env.file)==ledgerBytes,"nonfinal fenced observation has no census or mutation");
        auto result=cold::run(env,true);
        result=cold::returnStartupPhysicalFallback(env,std::move(result),
            env.census.empty()?std::vector<std::string>{}:env.census.front().get<std::vector<std::string>>());
        const bool owned=mode=="present"||mode=="absent";
        check(env.targetCalls==1 && env.census.front()==J::array({oldProof.fingerprint.endpoint.root,oldProof.fingerprint.child}),
            "final fenced observation checks the exact historical pin once");
        check(!result.clean() && !env.dispatched && !env.consumeOrigins && read(env.sidePath)==fenceBytes,
            "physical recovery cannot spend or clear the existing virtual-target fence");
        if(owned){
            check(result.reason==cold::Reason::PhysicalReturnedTargetStillPresent && env.unhideCalls==2 &&
                env.consumePaths==2 && env.record()->obligations.size()==1 &&
                tr::sameOrigin(env.record()->obligations.front().origin,oldOrigin) && env.hidden==std::vector<std::string>{B},
                "known census returns only exact physical keys while the target fence stays active");
            check(cold::run(env).reason==cold::Reason::TargetReclaimBootPending,
                "reopening the target route after physical return still observes its saved fence");
        }else{
            check(!env.unhideCalls && !env.consumePaths && read(env.file)==ledgerBytes,
                "unknown census or retired context cannot return physical keys");
        }
        env.verifySafety();
        fencedFallbackCases.push_back({{"mode",mode},{"result",env.observe(result)}});
    }
    observation["startupFencedPhysicalFallback"]=std::move(fencedFallbackCases);

    J remainingPhysicalCases=J::array();
    for(const std::string mode:{"present","refresh","unknown","live-writer","root-unrecorded","target-overlap"}){
        StartupPhysical env;
        env.physical=oldOrigin;
        env.physical.transactionId="after-target-return-physical";
        env.physical.physicalRoot=root;
        env.hidden={root,A,B};
        env.requireCensus=true;
        env.target=mode=="unknown"?Fact::Unknown:Fact::Alive;
        if(mode=="live-writer")env.host=Fact::Alive;
        env.promoteRoot=mode=="refresh";
        if(mode!="root-unrecorded")
            need(env.session->reservePath(env.revision(),env.physical,root,{true,true,true,true}),"record exact dispatched physical root");
        need(env.session->reservePath(env.revision(),env.physical,A,{true,true,true,true}),"record exact dispatched physical child");
        env.addTarget(oldOrigin);
        need(env.session->consumeOrigin(env.revision(),oldOrigin),"model the exact reclaimer's target-only commit");
        const auto before=read(env.file);
        auto result=cold::run(env,true);
        result=cold::returnStartupPhysicalFallback(env,std::move(result),
            mode=="target-overlap"?std::vector<std::string>{A}:std::vector<std::string>{});
        const bool allowed=mode=="present"||mode=="refresh";
        check(!result.clean() && env.dispatched==0 && env.reclaimWrites==0,
            "remaining physical-only history cannot authorize virtual work on a different endpoint");
        if(allowed){
            check(env.unhideCalls==2 && env.consumePaths==2 && env.refreshCalls==1 &&
                env.record()->obligations.empty() && env.hidden==std::vector<std::string>{B},
                "target-only commit must not strand the exact remaining physical paths");
        }else{
            check(!env.unhideCalls && !env.consumePaths && read(env.file)==before,
                "an unknown observation, live writer or incomplete physical proof preserves the record");
        }
        env.verifySafety();
        remainingPhysicalCases.push_back({{"mode",mode},{"result",env.observe(result)}});
    }
    observation["startupRemainingPhysicalFallback"]=std::move(remainingPhysicalCases);
});}
#ifdef YMCC_FIXTURE_PS_CREATE_RECEIPT
J verifyCreateReceiptToColdOff(bool win4=false){
    auto& producer=ymcc::inputHost::targetReturnRuntime::state;
    const auto priorModel=g_machineIdentity;
    if(win4){g_machineIdentity.deviceClass="HandheldCompanion.Devices.GPDWin4";g_machineIdentity.product="G1618-04";}
    J rows=J::array();
    for(const std::string mode:{"prepare","recreate","ownership-query","other-sequence","stale-power",
                                 "stale-intent","host-exited","steamdeck","elite"}){
        if(win4&&mode!="prepare"&&mode!="recreate")continue;
        Environment env;
        env.session.reset();
        fixtureCreateRecordPath=env.file;
        fixtureCreateOwner=origin("",mode=="steamdeck"||mode=="elite"?mode:"dualsense-edge",false);
        fixtureCreatePower=1;fixtureCreateCurrent=true;fixtureCreateHostLive=true;fixtureCreateReads=0;
        g_inputHostVirtualIntentRevision.store(1);
        fixtureCreateClock=observedPsPair.root.first-100;
        producer={};
        const auto& owner=*fixtureCreateOwner;
        const char* command=mode=="recreate"?"RECREATE_TARGET":"PREPARE_TARGET";
        g_psEndpointOwnership.hello(J{{"psEndpointOwnershipVersion",1}},
            {owner.hostInstanceId,owner.runId,owner.targetId,owner.persona,owner.epoch});
        need(inputHostTargetReturnBeforeCreateLocked(command,47),"actual create reservation succeeds");
        const auto reserved=tr::load(env.file,env.binding);
        check(reserved.state==tr::LoadState::Valid&&reserved.record&&reserved.record->obligations.size()==1&&
            !reserved.record->obligations.front().acceptedPsPin,"creation first persists one intent without a pin");
        const auto witness=env.directory+L"\\ps-install-witness.json";
        fixtureCreateClock=observedPsPair.root.last+100;
        auto receipt=J{{"ok",true},{"status","target-prepared"},{"command",command},{"sequence",47},
            {"hostInstanceId",owner.hostInstanceId},{"runId",owner.runId},{"targetId",owner.targetId},
            {"epoch",owner.epoch},{"persona",owner.persona}};
        receipt["psEndpointOwnership"]=receipt;
        receipt["psEndpointOwnership"].update(J{{"schemaVersion",1},{"source","sdk-instance-id-and-cm-subtree"},
            {"complete",true},{"bindingGeneration",1},{"sdkRootInstanceId",win5Pin.sdkRootInstanceId},
            {"hidInstanceIds",win5Pin.hidInstanceIds}});
        if(mode=="ownership-query"){receipt["command"]="QUERY_TARGET_OWNERSHIP";receipt["status"]="target-ownership";}
        if(mode=="other-sequence")receipt["sequence"]=46;
        if(mode=="stale-power")++fixtureCreatePower;
        if(mode=="stale-intent")g_inputHostVirtualIntentRevision.fetch_add(1);
        if(mode=="host-exited")fixtureCreateHostLive=false;
        const bool ps=owner.persona=="dualsense-edge";
        check(g_psEndpointOwnership.accept(receipt)==ps,"only PS ownership State accepts the PS observation");
        inputHostTargetReturnAcceptPsLocked(receipt);
        const bool shouldWitness=mode=="prepare"||mode=="recreate";
        if(shouldWitness){
            const auto first=std::filesystem::is_regular_file(witness)?read(witness):std::string{};
            inputHostTargetReturnAcceptPsLocked(receipt);
            check(!first.empty()&&std::filesystem::is_regular_file(witness)&&read(witness)==first,
                "duplicate accepted create cannot replace its witness");
        }
        producer={};env.reopen();
        const auto stored=tr::load(witness,env.binding,tr::RecordRole::PsWitness);
        const auto* canonical=env.session->record();
        need(canonical&&canonical->obligations.size()==1,"read back one persisted intent");
        check(canonical->obligations.front().acceptedPsPin.has_value()==ps,
            "later PS observation can store a pin; non-PS receipts cannot");
        check((stored.record&&tr::matchingPsWitness(*canonical,canonical->obligations.front(),*stored.record))==shouldWitness,
            "only the original current create receipt can authorize matching independent evidence");
        check(fixtureCreateReads==(shouldWitness?1u:0u),"stale and non-PS receipts never probe install metadata");
        env.exactWin5=nativeForegroundIsExactWin5();
        env.knownWin4=!env.exactWin5&&ymcc::inputHost::targetReturnRuntime::psColdReclaimModelSupported();
        env.win5Off=!win4;env.target=Fact::Alive;env.matchedPsId=win5Pin.sdkRootInstanceId;
        env.reclaim=Environment::Reclaim::Owned;
        env.reclaimRequiresCreateWitness=true;env.reclaimWitnessFile=witness;
        const auto before=read(env.file);
        const auto result=cold::run(env);
        check(result.clean()==shouldWitness&&env.reclaimWrites==(shouldWitness?1u:0u)&&
            env.consumeOrigins==(shouldWitness?1u:0u),"OFF can settle exactly once only with a matching creation witness");
        check(shouldWitness?(env.reclaimReadbacksHeld==2&&env.reclaimCommitHeld&&env.session->record()->obligations.empty()):
            read(env.file)==before,"OFF requires two complete reads under the exact claim; refusal preserves debt");
        check(!env.unhideCalls&&!env.refreshCalls&&!env.consumePaths&&env.persona=="disabled",
            "target-only OFF cannot modify physical paths or replace player intent");
        rows.push_back({{"mode",mode},{"originPersona",owner.persona},{"witness",stored.state==tr::LoadState::Valid},
            {"reads",fixtureCreateReads},{"removes",env.reclaimWrites},{"cold",env.observe(result)}});
        if(shouldWitness){
            env.reopen();
            const auto revision=env.revision();
            const auto beforeRepeat=read(env.file);
            const auto repeat=cold::run(env);
            check(repeat.clean()&&!repeat.settledOrigins&&env.reclaimWrites==1&&env.consumeOrigins==1&&
                env.revision()==revision&&read(env.file)==beforeRepeat,"repeated OFF never reissues a settled reclaim");
            rows.back()["repeatOff"]=env.observe(repeat);
        }
    }
    fixtureCreateOwner.reset();
    g_machineIdentity=priorModel;
    return rows;
}
#endif
J verifyLegacyInstallationHistory(){
    namespace history=tr::psLegacyHistory;
    using Status=history::Status;
    auto historical=origin("r-13368-134407480874876939-13364-134407481482701011-1","dualsense-edge",false);
    historical.parent={13368,"134407480874876939"};historical.host={13364,"134407481482701011"};
    historical.runId="B1AF3975-39CD-422C-B50F-0DFE4B70EF5E";
    historical.hostInstanceId="b044fb75edde483397f04642c6b337b5";historical.targetId="ymcc-hidmaestro-gamepad";
    const tr::Obligation group{historical,{},win5Pin,true};
    const std::string before="2026/12/03 13:09:10.651",after="2026/12/03 13:09:10.821";
    const std::string call=R"("C:\YMCC Fixture\YeManInputHost.exe" --pipe "YeManInputHost-B1AF3975-39CD-422C-B50F-0DFE4B70EF5E" --nonce "12345678-90ab-cdef-1234-567890abcdef" --parent-pid 13368)";
    const auto section=[](const std::string& id,const std::string& command,const std::string& begin,const std::string& end){
        return ">>>  [Device Install (DiInstallDevice) - "+id+"]\r\n>>>  Section start "+begin+
            "\r\n      cmd: "+command+"\r\n<<<  Section end "+end+"\r\n<<<  [Exit status: SUCCESS]\r\n";
    };
    const auto toUtc=[](const SYSTEMTIME& local)->std::optional<std::uint64_t>{
        FILETIME wall{};if(!SystemTimeToFileTime(&local,&wall))return {};
        // The recorded field sample used UTC+8; production must prove its offset independently.
        return ((std::uint64_t(wall.dwHighDateTime)<<32)|wall.dwLowDateTime)-8ULL*3600*10'000'000;
    };
    const auto& sdkRoot=win5Pin.sdkRootInstanceId;
    const auto& child=win5Pin.hidInstanceIds.front();
    const auto exact=section(sdkRoot,call,before,after);
    auto newCall=call;newCall.replace(newCall.find(historical.runId),36,"B7D2F471-873B-4776-9F30-00365C709652");
    const auto older=section(sdkRoot,newCall,"2026/12/03 08:10:58.171","2026/12/03 08:10:58.500");
    const auto later=section(sdkRoot,newCall,"2026/12/04 19:56:19.504","2026/12/04 19:56:19.732");
    const auto childTail=">>>  [Delete Device - "+child+"]\n>>>  Section start 2026/12/03 13:09:11.000\n";
    const history::Log missing{history::Coverage::Missing,{}};
    const auto stable=[](std::string_view bytes){return history::Log{history::Coverage::Stable,bytes};};
    J rows=J::array();
    const auto verify=[&](const char* name,Status expected,const tr::Obligation& g,history::Log now,
                          history::Log archived,const timeline::PairFingerprint& pair){
        const auto answer=history::correlate(g,now,archived,pair,toUtc);
        check(answer.status==expected,name);
        if(answer.status!=Status::Corroborated)check(!answer.begin&&!answer.end,"rejected history projects no candidate window");
        rows.push_back({{"case",name},{"status",static_cast<int>(answer.status)},
                        {"begin",answer.begin},{"end",answer.end},{"mutationAuthorized",false}});
    };
    const auto positive=older+exact;
    verify("legacy exact root caller and both PnP timestamps corroborate",Status::Corroborated,group,stable(positive),missing,observedPsPair);
    verify("legacy older archived action does not contradict",Status::Corroborated,group,stable(exact),stable(older),observedPsPair);
    verify("legacy same ID new actual caller vetoes old origin",Status::Contradicted,group,stable(exact+later),missing,observedPsPair);
    verify("legacy later unfinished child action vetoes",Status::Contradicted,group,stable(exact+childTail),missing,observedPsPair);
    verify("legacy truncated log is incomplete",Status::Incomplete,group,stable(std::string_view(exact).substr(0,exact.size()-1)),missing,observedPsPair);
    verify("legacy unreadable archive is incomplete",Status::Incomplete,group,stable(exact),{},observedPsPair);
    verify("legacy archive containing the same caller vetoes",Status::Contradicted,group,stable(exact),stable(exact),observedPsPair);
    verify("legacy mismatched root caller is not enough",Status::Contradicted,group,stable(section(sdkRoot,newCall,before,after)),missing,observedPsPair);
    verify("legacy exact caller with wrong parent does not match",Status::Contradicted,group,stable(section(sdkRoot,call+"0",before,after)),missing,observedPsPair);
    verify("legacy extra command vetoes",Status::Contradicted,group,stable(section(sdkRoot,call+"\r\n  cmd: "+call,before,after)),missing,observedPsPair);
    verify("legacy invalid local calendar date does not match",Status::Contradicted,group,stable(section(sdkRoot,call,"2026/02/30 13:09:10.651",after)),missing,observedPsPair);
    verify("legacy oversized input is incomplete",Status::Incomplete,group,stable(std::string(history::detail::maxLine+1,'x')+"\n"),missing,observedPsPair);
    auto different=observedPsPair;different.child.first+=10'000'000;different.child.last=different.child.first;
    verify("legacy same ID replacement fingerprint outside install vetoes",Status::Contradicted,group,stable(exact),missing,different);
    auto clock=group;clock.origin.host.creationTime="134407481508190000";
    verify("legacy installation predating host birth vetoes",Status::Contradicted,clock,stable(exact),missing,observedPsPair);
    auto wrong=group;wrong.origin.persona="steamdeck";
    verify("legacy never authorizes shared SteamDeck route",Status::Incomplete,wrong,stable(exact),missing,observedPsPair);
    wrong.origin.persona="elite";
    verify("legacy never authorizes shared Xbox Elite route",Status::Incomplete,wrong,stable(exact),missing,observedPsPair);
    struct Reader {
        std::vector<history::FileImage> replies;
        std::vector<bool> archives;
        history::FileImage read(bool archive){archives.push_back(archive);return replies.at(archives.size()-1);}
    };
    const history::FileImage currentImage{history::FileState::Present,exact,1,2,3},missingImage{history::FileState::Missing};
    const auto checkRead=[&](const char* name,std::vector<history::FileImage> images,size_t allow,
                             std::vector<bool> order,bool expected){
        Reader reader{std::move(images),{}};
        const auto snapshot=history::readStableHistory(reader,[&]{return reader.archives.size()<allow;});
        check(snapshot.stable()==expected,name);
        check(reader.archives==order,"legacy reader checks both paths without late reads");
        rows.push_back({{"case",name},{"stable",snapshot.stable()},{"mutationAuthorized",false}});
    };
    checkRead("legacy current log and missing archive stay stable",{currentImage,missingImage,missingImage,currentImage},5,{false,true,true,false},true);
    auto changed=currentImage;changed.bytes.front()='x';
    checkRead("legacy same-length content changes are refused",{currentImage,missingImage,missingImage,changed},5,{false,true,true,false},false);
    changed=currentImage;changed.index++;
    checkRead("legacy byte-equal file replacement is refused",{currentImage,missingImage,missingImage,changed},5,{false,true,true,false},false);
    checkRead("legacy archive appears during scan",{currentImage,missingImage,currentImage},5,{false,true,true},false);
    checkRead("legacy request expires before reopening the active log",{currentImage,missingImage,missingImage},3,{false,true,true},false);
    checkRead("legacy final recheck requires current request",{currentImage,missingImage,missingImage,currentImage},4,{false,true,true,false},false);
    checkRead("legacy missing current log refuses before archive",{missingImage},5,{false},false);

    const auto readback=[&](const char* name,history::Assessment expected,std::vector<history::OwnerState> owners,
                            bool changePair,bool changeHistory,bool retireBeforeLast,size_t expectedReads){
        auto paired=ScopedPairReader{};
        auto updated=currentImage;
        if(changeHistory)++updated.index;
        Reader source{{currentImage,missingImage,missingImage,currentImage,updated,missingImage,missingImage,updated},{}};
        size_t reads=0;
        const auto owner=[&](){
            if(changePair&&reads==1)++paired.pair.root.last;
            return owners.at(reads++);
        };
        const auto active=[&](){return !retireBeforeLast||source.archives.size()<8;};
        const auto result=history::readRetiredCandidate(group,paired,source,toUtc,active,owner);
        check(result.state==expected,name);
        check(result.fingerprint.has_value()==(expected==history::Assessment::Corroborated),"legacy readback projects a fingerprint only for corroborated pair");
        check(source.archives.size()==expectedReads,"legacy readback stops on uncertainty with bounded log opens");
        rows.push_back({{"case",name},{"assessment",static_cast<int>(result.state)},{"mutationAuthorized",false}});
    };
    using Owner=history::OwnerState;using Assessment=history::Assessment;
    const std::vector<Owner> quietOwners(3,Owner::ExactHistoricalClaimAbsent);
    readback("legacy exact retired owner and unchanged native snapshots",Assessment::Corroborated,quietOwners,false,false,false,8);
    readback("legacy absent or unreadable owner is not retired proof",Assessment::Deferred,{Owner::Unknown},false,false,false,0);
    readback("legacy same ID observed under foreign owner is refused",Assessment::Deferred,{Owner::ForeignOrActive},false,false,false,0);
    readback("legacy owner changed during log scan",Assessment::Deferred,{Owner::ExactHistoricalClaimAbsent,Owner::ForeignOrActive},false,false,false,4);
    readback("legacy identity changes across reads under the same owner",Assessment::Deferred,quietOwners,true,false,false,8);
    readback("legacy history path rotated between stable batches",Assessment::Deferred,quietOwners,false,true,false,8);
    readback("legacy owner changed at last admission fence",Assessment::Deferred,{Owner::ExactHistoricalClaimAbsent,Owner::ExactHistoricalClaimAbsent,Owner::ForeignOrActive},false,false,false,8);
    readback("legacy off or reopen ticket expires during the final scan",Assessment::Deferred,quietOwners,false,false,true,8);
    // Real field observation shape; arbitrary extra matching rows cannot
    // promote the projected read-only classification to a retired owner.
    const tr::psOwnerEvidence::Binding binding{1744,historical,win5Pin};
    const auto scope=tr::psOwnerEvidence::rootIdentity(sdkRoot);
    const auto ownerMatch=[&](const auto& process,std::string_view id,std::wstring_view token,DWORD index){
        const auto* result=tr::psOwnerEvidence::matchTransport(binding,process,id,scope,token,index);
        return result?std::string_view(result):std::string_view{};
    };
    const tr::ProcessIdentity foreign{1234,"134407481482701015"};
    check(ownerMatch(historical.host,sdkRoot,L"hm_0000",0)=="historical-host-and-instance",
        "the old owner root token and transport index all agree");
    check(ownerMatch(foreign,"",L"HM_0000",1)=="same-instance-other-or-unknown-host"&&
           ownerMatch(foreign,"",L"HM_0001",0)=="same-instance-other-or-unknown-host",
        "a foreign SDK pre-PnP row without InstanceId still vetoes by token or transport index");
    check(ownerMatch(historical.host,sdkRoot,L"HM_0000",1)=="same-instance-other-or-unknown-host"&&
           ownerMatch(foreign,sdkRoot,L"HM_0001",1)=="same-instance-other-or-unknown-host"&&
           ownerMatch(foreign,"",L"HM_0001",1).empty(),
        "index disagreement and instance aliases refuse while an unrelated row is ignored");
    const J row={{"match","historical-host-and-instance"},{"claim","not-found"},{"claimWin32Error",2},
        {"ownerPid",13364},{"ownerBirth100ns","134407481482701011"},{"matchedHistoricalInstance",sdkRoot}};
    const auto ownerObservation=[&](const char* name,Owner expect,const J& matches,const char* status="observation-returned"){
        const auto result=history::classifyOwnerObservation(binding,{{"registryStatus",status},{"win32Error",0},{"matches",matches}});
        check(result==expect,name);
        rows.push_back({{"case",name},{"ownerState",static_cast<int>(result)},{"mutationAuthorized",false}});
    };
    ownerObservation("legacy exact historical SDK record and absent owner claim",Owner::ExactHistoricalClaimAbsent,J::array({row}));
    ownerObservation("legacy absent owner record is unknown",Owner::Unknown,J::array());
    ownerObservation("legacy owner scan budget expiry preserves uncertainty",Owner::Unknown,J::array({row}),"read-budget-reached");
    auto other=row;other["match"]="same-instance-other-or-unknown-host";
    ownerObservation("legacy foreign owner blocks historical match",Owner::ForeignOrActive,J::array({row,other}));
    other=row;other["claim"]="observed-held";
    ownerObservation("legacy expected owner still claiming is live",Owner::ForeignOrActive,J::array({other}));
    other=row;other["ownerBirth100ns"]="134407481482700000";
    ownerObservation("legacy PID reuse alone is not the historical owner",Owner::Unknown,J::array({other}));
    other=row;other["matchedHistoricalInstance"]=child;
    ownerObservation("legacy child-only SDK record is not exact root ownership",Owner::Unknown,J::array({other}));
    other=row;other["claimWin32Error"]=5;
    ownerObservation("legacy access denied is not an absent claim",Owner::Unknown,J::array({other}));
    ownerObservation("legacy duplicate historical owner is ambiguous",Owner::Unknown,J::array({row,row}));

    const std::string bootA="windows-volatile-v2|{00000000-0000-0000-0000-00000000001A}";
    const std::string bootB="windows-volatile-v2|{00000000-0000-0000-0000-00000000001B}";
    {
        using Route=reclaimPnp::Route;
        const auto loaded=[](tr::LoadState state,std::optional<tr::Record> record={}){
            tr::LoadResult result;result.state=state;result.record=std::move(record);return result;
        };
        Environment env;
        env.addTarget(historical);env.addPin(historical,win5Pin);env.reopen();
        const auto& original=*env.session->record();
        const auto missing=loaded(tr::LoadState::Missing),bad=loaded(tr::LoadState::Invalid),busy=loaded(tr::LoadState::RetryableIo);
        tr::Record empty;empty.machineBinding=original.machineBinding;
        const auto emptySaved=loaded(tr::LoadState::Valid,empty);
        const auto route=[&](const auto& w,const auto& f,std::string_view boot){
            return reclaimPnp::selectRoute(original,group,w,f,boot);
        };
        check(route(missing,missing,bootA)==Route::Legacy&&route(emptySaved,emptySaved,bootA)==Route::Legacy,
            "legacy worker requires a genuinely absent or empty creation witness");
        check(route(bad,missing,bootA)==Route::None&&route(busy,missing,bootA)==Route::None,
            "legacy worker cannot reinterpret unreadable creation evidence as absence");
        check(route(missing,bad,bootA)==Route::None&&route(missing,missing,"")==Route::None,
            "legacy worker needs readable fence and boot identity");
        tr::Record pending=empty;pending.psReclaimBoot=bootA;pending.obligations={group};
        const auto armed=loaded(tr::LoadState::Valid,pending);
        check(route(missing,armed,bootA)==Route::None&&route(missing,armed,bootB)==Route::Legacy,
            "legacy pending transaction cannot redispatch in the same boot");
        check(!reclaimPnp::legacyFenceAllowsSettlement(original,group,tr::LoadState::Valid,&pending,bootA)&&
               reclaimPnp::legacyFenceAllowsSettlement(original,group,tr::LoadState::Valid,&pending,bootB),
            "generic cold absence cannot bypass this transaction's same-boot fence");
        pending.obligations.front().origin.epoch++;
        check(!reclaimPnp::legacyFenceAllowsSettlement(original,group,tr::LoadState::Valid,&pending,bootB),
            "a mismatched record claiming the same transaction does not authorize settlement");
        pending.obligations.front().origin.transactionId="unrelated-settled-origin";
        check(reclaimPnp::legacyFenceAllowsSettlement(original,group,tr::LoadState::Valid,&pending,bootA)&&
               route(missing,loaded(tr::LoadState::Valid,pending),bootA)==Route::None,
            "a leftover fence for another origin is not a new removal authorization or a new absence veto");
    }
    for(const std::string mode:{"known-retired","foreign-before-dispatch","no-claim","restart-required",
                               "second-absence-unknown","late-ack","uninstall-denied","persistence-failed",
                               "canonical-commit-failed","committed-fence-clear-failed"}){
        Environment env;
        env.addTarget(historical);env.addPin(historical,win5Pin);env.reopen();
        const auto original=*env.session->record();
        const auto file=env.directory+L"\\legacy-fence.json";
        auto fence=tr::Session::openPsLegacyFence(file,env.binding);
        env.reclaimHeld=true;
        if(mode=="restart-required")env.reclaim=Environment::Reclaim::UninstallRestart;
        if(mode=="late-ack")env.reclaim=Environment::Reclaim::UninstallLate;
        if(mode=="uninstall-denied")env.reclaim=Environment::Reclaim::UninstallDenied;
        // Hold a valid old empty file without sharing delete, to force the
        // actual pre-dispatch atomic replacement to fail.
        std::unique_ptr<Handle> lock;
        if(mode=="persistence-failed"){
            tr::Record empty;empty.machineBinding=env.binding;
            std::string bytes;
            need(tr::encode(empty,bytes,nullptr,tr::RecordRole::PsLegacyFence),"encode empty legacy fence");
            raw(file,bytes);
            lock=std::make_unique<Handle>(CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr));
            need(lock->valid(),"lock the legacy fence mock file");
        }
        Environment::ReclaimLease::Port port(env);
        Reader source;
        for(int i=0;i<4;++i){
            source.replies.push_back(currentImage);source.replies.push_back(missingImage);
            source.replies.push_back(missingImage);source.replies.push_back(currentImage);
        }
        unsigned ownerReads=0,absences=0,commits=0;
        const auto current=[&]{return env.active&&env.reclaimHeld;};
        const auto sdk=[&]{
            ++ownerReads;
            if(mode=="no-claim")return Owner::Unknown;
            if(mode=="foreign-before-dispatch"&&ownerReads>=4)return Owner::ForeignOrActive;
            return Owner::ExactHistoricalClaimAbsent;
        };
        const auto attempted=reclaimPnp::runLegacyUninstall(port,source,toUtc,fence,original,group,bootA,current,sdk);
        const auto completion=reclaimPnp::finishLegacyUninstall(attempted,fence,original,group,bootA,current,[&]{
            return ++absences<2||mode!="second-absence-unknown";
        },[&]{
            ++commits;
            check(tr::psLegacyFenceBlocksAbsence(original,group,*fence.record(),bootA),
                "legacy fence still armed when canonical commit is attempted");
            if(mode=="canonical-commit-failed")return false;
            if(mode=="committed-fence-clear-failed"){
                lock=std::make_unique<Handle>(CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr));
                need(lock->valid(),"lock the armed fence through canonical commit");
            }
            return env.session->consumeOrigin(original.revision,historical);
        });
        const bool success=mode=="known-retired"||mode=="committed-fence-clear-failed";
        const bool issued=success||mode=="restart-required"||mode=="second-absence-unknown"||mode=="late-ack"||
            mode=="uninstall-denied"||mode=="canonical-commit-failed";
        check(attempted.uninstall.issued==issued&&env.reclaimWrites==(issued?1:0),"legacy exact target dispatch count");
        check(reclaimPnp::settled(completion)==success&&commits==(success||mode=="canonical-commit-failed"?1:0),
            "legacy only double absence plus committed canonical return settles");
        check((completion==reclaimPnp::Completion::SettledFenceRetained)==(mode=="committed-fence-clear-failed"),
            "legacy fence erase failure is distinct from canonical commit failure");
        check(env.session->record()->obligations.empty()==success,"legacy only verified settlement consumes the canonical debt");
        check(tr::psLegacyFenceBlocksAbsence(original,group,*fence.record(),bootA)==(issued&&mode!="known-retired"),
            "legacy uncertain dispatch or failed sidecar erase preserves same-boot fence");
        check(!tr::psLegacyFenceBlocksAbsence(original,group,*fence.record(),bootB),"legacy verified new boot does not inherit same-boot veto");
        if(issued&&!success){
            const auto saved=read(file);
            tr::Record rejected;
            check(!tr::decode(saved,rejected)&&!tr::decode(saved,rejected,nullptr,tr::RecordRole::PsWitness),
                "legacy crash fence is neither return ledger nor creation witness");
            check(!fence.setPsLegacyReclaimBoot(original,group,bootA,true)&&read(file)==saved,
                "legacy same-boot repeat cannot overwrite the uncertain attempt");
        }
        rows.push_back({{"case","legacy-dispatch/"+mode},{"issued",issued},{"ownerReads",ownerReads},
            {"absenceReads",absences},{"commits",commits},{"completion",static_cast<int>(completion)}});
    }
    return rows;
}
void win5PsColdOffCase(){runCase(win5PsColdOffName,[]{
    const auto legacyInstallationRows=verifyLegacyInstallationHistory();
#ifdef YMCC_FIXTURE_PS_CREATE_RECEIPT
    const auto createReceiptRows=verifyCreateReceiptToColdOff();
    const auto win4CreateReceiptRows=verifyCreateReceiptToColdOff(true);
#endif
    const auto seed=[](Environment& env,bool sameOwner=true){
        auto physical=origin("r-13368-134407480874876939-13364-134407481482701011-1","dualsense-edge");
        physical.parent={13368,"134407480874876939"};physical.host={13364,"134407481482701011"};
        physical.runId="B1AF3975-39CD-422C-B50F-0DFE4B70EF5E";physical.hostInstanceId="b044fb75edde483397f04642c6b337b5";
        physical.targetId="ymcc-hidmaestro-gamepad";physical.physicalRoot=win5Root;
        auto ps=physical;ps.transactionId.back()='2';ps.physicalRoot.clear();if(!sameOwner)ps.host.creationTime="134407481482701012";
        for(const auto& path:win5Paths)env.addPath(physical,path);
        env.addTarget(ps);env.addPin(ps,win5Pin);
        env.hidden=win5Paths;env.hidden.push_back(B);env.target=Fact::Alive;env.matchedPsId=win5Pin.sdkRootInstanceId;env.win5Off=true;env.reopen();
    };
    Environment env;seed(env);env.refreshAccepted=false;
    const auto original=read(env.file);const auto first=cold::run(env);
    check(!first.clean()&&env.hidden==std::vector<std::string>{B}&&env.unhideCalls==3,"visible historical PS must not strand the three owned physical keys");
    check(env.refreshCalls==1&&read(env.file)==original&&!env.consumePaths&&!env.consumeOrigins,"pending or failed physical refresh must not retire either duty");
    const auto firstObservation=env.observe(first);
    env.reopen();env.refreshAccepted=true;env.matchedPsId=win5Pin.hidInstanceIds[0];
    const auto returned=cold::run(env);
    check(!returned.clean()&&returned.settledPaths==3&&env.unhideCalls==3,"reopened OFF retries readback without repeating unhide and settles only physical keys");
    const auto remaining=env.session->record()->obligations;
    check(remaining.size()==1&&remaining[0].targetMayExist&&remaining[0].acceptedPsPin.has_value()&&!env.consumeOrigins,"PS debt survives the physical return and must still block a new target");
    const auto returnedObservation=env.observe(returned);

    // 16:37 lines 2251–2252; 23:23 lines 1556, 1559: this owned root was
    // hidden successfully, but the next process saw no remaining owned keys.
    Environment confirmed;seed(confirmed);confirmed.requireRootDutyForRefresh=true;
    const auto records=confirmed.session->record()->obligations;
    const auto physical=std::find_if(records.begin(),records.end(),[](const auto& group){return !group.origin.physicalRoot.empty();})->origin;
    const auto reserved=read(confirmed.file);const auto reservedRevision=confirmed.revision();
    auto unknownOrigin=physical;unknownOrigin.host.creationTime="134407481482701012";
    check(confirmed.session->rememberConfirmedWin5PsRootHide(physical,false,true)&&
        confirmed.session->rememberConfirmedWin5PsRootHide(physical,true,false)&&
        confirmed.session->rememberConfirmedWin5PsRootHide(unknownOrigin,true,true)&&read(confirmed.file)==reserved,
        "wrong model, missing root readback and another Host cannot promote historical paths");
    {
        Handle held(CreateFileW(confirmed.file.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
        need(held.valid(),"private replacement veto acquired");
        check(!confirmed.session->rememberConfirmedWin5PsRootHide(physical,true,true)&&
            confirmed.revision()==reservedRevision&&read(confirmed.file)==reserved,
            "failed root promotion preserves the existing durable record and reports failure");
    }
    {
        Environment childOnly;childOnly.addPath(physical,win5Paths[0]==win5Root?win5Paths[1]:win5Paths[0]);
        const auto before=read(childOnly.file);
        check(childOnly.session->rememberConfirmedWin5PsRootHide(physical,true,true)&&read(childOnly.file)==before&&
            !cold::rootReturnRecorded(childOnly.session->record()->obligations.front()),
            "a child reservation alone cannot invent a physical-root refresh duty");
    }
    check(confirmed.session->rememberConfirmedWin5PsRootHide(physical,true,true)&&
        confirmed.revision()==reservedRevision+1,"same owned and confirmed Win5 PS root records a durable refresh obligation");
    const auto promoted=read(confirmed.file);
    check(confirmed.session->rememberConfirmedWin5PsRootHide(physical,true,true)&&read(confirmed.file)==promoted,
        "same root readback promotion is idempotent");
    {
        const auto* live=confirmed.session->record();
        unsigned promotedPaths=0;
        for(const auto& group:live->obligations)for(const auto& path:group.paths)
            if(path.stage==tr::DispatchStage::MayHaveIssued && path.instanceId==win5Root)++promotedPaths;
        check(promotedPaths==1&&std::count_if(live->obligations.begin(),live->obligations.end(),cold::rootReturnRecorded)==1,
            "only the existing exact physical root is promoted");
    }
    confirmed.reopen();confirmed.hidden={B};confirmed.refreshAccepted=false;
    const auto pendingConfirmed=cold::run(confirmed);
    check(pendingConfirmed.reason==cold::Reason::PhysicalRefreshUnproven&&confirmed.refreshCalls==1&&
        !confirmed.unhideCalls&&!confirmed.consumePaths&&!confirmed.consumeOrigins&&read(confirmed.file)==promoted,
        "cold OFF with already-unhidden keys still owes the exact guarded refresh and preserves both duties");
    confirmed.reopen();confirmed.refreshAccepted=true;
    const auto settledPhysical=cold::run(confirmed);
    check(settledPhysical.reason==cold::Reason::PhysicalReturnedTargetStillPresent&&confirmed.refreshCalls==2&&
        !confirmed.unhideCalls&&settledPhysical.settledPaths==3&&!confirmed.consumeOrigins&&
        confirmed.session->record()->obligations.size()==1&&confirmed.session->record()->obligations[0].acceptedPsPin.has_value(),
        "accepted physical refresh settles physical return without clearing the still-present virtual PS target");
    const auto confirmedObservation=confirmed.observe(settledPhysical);
    confirmed.verifySafety();
    env.reopen();
    // PID 8832, request 4: the old root survived three cold passes
    // with only the target duty left in the record.
    env.matchedPsId=win5Pin.sdkRootInstanceId;
    const auto targetOnly=read(env.file);
    const auto targetOnlyRevision=env.revision();
    const auto entryVisibilityCalls=env.visibilityCalls;
    const auto entryTargetCalls=env.targetCalls;
    J targetOnlyOffAttempts=J::array();
    for(unsigned attempt=0;attempt<3;++attempt){
        const auto repeat=cold::run(env);
        check(repeat.reason==cold::Reason::TargetAbsenceUnproven&&env.revision()==targetOnlyRevision&&read(env.file)==targetOnly&&
            !repeat.unhideAttempts&&!repeat.settledPaths&&!repeat.settledOrigins&&!env.consumeOrigins,
            "target-only OFF with the exact PS root present retains the original durable debt");
        const auto& ids=env.census.back();
        check(ids.is_array()&&ids.size()==2&&
            std::find(ids.begin(),ids.end(),win5Pin.sdkRootInstanceId)!=ids.end()&&
            std::find(ids.begin(),ids.end(),win5Pin.hidInstanceIds[0])!=ids.end(),
            "target-only OFF still scans the recorded PS root and child");
        targetOnlyOffAttempts.push_back({{"attempt",attempt+1},{"reason",cold::reasonName(repeat.reason)},
            {"knownIds",ids},{"revision",env.revision()},{"settledOrigins",repeat.settledOrigins}});
    }
    check(env.visibilityCalls==entryVisibilityCalls&&env.targetCalls==entryTargetCalls+3&&
        env.refreshCalls==2&&env.unhideCalls==3,
        "target-only OFF rechecks absence without repeating physical visibility writes or refresh");
    // The next PS ON request sees the same remaining debt after reloading it.
    env.reopen();env.win5Off=false;
    const auto blockedOn=cold::run(env);
    check(blockedOn.reason==cold::Reason::TargetAbsenceUnproven&&read(env.file)==targetOnly&&
        !blockedOn.unhideAttempts&&!blockedOn.settledPaths&&!blockedOn.settledOrigins&&env.refreshCalls==2,
        "reopened PS ON cannot spend or clear target debt while the old instance is present");
    env.target=Fact::Unknown;
    const auto unknownOn=cold::run(env);
    check(unknownOn.reason==cold::Reason::TargetAbsenceUnproven&&read(env.file)==targetOnly&&
        !unknownOn.unhideAttempts&&!unknownOn.settledOrigins&&env.refreshCalls==2,
        "unknown fresh census is not a PS restart receipt");
    env.target=Fact::Proven;
    const auto clearedOn=cold::run(env);
    check(clearedOn.clean()&&clearedOn.settledOrigins==1&&!clearedOn.unhideAttempts&&env.refreshCalls==2,
        "complete absence later closes only the remaining PS target debt");
    env.reopen();
    check(env.session->record()->obligations.empty(),"PS absence settlement survives a durable reopen");
    env.verifySafety();

    // Rev 1744 can be the entire startup record, without a cached physical pass.
    Environment boot;
    auto orphan=origin("r-13368-134407480874876939-13364-134407481482701011-2","dualsense-edge",false);
    orphan.parent={13368,"134407480874876939"};orphan.host={13364,"134407481482701011"};
    orphan.runId="B1AF3975-39CD-422C-B50F-0DFE4B70EF5E";orphan.hostInstanceId="b044fb75edde483397f04642c6b337b5";
    orphan.targetId="ymcc-hidmaestro-gamepad";
    boot.addTarget(orphan);boot.addPin(orphan,win5Pin);
    auto fieldShape=*boot.session->record();fieldShape.revision=1744;
    const auto bootBytes=encoded(fieldShape);
    boot.session.reset();raw(boot.file,bootBytes);boot.reopen();
    boot.hidden.clear();boot.exactWin5=true;boot.win5Off=true;
    boot.target=Fact::Alive;boot.matchedPsId=win5Pin.sdkRootInstanceId;
    const auto* loaded=boot.session->record();
    check(loaded&&loaded->revision==1744&&loaded->obligations.size()==1&&
        loaded->obligations.front().paths.empty()&&loaded->obligations.front().origin.physicalRoot.empty(),
        "field-shaped cold boot starts with only the exact PS target debt");
    J canonicalPinFailure,fenceClearRows=J::array();
    {
        const auto role=tr::RecordRole::PsWitness;
        const auto hostBirth=std::stoull(orphan.host.creationTime);
        const auto dispatched=observedPsPair.root.first-1;
        const auto sampled=observedPsPair.root.last+1;
        const auto witness=timeline::captureWithinCreate(observedPsPair,hostBirth,dispatched,sampled);
        need(witness.has_value(),"complete pair in a synthetic authenticated creation window");
        check(!timeline::captureWithinCreate(observedPsPair,hostBirth,observedPsPair.root.first+1,sampled)&&
            !timeline::captureWithinCreate(observedPsPair,hostBirth,0,sampled)&&
            !timeline::captureWithinCreate(observedPsPair,hostBirth,dispatched,observedPsPair.root.last-1)&&
            !timeline::captureWithinCreate(observedPsPair,hostBirth,dispatched,dispatched-1),
            "an old generation, missing dispatch, incomplete sample or backward clock cannot mint corroboration");
        const auto witnessFile=boot.directory+L"\\ps-install-witness.json";
        const auto missing=tr::load(witnessFile,boot.binding,role);
        const auto& legacy=loaded->obligations.front();
        check(missing.state==tr::LoadState::Missing&&!legacy.acceptedPsPin->installWitness&&
            !tr::matchingPsWitness(*loaded,legacy,*loaded),"legacy debt cannot synthesize a witness from its ordinary ledger");
        Environment created;
        auto newOwner=orphan;newOwner.transactionId="authenticated-new-create";newOwner.epoch++;
        created.addTarget(newOwner);created.addPin(newOwner,win5Pin);
        const auto& current=created.session->record()->obligations.front();
        auto proof=current;proof.acceptedPsPin->installWitness=witness;
        const auto ordinary=read(created.file);
        {
            using Save=tr::PsWitnessSave;
            const auto retryFile=created.directory+L"\\sharing-retry-witness.json";
            std::optional<tr::Obligation> pending;
            {
                auto ownerHeld=tr::Session::openPsWitness(retryFile,created.binding);
                need(ownerHeld.ready(),"hold the real private witness writer lock");
                auto blocked=tr::Session::openPsWitness(retryFile,created.binding);
                const auto first=tr::saveCapturedPsWitness(blocked,proof);
                check(first==Save::RetryableSharing&&!blocked.ready()&&
                      tr::load(retryFile,created.binding,role).state==tr::LoadState::Missing,
                      "a real sharing violation leaves only the captured in-memory witness");
                if(first==Save::RetryableSharing)pending=proof;
            }
            auto retry=tr::Session::openPsWitness(retryFile,created.binding);
            const auto& ledger=*created.session->record();
            auto expired=pending;
            check(tr::retryCapturedPsWitness(expired,retry,*created.session,newOwner,win5Pin,[]{return false;})==Save::Rejected&&
                !expired&&retry.record()->obligations.empty(),"OFF or late context must not persist the witness");
            auto other=pending;auto differentHost=newOwner;differentHost.host.creationTime="134407481482701012";
            check(tr::retryCapturedPsWitness(other,retry,*created.session,differentHost,win5Pin,[]{return true;})==Save::Rejected&&
                !other&&retry.record()->obligations.empty(),"another Host cannot inherit a captured witness");
            auto changed=pending;auto anotherPin=win5Pin;++anotherPin.bindingGeneration;
            check(tr::retryCapturedPsWitness(changed,retry,*created.session,newOwner,anotherPin,[]{return true;})==Save::Rejected&&
                !changed&&retry.record()->obligations.empty(),"a different pin generation cannot inherit a captured witness");
            check(tr::retryCapturedPsWitness(pending,retry,*created.session,newOwner,win5Pin,[]{return true;})==Save::Saved&&
                !pending&&tr::matchingPsWitness(ledger,current,*retry.record())&&read(created.file)==ordinary,
                "retry after the real sharing conflict persists exactly the captured source without changing the ledger");
            const auto snapshot=[&]() -> std::optional<std::string> {
                if(tr::load(retryFile,created.binding,role).state==tr::LoadState::Missing)return {};
                return read(retryFile);
            };
            const auto saved=snapshot();
            check(tr::retryCapturedPsWitness(pending,retry,*created.session,newOwner,win5Pin,[]{return true;})==Save::Rejected&&
                snapshot()==saved,"post-neutral retry never writes twice");
        }
        check(!created.session->replacePsInstallWitness(proof)&&read(created.file)==ordinary,
            "the ordinary Session refuses witness writes and keeps canonical bytes");
        {
            using Save=tr::PsWitnessSave;
            Environment reserved;
            reserved.addTarget(newOwner);
            auto side=tr::Session::openPsWitness(reserved.directory+L"\\pin-retry-witness.json",reserved.binding);
            need(side.ready(),"private witness Session opened");
            const auto reservedBefore=read(reserved.file);
            const auto revision=reserved.revision();
            std::optional<tr::Obligation> pending;
            {
                Handle held(CreateFileW(reserved.file.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
                need(held.valid(),"hold the real canonical destination without delete sharing");
                const bool attached=reserved.session->attachAcceptedPsPin(revision,newOwner,win5Pin);
                const auto& error=reserved.session->error();
                canonicalPinFailure={{"reason",error.reason},{"win32Error",error.win32Error}};
                const bool retryable=tr::psAtomicReplaceMayRetry(error);
                check(!attached&&retryable&&
                    read(reserved.file)==reservedBefore&&reserved.revision()==revision,
                    "a real pin replacement failure preserves the reservation and its revision");
                if(!attached&&retryable)pending=proof;
            }
            auto expired=pending;
            check(!tr::psAtomicReplaceMayRetry({tr::SessionErrorCode::RetryableIo,ERROR_ACCESS_DENIED,"temporary-create-failed"})&&
                !tr::psAtomicReplaceMayRetry({tr::SessionErrorCode::Invalid,ERROR_ACCESS_DENIED,"atomic-replace-failed"}),
                "an unrelated access denial cannot queue an accepted pin retry");
            check(tr::retryCapturedPsWitness(expired,side,*reserved.session,newOwner,win5Pin,[]{return false;})==Save::Rejected&&
                !expired&&read(reserved.file)==reservedBefore&&side.record()->obligations.empty(),
                "withdrawal before the canonical pin retry keeps both private files unchanged");
            const auto saved=tr::retryCapturedPsWitness(pending,side,*reserved.session,newOwner,win5Pin,[]{return true;});
            const auto* retryRecord=reserved.session->record();
            check(saved==Save::Saved&&!pending&&retryRecord&&retryRecord->revision==revision+1&&
                tr::matchingPsWitness(*retryRecord,retryRecord->obligations.front(),*side.record()),
                "one current retry after the canonical write conflict commits the accepted pin and its original witness");
            Environment retired;
            retired.addTarget(newOwner);
            auto retiredSide=tr::Session::openPsWitness(retired.directory+L"\\pin-retired-witness.json",retired.binding);
            need(retiredSide.ready(),"private retirement witness Session opened");
            pending=proof;unsigned currentReads=0;
            check(tr::retryCapturedPsWitness(pending,retiredSide,*retired.session,newOwner,win5Pin,
                [&]{return ++currentReads==1;})==Save::Rejected&&!pending&&
                retired.session->record()->obligations.front().acceptedPsPin&&retiredSide.record()->obligations.empty(),
                "retirement in the canonical pin write cannot authorize a late witness write");
        }
        std::string savedBytes;
        {
            auto side=tr::Session::openPsWitness(witnessFile,created.binding);
            need(side.ready()&&side.replacePsInstallWitness(proof),"persist only the newly authenticated witness in a private sidecar");
            savedBytes=read(witnessFile);
            check(side.replacePsInstallWitness(proof)&&read(witnessFile)==savedBytes,
                "identical origin and witness are idempotent");
            auto changed=proof;changed.acceptedPsPin->installWitness->rootLast++;
            check(!side.replacePsInstallWitness(changed)&&read(witnessFile)==savedBytes,
                "same-origin installation fingerprint is not replaceable");
            changed=proof;changed.origin.host.pid++;
            check(!side.replacePsInstallWitness(changed)&&read(witnessFile)==savedBytes,
                "the same transaction id cannot be reissued with another Host tuple");
        }
        const auto reopened=tr::load(witnessFile,created.binding,role);
        need(reopened.state==tr::LoadState::Valid&&reopened.record.has_value(),"read original sidecar back from disk");
        const auto* matched=tr::matchingPsWitness(*created.session->record(),current,*reopened.record);
        check(matched&&*matched==*witness&&read(created.file)==ordinary&&read(boot.file)==bootBytes,
            "only the exact new transaction can read its stored witness and both ordinary ledgers are byte-identical");
        const auto& liveLedger=*created.session->record();
        const auto* liveGroup=reclaimPnp::currentNativeGroup(liveLedger,newOwner,newOwner.parent,win5Pin,true);
        check(liveGroup==&current&&tr::matchingPsWitness(liveLedger,*liveGroup,*reopened.record),
            "same Native and exact exited Host select the matching witnessed runtime debt");
        check(!reclaimPnp::currentNativeGroup(liveLedger,newOwner,newOwner.parent,win5Pin,false),
            "live or unproved Host cannot select same-Native runtime removal");
        auto reusedParent=newOwner.parent;reusedParent.creationTime="134407480874876940";
        auto newerHost=newOwner;newerHost.host.creationTime="134407481482701012";
        auto replugged=win5Pin;++replugged.bindingGeneration;
        check(!reclaimPnp::currentNativeGroup(liveLedger,newOwner,reusedParent,win5Pin,true)&&
            !reclaimPnp::currentNativeGroup(liveLedger,newerHost,newOwner.parent,win5Pin,true)&&
            !reclaimPnp::currentNativeGroup(liveLedger,newOwner,newOwner.parent,replugged,true),
            "reused Native, replacement Host and changed PS pin never inherit cleanup authority");
        auto overlap=liveLedger;auto rival=current;rival.origin.transactionId="other-live-return";
        overlap.obligations.push_back(rival);
        check(!reclaimPnp::currentNativeGroup(overlap,newOwner,newOwner.parent,win5Pin,true),
            "a competing target duty blocks current-Native destructive return");
        check(reclaimPnp::liveQuarantineMaySettle(true,false,false)&&
              reclaimPnp::liveQuarantineMaySettle(true,true,true)&&
             !reclaimPnp::liveQuarantineMaySettle(false,true,true)&&
             !reclaimPnp::liveQuarantineMaySettle(true,true,false),
            "pending lease or possibly issued removal without qualified absence still fences restore and commit");
        check(!tr::matchingPsWitness(*loaded,legacy,*reopened.record),
            "same PS root and HID ids do not transfer the witness to legacy rev 1744");
        auto stale=*reopened.record;stale.obligations.front().acceptedPsPin->bindingGeneration++;
        auto foreign=*reopened.record;foreign.machineBinding="windows-machine-guid:other";
        check(!tr::matchingPsWitness(*created.session->record(),current,stale)&&
            !tr::matchingPsWitness(*created.session->record(),current,foreign),
            "wrong pin generation or machine binding cannot match an otherwise current transaction");
        check(tr::load(witnessFile,created.binding).state==tr::LoadState::Invalid&&
            tr::load(created.file,created.binding,role).state==tr::LoadState::Invalid&&
            tr::load(witnessFile,foreign.machineBinding,role).state==tr::LoadState::Invalid,
            "file loads reject either role swap and foreign machine provenance");
        auto wrongTime=J::parse(savedBytes);wrongTime["obligations"][0]["acceptedPsPin"]["installWitness"]["childLast"]=0;
        tr::Record invalid;
        check(!tr::decode(wrongTime.dump(),invalid,nullptr,role),"invalid child fingerprint is not silently dropped");
        const std::string bootA="windows-volatile-v2|{00000000-0000-0000-0000-00000000001A}";
        const std::string bootB="windows-volatile-v2|{00000000-0000-0000-0000-00000000001B}";
        for(const std::string mode:{"released","still-held","context-retired","second-unknown","restart-required"}){
            Environment interrupted;
            auto reserved=current;
            reserved.origin.transactionId+="-"+mode;
            auto matching=proof;
            matching.origin=reserved.origin;
            interrupted.addTarget(reserved.origin);
            interrupted.addPin(reserved.origin,*reserved.acceptedPsPin);
            const auto file=interrupted.directory+L"\\interrupted-ps-witness.json";
            auto side=tr::Session::openPsWitness(file,interrupted.binding);
            need(side.replacePsInstallWitness(matching),"seed independently recorded exact install witness");
            const auto ledger=*interrupted.session->record();
            const auto previous=read(interrupted.file);
            namespace worker=ymcc::targetReturn::psReclaimPnp;
            interrupted.reclaim=mode=="restart-required"?Environment::Reclaim::UninstallRestart:Environment::Reclaim::UninstallAccepted;
            interrupted.reclaimHeld=true;
            std::unique_ptr<Handle> readHandle;
            Environment::ReclaimLease::Port port(interrupted);
            port.afterUninstall=[&]{
                readHandle=std::make_unique<Handle>(CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
                    nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr));
                need(readHandle->valid(),"hold private witness against atomic replacement after ACK");
            };
            const auto currentLease=[&]{return interrupted.reclaimHeld&&interrupted.active;};
            const auto reply=worker::runWitnessedUninstall(port,side,ledger,reserved,bootA,currentLease);
            const auto fenceFailure=side.error();
            check(reply.uninstall.issued&&reply.uninstall.accepted&&side.record()->psReclaimBoot==bootA&&
                reply.outcome==(mode=="restart-required"?worker::Outcome::RestartRequired:worker::Outcome::FenceCommitFailed),
                "issued uninstall retains the exact boot fence after restart requirement or failed clear");
            if(mode!="restart-required")check(fenceFailure.code==tr::SessionErrorCode::RetryableIo&&
                fenceFailure.reason=="atomic-replace-failed"&&(fenceFailure.win32Error==ERROR_ACCESS_DENIED||
                    fenceFailure.win32Error==ERROR_SHARING_VIOLATION),"real file denial before the fence-clear checkpoint");
            check(reply.retryFenceClear==(mode!="restart-required"),"only confirmed no-restart result classifies as file-only retry");
            if(mode!="still-held")readHandle.reset();
            unsigned reads=0, retry=0;
            const auto completion=worker::finishWitnessedUninstall(reply,currentLease,[&]{
                ++reads;
                if(mode=="context-retired")interrupted.active=false;
                return reads!=2||mode!="second-unknown";
            },[&]{
                ++retry;
                return reply.retryFenceClear&&side.setPsReclaimBoot(ledger,reserved,bootA,false)&&
                    currentLease()&&interrupted.consumeOrigin(reserved.origin);
            });
            const bool cleared=mode=="released";
            const auto expected=cleared?worker::Completion::Settled:mode=="still-held"?worker::Completion::CommitUnconfirmed:
                mode=="context-retired"?worker::Completion::ContextRetired:mode=="second-unknown"?worker::Completion::AbsenceUnproven:
                worker::Completion::Unconfirmed;
            check(completion==expected&&reads==(mode=="restart-required"?0u:mode=="context-retired"?1u:2u)&&
                retry==(cleared||mode=="still-held"?1u:0u),"only live no-restart ACK with two complete absences can retry fence clear");
            check(interrupted.reclaimWrites==1&&interrupted.consumeOrigins==(cleared?1u:0u)&&
                (cleared?(side.record()->psReclaimBoot.empty()&&interrupted.session->record()->obligations.empty()):
                    (side.record()->psReclaimBoot==bootA&&read(interrupted.file)==previous)),
                "fence checkpoint does not reissue uninstall or erase unconfirmed debt");
            if(cleared&&completion==worker::Completion::Settled){
                interrupted.reopen();
                check(cold::run(interrupted).clean()&&interrupted.reclaimWrites==1&&interrupted.consumeOrigins==1,
                    "next OFF in the same boot is inert after completing the file-only retry");
            }
            fenceClearRows.push_back({{"mode",mode},{"outcome",static_cast<int>(reply.outcome)},
                {"error",fenceFailure.win32Error},{"reason",fenceFailure.reason},{"reads",reads},{"retries",retry},
                {"retryAdmitted",reply.retryFenceClear},
                {"completion",static_cast<int>(completion)},{"dispatches",interrupted.reclaimWrites},
                {"fenceRemaining",!side.record()->psReclaimBoot.empty()},{"settlements",interrupted.consumeOrigins}});
        }
        {
            auto side=tr::Session::openPsWitness(witnessFile,created.binding);
            check(!side.setPsReclaimBoot(*loaded,legacy,bootA,true)&&read(witnessFile)==savedBytes,
                "unwitnessed field ledger cannot arm this other transaction's boot fence");
            using Outcome=reclaimPnp::Outcome;
            const auto dispatch=[&](Environment::Reclaim mode){
                created.reclaim=mode;
                created.reclaimHeld=true;
                Environment::ReclaimLease::Port port(created);
                const auto result=reclaimPnp::runWitnessedUninstall(port,side,*created.session->record(),current,bootA,
                    [&]{return created.reclaimHeld&&created.active;});
                created.reclaimHeld=false;
                return result;
            };
            check(dispatch(Environment::Reclaim::UninstallPairReplaced).outcome==Outcome::NotAdmitted&&
                  side.record()->psReclaimBoot.empty()&&!created.reclaimWrites,
                "replacement during final read cancels a proven unsent uninstall and releases its fence");
            check(dispatch(Environment::Reclaim::UninstallAccepted).acknowledged()&&
                  side.record()->psReclaimBoot.empty()&&created.reclaimWrites==1&&read(created.file)==ordinary,
                "accepted no-restart result clears its own fence, but never settles the canonical target");
            check(dispatch(Environment::Reclaim::UninstallRestart).outcome==Outcome::RestartRequired&&
                  side.record()->psReclaimBoot==bootA&&created.reclaimWrites==2,
                "actual worker transaction retains the write-ahead fence after restart-required");
            check(dispatch(Environment::Reclaim::UninstallAccepted).outcome==Outcome::FenceUnavailable&&created.reclaimWrites==2,
                "same-boot later worker invocation cannot reissue uninstall");
            const auto armed=read(witnessFile);
            check(!side.setPsReclaimBoot(*created.session->record(),current,bootA,true)&&
                  !side.setPsReclaimBoot(*created.session->record(),current,bootB,false)&&read(witnessFile)==armed,
                "same boot cannot dispatch twice, and wrong-boot completion cannot clear the fence");
            check(side.replacePsInstallWitness(proof)&&read(witnessFile)==armed,
                "replaying create witness cannot erase the reboot fence");
        }
        created.reclaimWitnessFile=witnessFile;created.reclaimBoot=bootA;created.target=Fact::Proven;
        created.reopen();
        const auto sameBoot=cold::run(created);
        check(sameBoot.reason==cold::Reason::TargetReclaimBootPending&&read(created.file)==ordinary,
            "same-boot later OFF sees apparent absence but retains the exact target debt");
        created.persona="dualsense-edge";created.reclaimBoot.clear();created.reopen();
        const auto unknownBoot=cold::run(created);
        check(unknownBoot.reason==cold::Reason::TargetReclaimBootPending&&read(created.file)==ordinary,
            "unknown boot observation cannot authorize the saved PS preset to reopen");
        created.reclaimBoot=bootB;created.target=Fact::Unknown;created.reopen();
        check(cold::run(created).reason==cold::Reason::TargetAbsenceUnproven&&read(created.file)==ordinary,
            "different boot is not target-absence proof");
        created.target=Fact::Proven;
        check(cold::run(created).clean()&&created.consumeOrigins==1&&created.session->record()->obligations.empty(),
            "new boot plus complete census settles exactly once after process reopen");
    }
    const auto checkBootDeferred=[&](const cold::Result& result){
        check(result.reason==cold::Reason::TargetAbsenceUnproven&&!result.clean()&&
            !boot.consumeOrigins&&boot.revision()==1744&&read(boot.file)==bootBytes,
            "cold boot must preserve all target-only bytes until complete absence is revalidated");
    };
    const auto bootOff=cold::run(boot);
    checkBootDeferred(bootOff);
    boot.reopen();boot.win5Off=false;boot.persona="dualsense-edge";
    const auto bootOn=cold::run(boot);
    checkBootDeferred(bootOn);
    const auto replayPresent=[&](std::string_view persona,bool off){
        boot.reopen();boot.persona=persona;boot.win5Off=off;
        const auto scans=boot.targetCalls;
        for(int pass=0;pass<3;++pass)checkBootDeferred(cold::run(boot));
        check(boot.targetCalls==scans+3,"each cold pass observes the present historical root, including after reopen");
    };
    replayPresent("steamdeck",false);
    replayPresent("disabled",true);
    replayPresent("dualsense-edge",false);
    replayPresent("disabled",true);
    check(boot.matchedPsId==win5Pin.sdkRootInstanceId && !boot.visibilityCalls && !boot.refreshCalls,
        "retries with a retained PS target neither substitute a persona nor invent a physical duty");

    {
        struct AsyncEnvironment : Environment {
            unsigned dispatches=0;
            cold::ReclaimDispatch dispatch=cold::ReclaimDispatch::Pending;
            cold::ReclaimDispatch dispatchWin5PsReclaim(const tr::Obligation&,const std::vector<std::string>& ids){
                ++dispatches;
                need(ids.size()==2,"the async request carries only the pinned root and child");
                return dispatch;
            }
        } queued;
        queued.session.reset();raw(queued.file,bootBytes);queued.reopen();
        queued.target=Fact::Unknown;queued.matchedPsId=win5Pin.sdkRootInstanceId;
        check(cold::run(queued).reason==cold::Reason::TargetAbsenceUnproven&&!queued.dispatches,
            "an incomplete census never calls async dispatch even with a matching id");
        queued.target=Fact::Alive;queued.host=Fact::Alive;
        check(cold::run(queued).reason==cold::Reason::HostWriterUnproven&&!queued.dispatches,
            "a held historical Host cannot start the async reclaimer");
        queued.host=Fact::Proven;
        check(cold::run(queued).reason==cold::Reason::ContextRetired&&queued.dispatches==1&&read(queued.file)==bootBytes,
            "pending async result preserves the ledger and does not spend another failed R3 pass");
        queued.dispatch=cold::ReclaimDispatch::Unconfirmed;
        check(cold::run(queued).reason==cold::Reason::TargetReclaimUnconfirmed&&queued.dispatches==2&&read(queued.file)==bootBytes,
            "unconfirmed async result is observable and does not settle the old target");
        queued.dispatch=cold::ReclaimDispatch::NotAdmitted;
        check(cold::run(queued).reason==cold::Reason::TargetAbsenceUnproven&&queued.dispatches==3&&read(queued.file)==bootBytes,
            "async refusal never falls back to a synchronous removal or clears the legacy ledger");

        using Completion=reclaimPnp::Completion;
        const auto verifyCompletion=[&](reclaimPnp::Outcome outcome,int retireAt,int failScan,bool commitOk,
                                         Completion expected,int expectedScans,int expectedCommits){
            int checks=0,scans=0,commits=0;
            const auto finished=reclaimPnp::finishWitnessedUninstall({outcome},[&]{return ++checks!=retireAt;},
                [&]{return ++scans!=failScan;},[&]{++commits;return commitOk;});
            check(finished==expected&&scans==expectedScans&&commits==expectedCommits,
                "async completion observes the same lease twice, never settles on restart, late result or incomplete census");
        };
        using Outcome=reclaimPnp::Outcome;
        verifyCompletion(Outcome::Acknowledged,0,0,true,Completion::Settled,2,1);
        verifyCompletion(Outcome::RestartRequired,0,0,true,Completion::Unconfirmed,0,0);
        verifyCompletion(Outcome::Acknowledged,1,0,true,Completion::ContextRetired,0,0);
        verifyCompletion(Outcome::Acknowledged,3,0,true,Completion::ContextRetired,2,0);
        verifyCompletion(Outcome::Acknowledged,0,2,true,Completion::AbsenceUnproven,2,0);
        verifyCompletion(Outcome::Acknowledged,0,0,false,Completion::CommitUnconfirmed,2,1);

        const reclaimPnp::Result accepted{Outcome::Acknowledged,{}, {true,true,false,ERROR_SUCCESS}};
        const auto recheckBefore=read(queued.file);
        int initialReads=0,lateCommits=0;
        const auto retired=reclaimPnp::finishWitnessedUninstall(accepted,[]{return false;},
            [&]{++initialReads;return true;},[&]{++lateCommits;return true;});
        check(retired==Completion::ContextRetired&&!initialReads&&!lateCommits&&
            reclaimPnp::liveReceiptMayBeRechecked(accepted,retired),
            "OFF during an acknowledged live uninstall retires the worker before readback but admits a new read-only proof");
        auto restart=accepted;restart.outcome=Outcome::RestartRequired;restart.uninstall.restartRequired=true;
        auto uncertain=accepted;uncertain.outcome=Outcome::RequestFailed;uncertain.uninstall.accepted=false;
        auto fence=accepted;fence.outcome=Outcome::FenceCommitFailed;fence.retryFenceClear=true;
        check(!reclaimPnp::liveReceiptMayBeRechecked(restart,retired)&&
            !reclaimPnp::liveReceiptMayBeRechecked(uncertain,retired)&&
            !reclaimPnp::liveReceiptMayBeRechecked(fence,retired)&&
            !reclaimPnp::liveReceiptMayBeRechecked(accepted,Completion::Settled),
            "restart, unknown acknowledgement and armed fence never borrow ordinary read-only reproof");
        reclaimPnp::LiveAbsenceRecheck recheck;
        int census=0;
        const auto sample=[&](std::uint64_t power,std::uint64_t intent,bool exact,bool absent,bool after=true){
            int ownerChecks=0;
            return recheck.sample(power,intent,[&]{return exact&&(++ownerChecks==1||after);},[&]{++census;return absent;});
        };
        check(!sample(1,1,true,true)&&!sample(1,2,true,true)&&!sample(2,2,true,true),
            "neither OFF nor a new power generation inherits an earlier absence sample");
        check(!sample(2,2,true,true,false)&&!sample(2,2,true,true)&&!sample(2,2,false,true)&&census==5,
            "retirement during the read resets progress and wrong origin does not read the old devices");
        check(!sample(2,2,true,true)&&!sample(2,2,true,false)&&!sample(2,2,true,true)&&sample(2,2,true,true)&&
            census==9&&read(queued.file)==recheckBefore&&!lateCommits,
            "two fresh complete reads after an unknown or present result can admit original return without repeating uninstall or writing the ledger");
    }

    J scopedReclaims=J::array();
    const auto scopedReclaim=[&](Environment::Reclaim mode,const std::string& persona, bool win5,cold::Reason reason,unsigned writes,
                                  std::string_view census="exact",bool win4=false){
        Environment scoped;
        scoped.session.reset();raw(scoped.file,bootBytes);scoped.reopen();
        scoped.exactWin5=win5;scoped.knownWin4=win4;scoped.win5Off=win5&&persona=="disabled";scoped.persona=persona;
        scoped.target=Fact::Alive;scoped.matchedPsId=win5Pin.sdkRootInstanceId;scoped.reclaim=mode;
        if(census=="unknown-after-match"){scoped.target=Fact::Unknown;scoped.reclaimTrustsCensusCaller=true;}
        if(census=="different-target"){scoped.matchedPsId=B;scoped.reclaimTrustsCensusCaller=true;}
        if(census=="exact-child"){scoped.matchedPsId=tr::detail::fold(win5Pin.hidInstanceIds.front());}
        const auto result=cold::run(scoped);
        check(result.reason==reason,"scoped reclaim has exact original outcome");
        check(scoped.reclaimWrites==writes&&!scoped.reclaimHeld&&scoped.reclaimAcquire<=1&&
            scoped.reclaimAcquire==scoped.reclaimReleased,"one lease at most, released after reclaim or refusal");
        check(!scoped.visibilityCalls&&!scoped.refreshCalls&&!scoped.unhideCalls&&!scoped.consumePaths,
            "target-only reclaim must never spend a physical duty");
        if(reason==cold::Reason::Complete){
            scoped.reopen();
            check(scoped.targetCalls==3&&scoped.consumeOrigins==1&&scoped.revision()==1745&&
                scoped.session->record()->obligations.empty(),"full absence after reclaim settles once, including after reopen");
            check(scoped.reclaimReadbacksHeld==2&&scoped.reclaimCommitHeld,
                "both post-reclaim checks and commit occur while the exact scope lease is held");
        }else if(mode==Environment::Reclaim::LedgerChanged){
            check(!scoped.consumeOrigins&&scoped.revision()==1745&&scoped.session->record()->obligations.size()==2,
                "replacement ledger retained, neither old nor interleaved origin consumed");
        }else{
            check(!scoped.consumeOrigins&&read(scoped.file)==bootBytes,"late, refused, reused and partial replies never clear the ledger");
        }
        if(mode==Environment::Reclaim::AbsenceThenUnknown)
            check(scoped.reclaimReadbacksHeld==2&&!scoped.reclaimCommitHeld,"inconclusive second readback releases lease without commit");
        if(mode==Environment::Reclaim::ClaimContended)
            check(!scoped.reclaimAcquire&&!scoped.reclaimWrites&&!scoped.consumeOrigins&&scoped.targetCalls==1,
                "another holder of the exact scope prevents removal and settlement");
        if(mode==Environment::Reclaim::SameIdLiveOwner)
            check(!scoped.reclaimAcquire&&!scoped.reclaimWrites&&!scoped.reclaimCapabilityReads&&!scoped.consumeOrigins&&
                scoped.claimPort.trail=="I"&&scoped.targetCalls==1,
                "VM same-ID reopen with different live owner never reaches removal or settlement");
        if(mode==Environment::Reclaim::QueryAckRootStayed)
            check(scoped.reclaimResult.acknowledged()&&scoped.reclaimReadbacksHeld==1&&!scoped.reclaimCommitHeld&&
                scoped.lastCensus==Fact::Alive&&scoped.lastCensusMatch==win5Pin.sdkRootInstanceId,
                "VM successful query-remove with surviving root and reordered child retains the obligation");
        const auto& claims=scoped.claimPort;
        if(mode==Environment::Reclaim::ClaimContended)check(claims.trail=="I"&&!claims.locked,"identity contention takes no later resource");
        if(mode==Environment::Reclaim::IndexContended)check(claims.trail=="IXi"&&!claims.locked,"index contention rolls back identity");
        if(mode==Environment::Reclaim::PnpContended)check(claims.trail=="IXPxi"&&!claims.locked,"PnP contention rolls back both claims");
        if(mode==Environment::Reclaim::LegacyOccupied||mode==Environment::Reclaim::LegacyUnknown)
            check(claims.trail=="IXPpxi"&&claims.legacyProbes==1&&!claims.locked&&!scoped.reclaimAcquire,
                "legacy active or unknown releases full scope before any removal");
        if(mode==Environment::Reclaim::LegacyAppears)
            check(claims.trail=="IXPpxi"&&claims.legacyProbes==5&&!claims.locked&&!scoped.reclaimWrites,
                "legacy owner appearing at the final pre-dispatch gate prevents request");
        if(mode==Environment::Reclaim::LegacyDuringReadback)
            check(scoped.reclaimReadbacksHeld==2&&claims.mode==Environment::Reclaim::LegacyOccupied&&
                  !scoped.reclaimCommitHeld&&!scoped.consumeOrigins,
                  "legacy owner appearing during last absence read prevents settlement despite acknowledged removal");
        if(result.clean())check(claims.trail=="IXPpxi"&&!claims.locked&&scoped.reclaimCommitHeld,
            "exact SDK claim scope survives through commit and releases in reverse order");
        if(mode==Environment::Reclaim::WriterDuringLastReadback)
            check(scoped.reclaimReadbacksHeld==2&&!scoped.reclaimCommitHeld&&scoped.cli==Fact::Alive,
                "writer appearing during last absence read prevents settlement even with successful removal");
        if(mode==Environment::Reclaim::Refused)
            check(scoped.reclaimResult.outcome==reclaimPnp::Outcome::Vetoed&&
                  scoped.reclaimResult.reply.veto==PNP_VetoOutstandingOpen,
                  "ordinary Windows veto survives typed reply without a fallback");
        if(mode==Environment::Reclaim::AccessDenied)
            check(scoped.reclaimResult.outcome==reclaimPnp::Outcome::RequestFailed&&
                  scoped.reclaimResult.reply.status==CR_ACCESS_DENIED,
                  "access failure is neither veto nor accepted removal");
        if(mode==Environment::Reclaim::SurpriseRemoval||mode==Environment::Reclaim::CapabilityUnknown)
            check(scoped.reclaimCapabilityReads==1&&scoped.reclaimResult.outcome==reclaimPnp::Outcome::UnsupportedStack,
                  "surprise-removal or unknown stack is outside ordinary query-remove scope");
        if(mode==Environment::Reclaim::NoAnchor||mode==Environment::Reclaim::ReuseBeforeRead)
            check(!scoped.reclaimCapabilityReads,"no anchor or already replaced same ID never reaches capability or remove");
        if(scoped.reclaimTrustsCensusCaller)
            check(!scoped.reclaimRequests&&scoped.targetCalls==1,
                "only fresh exact presence can request the scoped reclaim port");
        scopedReclaims.push_back({{"mode",static_cast<int>(mode)},{"persona",persona},{"exactWin5",win5},{"knownWin4",win4},
            {"initialCensus",census},{"leaseRequests",scoped.reclaimRequests},
            {"reason",cold::reasonName(result.reason)},{"writes",scoped.reclaimWrites},{"readbacksHeld",scoped.reclaimReadbacksHeld},
            {"removeOutcome",static_cast<int>(scoped.reclaimResult.outcome)},{"cmStatus",scoped.reclaimResult.reply.status},
            {"capabilityReads",scoped.reclaimCapabilityReads},{"claimOrder",claims.trail},{"legacyProbes",claims.legacyProbes},
            {"commitHeld",scoped.reclaimCommitHeld},{"revisionAfter",scoped.revision()}});
    };
    using Reclaim=Environment::Reclaim;
    scopedReclaim(Reclaim::Owned,"disabled",true,cold::Reason::Complete,1);
    scopedReclaim(Reclaim::Owned,"dualsense-edge",true,cold::Reason::Complete,1);
    scopedReclaim(Reclaim::UninstallAccepted,"steamdeck",true,cold::Reason::Complete,1);
    scopedReclaim(Reclaim::UninstallAccepted,"elite",true,cold::Reason::Complete,1);
    scopedReclaim(Reclaim::Unavailable,"steamdeck",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::Owned,"steamdeck",false,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::Owned,"elite",false,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::Owned,"unknown-persona",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::Owned,"disabled",false,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::UninstallAccepted,"dualsense-edge",false,cold::Reason::Complete,1,"exact",true);
    scopedReclaim(Reclaim::UninstallAccepted,"disabled",false,cold::Reason::Complete,1,"exact-child",true);
    scopedReclaim(Reclaim::UninstallAccepted,"steamdeck",false,cold::Reason::TargetAbsenceUnproven,0,"exact",true);
    scopedReclaim(Reclaim::UninstallAccepted,"elite",false,cold::Reason::TargetAbsenceUnproven,0,"exact",true);
    scopedReclaim(Reclaim::UninstallAccepted,"dualsense-edge",false,cold::Reason::TargetAbsenceUnproven,0,"different-target",true);
    scopedReclaim(Reclaim::AbsenceThenUnknown,"dualsense-edge",false,cold::Reason::TargetAbsenceUnproven,1,"exact",true);
    scopedReclaim(Reclaim::Reused,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::ExtraChild,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::MissingInstall,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::NoAnchor,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::ReuseBeforeRead,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::CapabilityUnknown,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::SurpriseRemoval,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::LostAdmission,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::Refused,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::AccessDenied,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::ChildStillPresent,"disabled",true,cold::Reason::TargetAbsenceUnproven,1);
    scopedReclaim(Reclaim::AbsenceThenUnknown,"disabled",true,cold::Reason::TargetAbsenceUnproven,1);
    scopedReclaim(Reclaim::QueryAckRootStayed,"disabled",true,cold::Reason::TargetAbsenceUnproven,1);
    scopedReclaim(Reclaim::SameIdLiveOwner,"dualsense-edge",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::SameIdLiveOwner,"steamdeck",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::UninstallRestart,"elite",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::UninstallAccepted,"disabled",true,cold::Reason::Complete,1);
    scopedReclaim(Reclaim::UninstallRestart,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::UninstallDenied,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::UninstallPairReplaced,"dualsense-edge",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::UninstallLate,"disabled",true,cold::Reason::ContextRetired,1);
    scopedReclaim(Reclaim::Late,"disabled",true,cold::Reason::ContextRetired,1);
    scopedReclaim(Reclaim::LedgerChanged,"disabled",true,cold::Reason::OriginCommitFailed,0);
    scopedReclaim(Reclaim::ClaimContended,"disabled",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::IndexContended,"disabled",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::PnpContended,"disabled",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::LegacyOccupied,"disabled",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::LegacyUnknown,"disabled",true,cold::Reason::TargetAbsenceUnproven,0);
    scopedReclaim(Reclaim::LegacyAppears,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,0);
    scopedReclaim(Reclaim::LegacyDuringReadback,"disabled",true,cold::Reason::TargetReclaimUnconfirmed,1);
    scopedReclaim(Reclaim::WriterDuringLastReadback,"disabled",true,cold::Reason::CliWriterUnproven,1);
    scopedReclaim(Reclaim::Owned,"disabled",true,cold::Reason::TargetAbsenceUnproven,0,"unknown-after-match");
    scopedReclaim(Reclaim::Owned,"disabled",true,cold::Reason::TargetAbsenceUnproven,0,"different-target");
    scopedReclaim(Reclaim::Owned,"dualsense-edge",true,cold::Reason::Complete,1,"exact-child");
    boot.target=Fact::Unknown;
    const auto rescanStarted=boot.targetCalls;
    boot.transientAbsentAt=rescanStarted+1;
    const auto bootTransient=cold::run(boot);
    checkBootDeferred(bootTransient);
    check(boot.targetCalls==rescanStarted+2,"transient absence must be checked again before settlement");
    boot.reopen();boot.target=Fact::Proven;
    const auto bootSettled=cold::run(boot);
    boot.reopen();
    check(bootSettled.clean()&&bootSettled.settledOrigins==1&&boot.consumeOrigins==1&&
        boot.revision()==1745&&boot.session->record()->obligations.empty(),
        "one proven target-only settlement survives a second cold open");
    check(!boot.visibilityCalls&&!boot.proofCalls&&!boot.refreshCalls&&!boot.unhideCalls&&!boot.lateWrites&&boot.hidden.empty(),
        "target-only boot and reopen never infer or touch a physical path");

    J controls=J::array();
    for(const auto arm:{"on-or-other-model","other-virtual","unknown-census","different-host","live-host","cli-unknown","no-ancestry","readback-unknown","no-effect"}){
        Environment control;const std::string mode=arm;seed(control,mode!="different-host");
        if(mode=="on-or-other-model")control.win5Off=false;
        if(mode=="other-virtual")control.matchedPsId=B;
        if(mode=="unknown-census")control.target=Fact::Unknown;
        if(mode=="live-host")control.host=Fact::Alive;
        if(mode=="cli-unknown")control.cli=Fact::Unknown;
        if(mode=="no-ancestry")control.ancestry=false;
        if(mode=="readback-unknown")control.visibilityKnown=false;
        if(mode=="no-effect")control.apply=false;
        const auto before=read(control.file);const auto result=cold::run(control);
        check(!result.clean()&&read(control.file)==before&&!control.refreshCalls&&!control.consumePaths&&!control.consumeOrigins,"negative control retains both duties and does not refresh");
        check(control.unhideCalls==(mode=="no-effect"?1u:0u),"negative control forbids unauthorized unhide or retries within a failed path");
        control.verifySafety();controls.push_back({{"arm",mode},{"result",control.observe(result)}});
    }
    for(unsigned index=1;index<=env.ioCount&&index<=firstObservation["events"].size();++index){
        Environment expired;seed(expired);expired.expireAfter=index;const auto result=cold::run(expired);
        check(!result.clean()&&expired.lateWrites==0,"retired OFF never issues a later unhide, refresh or settlement");
    }
    Environment staleVisible;seed(staleVisible);staleVisible.unlinkedPath=win5Paths.back();
    std::erase(staleVisible.hidden,staleVisible.unlinkedPath);
    const auto visibleResult=cold::run(staleVisible);
    check(!visibleResult.clean()&&visibleResult.settledPaths==3&&staleVisible.unhideCalls==2&&staleVisible.refreshCalls==1,
        "unhidden historical child with unknown ancestry does not strand the live root");
    check(staleVisible.session->record()->obligations.size()==1&&staleVisible.session->record()->obligations[0].acceptedPsPin.has_value(),
        "unhidden historical child does not authorize settlement of PS debt");
    staleVisible.verifySafety();

    Environment staleHidden;seed(staleHidden);staleHidden.unlinkedPath=win5Paths.back();
    const auto hiddenBefore=read(staleHidden.file);const auto hiddenResult=cold::run(staleHidden);
    check(!hiddenResult.clean()&&!staleHidden.unhideCalls&&!staleHidden.refreshCalls&&read(staleHidden.file)==hiddenBefore,
        "still-hidden unlinked child fails closed before any writes");

    Environment staleRoot;seed(staleRoot);staleRoot.unlinkedPath=win5Root;
    std::erase(staleRoot.hidden,win5Root);
    const auto rootBefore=read(staleRoot.file);const auto rootResult=cold::run(staleRoot);
    check(!rootResult.clean()&&!staleRoot.unhideCalls&&!staleRoot.refreshCalls&&read(staleRoot.file)==rootBefore,
        "already-unhidden root still needs current ancestry");

    Environment raced;seed(raced);raced.unlinkedPath=win5Paths.back();raced.rehideAfterFirstWrite=raced.unlinkedPath;
    std::erase(raced.hidden,raced.unlinkedPath);
    const auto racedBefore=read(raced.file);const auto racedResult=cold::run(raced);
    check(!racedResult.clean()&&!raced.refreshCalls&&read(raced.file)==racedBefore&&cold::containsPath(raced.hidden,raced.unlinkedPath),
        "late-hidden unlinked child must be rechecked before mutation or settlement");
    check(racedResult.reason==cold::Reason::PhysicalAncestryUnproven&&raced.unhideCalls==2,
        "late-hidden control reaches the second ancestry guard after owned writes");
    raced.verifySafety();
    const auto selectPs=[&](Environment& e,bool win5=true){seed(e);e.win5Off=false;e.persona="dualsense-edge";e.exactWin5=win5;};
    Environment on;selectPs(on);
    const auto onResult=cold::run(on);
    check(onResult.reason==cold::Reason::PhysicalReturnedTargetStillPresent && onResult.settledPaths==3 &&
        on.unhideCalls==3 && on.refreshCalls==1 && on.hidden==std::vector<std::string>{B},
        "selected PS cold failure returns physical input without a player OFF request");
    check(on.persona=="dualsense-edge" && !onResult.clean() && !on.consumeOrigins &&
        on.session->record()->obligations.size()==1 && on.session->record()->obligations[0].acceptedPsPin.has_value(),
        "selected PS remains unchanged and new target is blocked while PS pin is present");
    on.verifySafety();

    Environment absentFirst;selectPs(absentFirst);absentFirst.target=Fact::Proven;absentFirst.refreshAccepted=false;
    check(std::none_of(absentFirst.session->record()->obligations.begin(),absentFirst.session->record()->obligations.end(),cold::rootReturnRecorded),
        "absent-first starts with a reserved root, not a prior refresh duty");
    const auto absentPending=cold::run(absentFirst);
    const auto absentPendingObservation=absentFirst.observe(absentPending);
    check(absentPending.reason==cold::Reason::PhysicalRefreshUnproven && absentFirst.refreshCalls==1 &&
        absentFirst.unhideCalls==3 && !absentFirst.consumePaths && !absentFirst.consumeOrigins &&
        absentFirst.session->record()->obligations.size()==2 &&
        std::any_of(absentFirst.session->record()->obligations.begin(),absentFirst.session->record()->obligations.end(),cold::rootReturnRecorded),
        "PS absent before the first pass cannot settle either duty before a newly observed hidden root refresh");
    absentFirst.reopen();absentFirst.refreshAccepted=true;
    const auto absentFinished=cold::run(absentFirst);
    check(absentFinished.clean() && absentFinished.settledPaths==3 && absentFinished.settledOrigins==2 &&
        absentFirst.unhideCalls==3 && absentFirst.refreshCalls==2 && absentFirst.targetCalls==3 &&
        absentFirst.persona=="dualsense-edge" && absentFirst.session->record()->obligations.empty(),
        "absent-first settlement needs refresh plus a fresh target census, without a second unhide or changing PS intent");
    absentFirst.verifySafety();

    Environment interrupted;selectPs(interrupted);interrupted.refreshAccepted=false;
    const auto mid=cold::run(interrupted);
    check(mid.reason==cold::Reason::PhysicalRefreshUnproven && interrupted.session->record()->obligations.size()==2 &&
        std::any_of(interrupted.session->record()->obligations.begin(),interrupted.session->record()->obligations.end(),cold::rootReturnRecorded),
        "selected PS interruption durably retains root refresh and target obligations");
    interrupted.reopen();interrupted.target=Fact::Proven;
    const auto stillPending=cold::run(interrupted);
    check(!stillPending.clean() && stillPending.reason==cold::Reason::PhysicalRefreshUnproven &&
        !interrupted.consumePaths && !interrupted.consumeOrigins && interrupted.refreshCalls==2,
        "absent stale PS cannot bypass incomplete physical refresh after a durable reopen");
    interrupted.refreshAccepted=true;
    const auto resumed=cold::run(interrupted);
    check(resumed.clean() && resumed.settledPaths==3 && resumed.settledOrigins==2 &&
        interrupted.unhideCalls==3 && interrupted.refreshCalls==3 && interrupted.consumeOrigins==1,
        "same PS intent may continue only after physical refresh and new complete absence");
    interrupted.reopen();check(interrupted.session->record()->obligations.empty(),"resumed closures persist without repeating unhide");
    interrupted.verifySafety();

    Environment dropped;selectPs(dropped);dropped.dropPsOnRefresh=true;
    const auto droppedResult=cold::run(dropped);
    check(droppedResult.clean() && dropped.refreshCalls==1 && dropped.targetCalls==2 && dropped.consumeOrigins==1,
        "PS disappearance during exact physical refresh requires a new census before PS settlement");
    dropped.verifySafety();
    for(const auto* arm:{"non-Win5","different-preset","unknown-endpoint","other-endpoint","stale-context"}){
        const std::string_view kind=arm;Environment control;selectPs(control,kind!="non-Win5");
        if(kind=="different-preset")control.persona="steamdeck";
        if(kind=="unknown-endpoint")control.target=Fact::Unknown;
        if(kind=="other-endpoint")control.matchedPsId=B;
        if(kind=="stale-context")control.active=false;
        const auto before=read(control.file);const auto denied=cold::run(control);
        check(!denied.clean() && read(control.file)==before && !control.unhideCalls && !control.refreshCalls && !control.consumeOrigins,
            "selected PS fallback rejects wrong model/preset, foreign/unknown endpoint or stale context");
    }
    observation={{"blockedRefresh",firstObservation},{"returnedPhysical",returnedObservation},{"negativeControls",controls},
        {"canonicalPinFailure",canonicalPinFailure},
        {"fenceClearAfterAcknowledgedUninstall",fenceClearRows},
        {"confirmedHiddenRootReturn",confirmedObservation},
        {"targetOnlyOffAttempts",targetOnlyOffAttempts},
        {"rev1744ColdReplay",{{"off",cold::reasonName(bootOff.reason)},{"on",cold::reasonName(bootOn.reason)},
            {"transientAbsence",cold::reasonName(bootTransient.reason)},{"completeAbsence",boot.observe(bootSettled)}}},
        {"scopedReclaims",scopedReclaims},
        {"remainingPsReopen",{{"present",cold::reasonName(blockedOn.reason)},
            {"unknown",cold::reasonName(unknownOn.reason)},{"absent",cold::reasonName(clearedOn.reason)}}},
        {"unhiddenOldChild",staleVisible.observe(visibleResult)},{"hiddenOldChild",staleHidden.observe(hiddenResult)},
        {"unprovenRoot",staleRoot.observe(rootResult)},{"lateHiddenOldChild",raced.observe(racedResult)},
        {"selectedPsPresent",on.observe(onResult)},{"selectedPsDurableResume",interrupted.observe(resumed)},
        {"selectedPsAbsentFirstPending",absentPendingObservation},{"selectedPsAbsentFirstFinished",absentFirst.observe(absentFinished)},
        {"selectedPsDisappearedDuringReturn",dropped.observe(droppedResult)}};
#ifdef YMCC_FIXTURE_PS_CREATE_RECEIPT
    observation["productionCreateReceiptToColdOff"]=createReceiptRows;
    observation["win4ProductionCreateReceiptToColdOff"]=win4CreateReceiptRows;
#endif
    observation["legacyInstallationHistory"]=legacyInstallationRows;
});}
#ifdef YMCC_FIXTURE_SESSION_END
constexpr char win5PsSessionName[]="win5/ps-edge-session-end-stale";
std::vector<std::string> sessionCalls;
std::atomic<bool> g_sgCleanupDone{false}, g_sgInSuspend{false};
bool fixturePendingLease=false, fixtureMarkerWritable=true;
std::mutex g_sgOpMtx;
namespace sessionPower=ymcc::sleeppower;
namespace inputPower=ymcc::inputHost::sharedPower;
sessionPower::SharedPowerV1 sessionPowerValue;
int __cdecl readSessionPower(sessionPower::SharedPowerV1* out,std::uint32_t bytes){
    if(!out||bytes!=sizeof(*out))return 0;
    *out=sessionPowerValue;return 1;
}
struct { void requestExitFence(){sessionCalls.emplace_back("decky-fence");} } g_deckySidebarRuntime;
namespace ymcc::manualdebug { void retire(){sessionCalls.emplace_back("debug-retire");} }
namespace ymcc::screenpads { void release(){sessionCalls.emplace_back("pads-release");} }
void cpuUvTrialStop(const char*){}
void closeScreenTouchpadsForExit(const char*){sessionCalls.emplace_back("pads-close");}
void inputEvidenceFlushForExit(){sessionCalls.emplace_back("flush");}
struct SgSleepTarget { bool markerOwned=false; unsigned long long powerGeneration=0; };
struct SgResumeResult { int count=0; };
enum class SgDirectoryResumePurpose { ExitCleanup };
constexpr auto SG_SLEEP_LEASE_DIR="sleep",SG_MANUAL_DIR="manual";
void sgCancelWakeGameRecoveryUnlocked(const char*){sessionCalls.emplace_back("cancel-game-recovery");}
void sgRecordFact(const char* name,const J& detail=J::object()){
    if(std::string_view(name)=="sleep-exit-cleanup-deferred"){
        need(detail.at("reason")=="sleep-worker-busy","deferred reason");
        sessionCalls.emplace_back("sg-deferred");
    }
    if(std::string_view(name)=="sleep-exit-cleanup-complete"){
        const auto final=detail.at("finalizeSession").get<bool>();
        const bool clean=detail.at("sessionClean").get<bool>();
        need(detail.at("pendingMarkers").get<bool>()==fixturePendingLease,"pending recovery evidence");
        need(clean==(final&&!fixturePendingLease&&fixtureMarkerWritable),"clean requires successful final marker");
        sessionCalls.emplace_back(!final?"sg-query":clean?"sg-final":"sg-unfinished");
    }
}
bool sgReadSleepTarget(SgSleepTarget&){return false;}
bool sgResumeSleepTargetUnlocked(unsigned long long,bool,int,std::function<bool()>,void*,SgDirectoryResumePurpose){
    throw std::runtime_error("unexpected sleep target resume");
}
SgResumeResult sgResumeTrackedAllUnlocked(SgDirectoryResumePurpose){sessionCalls.emplace_back("resume-owned");return {};}
bool sgHasMarkerFiles(const char*){return fixturePendingLease;}
bool sessionMarkerMarkClean(){sessionCalls.emplace_back("persist-session-clean");return fixtureMarkerWritable;}
static bool sgCleanupBeforeExit(bool nonBlocking,bool finalizeSession=true);
#include "nonfinal-cleanup.inc"
void inputCaptureBeginExitOwner(WPARAM code,const char* reason){
    need(code==0&&std::string_view(reason)=="end-session","use the existing terminal owner");
    sessionCalls.emplace_back("input-exit-seal");
}
bool tryStartExitCleanupWorker(HWND){sessionCalls.emplace_back("existing-exit-worker");return true;}
LRESULT sessionMessage(HWND h,UINT m,WPARAM w){
    switch(m){
#include "session-end.inc"
    default:return -1;
    }
}
#ifdef YMCC_FIXTURE_SESSION_CLAIMED_OFFER
#include "session-claimed-case.inc"
#endif
void win5PsSessionCase(){runCase(win5PsSessionName,[]{
    sessionCalls.clear();g_sgCleanupDone=false;g_sgInSuspend=true;
    sessionPowerValue={};sessionPowerValue.generation=1;
    sessionPowerValue.flags=sessionPower::kKnown|sessionPower::kHardwareAllowed;
    sessionPower::RevocationMirrors powerMirrors;
    inputPower::Cache inputCache;
    const auto beforeQuery=inputCache.acquire(readSessionPower,powerMirrors,false);
    check(beforeQuery&&beforeQuery->current(),"active input has a current original shared-power scope");
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    namespace remote=sessionRemote::remote;
    sessionRemote::Peer peer;
    need(peer.start(),"private process peer could not start");
    remote::NativeProvider provider(readSessionPower,powerMirrors,1);
    remote::NativeRemoteTransport transport(provider);
    inputPower::RemoteOffers offers;
    const std::string run="private-session-ps5",nonce="private-nonce";
    constexpr auto frame=remote::Purpose::InputFrame;
    const std::string* header=nullptr;
    inputPower::RemoteOffers::Ticket originalOffer;
    const auto prepare=[&](const auto& scope,auto& ticket){
        return offers.prepare(provider,transport,scope,peer.handle(),run,3,nonce,frame,header,ticket);
    };
    check(prepare(beforeQuery,originalOffer)&&header&&!header->empty()&&originalOffer.remote&&
        provider.outstanding()==1,"real provider publishes an original authenticated frame offer");
    // No managed Host is used; feed the corresponding ACK into the local cache.
    if(originalOffer.remote)offers.accepted(originalOffer);
#endif
    check(sessionMessage(nullptr,WM_QUERYENDSESSION,0)==TRUE &&
        sessionCalls==std::vector<std::string>{"debug-retire","pads-release","cancel-game-recovery","resume-owned","sg-query"},
        "query runs actual nonfinal cleanup without persisting a clean session or sealing input");
    check(!g_sgInSuspend&&!g_sgCleanupDone&&beforeQuery&&beforeQuery->current(),
        "nonfinal local cleanup does not revoke an unchanged public Ready observation");
    sessionCalls.clear();
    check(sessionMessage(nullptr,WM_ENDSESSION,FALSE)==0 && sessionCalls.empty() && !g_sgCleanupDone,
        "canceled session does not seal or start cleanup");
    const auto afterCancel=inputCache.acquire(readSessionPower,powerMirrors,false);
    check(beforeQuery&&afterCancel==beforeQuery&&afterCancel->current(),
        "canceled session retains the original input scope without a new generation or a manual re-enable");
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    inputPower::RemoteOffers::Ticket afterCancelOffer;
    const auto retainedOffer=prepare(afterCancel,afterCancelOffer)&&!header&&afterCancelOffer.remote&&
        afterCancelOffer.remote==originalOffer.remote&&provider.outstanding()==1;
    check(retainedOffer,"production RemoteOffers reuses the acknowledged offer after query and cancel");
#endif
    sessionPowerValue.flags|=sessionPower::kNotificationPending;
    ++sessionPowerValue.observedNotificationSequence;
    check(beforeQuery&&!beforeQuery->current()&&!inputCache.acquire(readSessionPower,powerMirrors,false),
        "real input admission still vetoes a pending notification after cancellation");
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    inputPower::RemoteOffers::Ticket rejectedOffer=afterCancelOffer;
    const auto pendingRejected=!prepare(beforeQuery,rejectedOffer)&&!header&&!rejectedOffer.remote&&
        originalOffer.remote&&!originalOffer.remote->current(peer.handle(),frame);
    check(pendingRejected,"pending notification invalidates the real cached offer without returning an old ticket");
#endif
    sessionPowerValue.flags&=~sessionPower::kNotificationPending;
    ++sessionPowerValue.generation;
    const auto nextReady=inputCache.acquire(readSessionPower,powerMirrors,false);
    check(nextReady&&nextReady!=beforeQuery&&nextReady->current()&&beforeQuery&&!beforeQuery->current(),
        "new Ready supplies a fresh scope and does not resurrect the expired scope");
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    inputPower::RemoteOffers::Ticket newOffer;
    const auto freshOffer=prepare(nextReady,newOffer)&&header&&!header->empty()&&newOffer.remote&&
        newOffer.remote!=originalOffer.remote&&newOffer.remote->binding().captured.generation==sessionPowerValue.generation&&
        provider.outstanding()==1;
    check(freshOffer,"new Ready grants a fresh real offer for the original held peer with no extra outstanding slot");
    const auto exited=peer.finish();
    inputPower::RemoteOffers::Ticket deadOffer=newOffer;
    const auto deadRejected=exited&&nextReady&&nextReady->current()&&
        !prepare(nextReady,deadOffer)&&!header&&!deadOffer.remote;
    check(deadRejected,"a genuinely exited held peer cannot obtain or reuse a real offer even in Ready");
    offers.reset(&provider);transport.stop();
    check(!transport.running(),"private provider transport stops and joins");
#endif
    check(sessionMessage(nullptr,WM_ENDSESSION,TRUE)==0 && sessionCalls==std::vector<std::string>{
        "decky-fence","input-exit-seal","pads-close","existing-exit-worker","flush",
        "cancel-game-recovery","resume-owned","persist-session-clean","sg-final"}&&g_sgCleanupDone,
        "confirmed session seals input and dispatches existing exit worker before marking session clean");

    Environment env;
    const auto physical=origin("win5-physical130","dualsense-edge");
    const auto target=origin("win5-target130","dualsense-edge",false);
    const tr::AcceptedPsPin historical{"ROOT\\HIDClass\\HM_0000",{"HID\\HIDCLASS\\1&74102611&0&0000"},1};
    env.addPath(physical,A);env.addPath(physical,C);env.addPath(physical,root);
    env.addTarget(target);env.addPin(target,historical);
    env.hidden={A,C,root,B};env.reopen();
    const auto before=read(env.file);
    env.target=Fact::Alive;
    const auto blocked=cold::run(env);
    check(blocked.reason==cold::Reason::TargetAbsenceUnproven&&!blocked.clean(),"dead owners do not prove present PS target absent");
    check(env.visibilityCalls==0&&env.unhideCalls==0&&env.consumePaths==0&&env.consumeOrigins==0,
        "present target blocks visibility work and both durable settlements");
    check(read(env.file)==before&&env.session->record()->obligations.size()==2,"blocked OFF keeps both original duties");
    check(env.census.size()==1&&env.census[0]==J::array({historical.sdkRootInstanceId,historical.hidInstanceIds[0]}),
        "original pinned root and child reach the negative census");
    const auto blockedObservation=env.observe(blocked);

    env.reopen();env.target=Fact::Proven;
    const auto returned=cold::run(env);
    check(returned.clean()&&returned.settledPaths==3&&returned.settledOrigins==2,
        "subsequent complete absence authorizes original owned readback and settlement");
    check(env.unhideCalls==3&&env.visibilityCalls==6&&env.hidden==std::vector<std::string>{B},
        "only the three owned keys are unhidden and read back");
    env.reopen();
    check(env.session->record()->obligations.empty(),"both original duties stay settled on reopen");
    env.verifySafety();observation=env.observe(returned);
    observation["blockedOff"]=blockedObservation;observation["sessionDispatch"]=sessionCalls;
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    observation["remoteOffer"]={{"actualProvider",true},{"retainedAfterCancel",retainedOffer},
        {"pendingNotificationRejected",pendingRejected},{"freshOfferInNewReady",freshOffer},
        {"signaledPeerRejected",deadRejected},{"peerExitZero",exited},{"managedHostImportExecuted",false}};
#endif
#ifdef YMCC_FIXTURE_SESSION_CLAIMED_OFFER
    observation["claimedManagedOffers"]=verifyManagedClaimedSessionOffers();
#endif
});}
#endif
void visibilityUnknownCase(bool selected=false){
    normalCase(visibilityUnknownName,[selected](Environment& env){
#ifdef YMCC_FIXTURE_CLI_READBACK
        if(selected){env.missingReadbackCli=true;return;}
#else
        (void)selected;
#endif
        env.visibilityKnown=false;
    },cold::Reason::VisibilityUnproven,false,0,true
#ifdef YMCC_FIXTURE_CLI_READBACK
    ,[selected](const Environment& env){
        if(!selected)return;
        check(env.visibilityCalls==1&&readbackCalls==1,"production visibility probes CLI exactly once");
        check(exactDevList&&readbackError==ERROR_FILE_NOT_FOUND,"production requests --dev-list and receives controlled missing CLI");
        check(env.consumePaths==0&&env.consumeOrigins==0,"missing CLI never consumes path or origin duty");
        observation["missingCliReadback"]={{"calls",readbackCalls},{"exactDevList",exactDevList},{"win32Error",readbackError},{"unhideCalls",env.unhideCalls},{"consumePaths",env.consumePaths},{"consumeOrigins",env.consumeOrigins}};
    }
#endif
    );
}
void parserTests(){
    const std::vector<std::pair<std::string,std::string>> good={{"empty",""},{"whitespace"," \t\r\n\n"},{"one","--dev-hide \""+A+"\"\r\n"},{"two","--dev-hide \""+A+"\"\n--dev-hide \""+B+"\""},{"trim"," \t--dev-hide \""+A+"\" \r\n"}};
    for(const auto& [name,input]:good)runCase("parse/positive-"+name,[&]{std::vector<std::string> out={"preserve"};check(cold::parseHidden(input,out),"valid complete list accepted");check(out.size()==(name=="empty"||name=="whitespace"?0:name=="two"?2:1),"entire valid list parsed");});
    std::vector<std::pair<std::string,std::string>> bad={{"stderr","--dev-hide \""+A+"\"\nAccess denied\n"},{"stderr-before","ERROR: failed\n--dev-hide \""+A+"\"\n"},{"wrong-prefix","--dev-list \""+A+"\""},{"missing-quote","--dev-hide \""+A},{"bare-id",A},{"empty-id","--dev-hide \"\""},{"embedded-quote","--dev-hide \""+A+"\"stderr\""},{"duplicate","--dev-hide \""+A+"\"\n--dev-hide \""+A+"\""},{"duplicate-fold","--dev-hide \""+A+"\"\n--dev-hide \"hid\\vid_1234&pid_5678\\owned-a\""},{"nul",std::string("--dev-hide \"")+A+std::string("\0",1)+"\""},{"control","--dev-hide \"HID\\NODE\\BAD\tID\""},{"invalid-instance","--dev-hide \"HID\\..\\A\""},{"truncated-prefix","--dev-hide \"HID\\"},{"byte-limit",std::string(1024*1024+1,' ')},{"id-limit","--dev-hide \"HID\\NODE\\"+std::string(504,'A')+"\""}};
    for(const auto& [name,input]:bad)runCase("parse/reject-"+name,[&]{std::vector<std::string> out={"UNCHANGED"};const auto before=out;check(!cold::parseHidden(input,out),"malformed incomplete duplicate or bounded data rejected");check(out==before,"parser output unchanged on failure");});
    runCase("parse/exact-byte-bound",[]{std::vector<std::string> out={"old"};check(cold::parseHidden(std::string(1024*1024,' '),out)&&out.empty(),"exact byte limit remains valid whitespace");});
    runCase("parse/exact-id-bound",[]{const std::string id="HID\\NODE\\"+std::string(503,'A');std::vector<std::string> out;check(id.size()==512&&cold::parseHidden("--dev-hide \""+id+"\"",out)&&out==std::vector<std::string>{id},"exact instance-byte bound accepted");});
    runCase("parse/count-bound",[]{std::string input;for(unsigned n=0;n<4096;++n)input+="--dev-hide \"HID\\NODE\\ID-"+std::to_string(n)+"\"\n";std::vector<std::string> out;check(cold::parseHidden(input,out)&&out.size()==4096,"4096 complete list rows accepted");input+="--dev-hide \"HID\\NODE\\OVERFLOW\"\n";out={"UNCHANGED"};check(!cold::parseHidden(input,out)&&out==std::vector<std::string>{"UNCHANGED"},"4097th row rejected without output publication");});
}
void algorithmTests(){
    runCase("empty/missing-zero-environment-io",[]{Environment env;need(env.session->ready(),"actual Missing Session ready");const auto result=cold::run(env);check(result.clean()&&result.reason==cold::Reason::Complete,"empty record completes historical duty check");check(env.ioCount==0&&env.unhideCalls==0&&env.consumePaths==0&&env.consumeOrigins==0,"empty record performs zero Environment OS/driver/persistence IO");check(GetFileAttributesW(env.file.c_str())==INVALID_FILE_ATTRIBUTES,"empty run creates no record file");observation=env.observe(result);});
    runCase("empty/existing-zero-environment-io",[]{Environment env;need(tr::store(env.file,*env.session->record()).committed(),"real store empty existing record");env.reopen();const auto before=read(env.file);const auto result=cold::run(env);check(result.clean()&&env.ioCount==0,"existing empty record avoids every external leaf");check(read(env.file)==before,"existing empty file unchanged");observation=env.observe(result);});
    runCase("guard/store-unavailable",[]{Environment env;env.session.reset();raw(env.file,"{broken");env.reopen();need(!env.session->ready(),"actual Invalid Session retained");const auto result=cold::run(env);check(!result.clean()&&result.reason==cold::Reason::StoreUnavailable,"failed open is never an empty record");check(env.ioCount==0&&read(env.file)=="{broken","failed store open preserved without external work");observation=env.observe(result);});
    runCase("guard/weak-binding",[]{Environment env(weak);env.addPath(origin());const auto before=read(env.file);const auto result=cold::run(env);check(result.reason==cold::Reason::WeakBinding&&!result.clean(),"weak historical binding defers");check(env.ioCount==0&&env.unhideCalls==0&&read(env.file)==before,"weak binding authorizes no external work");observation=env.observe(result);});
    runCase("guard/legacy-protocol-zero",[]{Environment env;env.addPath(origin("legacy130","elite",true,0));const auto before=read(env.file);env.reopen();check(env.session->record()->obligations[0].origin.cliWriterProtocol==0,"real128 data roundtrip preserves protocol0");const auto result=cold::run(env);check(result.reason==cold::Reason::LegacyWriter&&!result.clean(),"legacy protocol never acquires writer proof");check(env.ioCount==0&&env.unhideCalls==0&&read(env.file)==before,"legacy duty stays durable with zero external IO");observation=env.observe(result);});
    normalCase("guard/context-retired",[](auto& e){e.active=false;},cold::Reason::ContextRetired,false,0,true);
    normalCase("guard/native-alive",[](auto& e){e.native=Fact::Alive;},cold::Reason::NativeWriterUnproven,false,0,true);
    normalCase("guard/native-unknown",[](auto& e){e.native=Fact::Unknown;},cold::Reason::NativeWriterUnproven,false,0,true);
    normalCase("guard/host-alive",[](auto& e){e.host=Fact::Alive;},cold::Reason::HostWriterUnproven,false,0,true);
    normalCase("guard/host-unknown",[](auto& e){e.host=Fact::Unknown;},cold::Reason::HostWriterUnproven,false,0,true);
    normalCase("guard/CLI-pending",[](auto& e){e.cli=Fact::Alive;},cold::Reason::CliWriterUnproven,false,0,true);
    normalCase("guard/CLI-unknown",[](auto& e){e.cli=Fact::Unknown;},cold::Reason::CliWriterUnproven,false,0,true);
    normalCase("guard/target-present",[](auto& e){e.target=Fact::Alive;},cold::Reason::TargetAbsenceUnproven,false,0,true);
#ifdef YMCC_FIXTURE_WIN4_LEGACY_REPLAY
    win4LegacyReplay();
#else
    runCase("win4/ps-edge-present-after-writer-exit",[]{
        // The default suite retains the generic no-authority guard. The
        // explicit selector also compiles the production async legacy worker.
        J alternatives=J::array();
        for(const auto& match:{win5Pin.sdkRootInstanceId,win5Pin.hidInstanceIds.front()}){
            Environment env;
            const auto prior=origin("win4-ps-edge-present","dualsense-edge",false);
            env.addTarget(prior);env.addPin(prior,win5Pin);env.reopen();
            env.persona="dualsense-edge";env.exactWin5=false;env.target=Fact::Alive;
            env.matchedPsId=match;env.reclaim=Environment::Reclaim::Owned;
            const auto before=read(env.file);
            const auto revision=env.revision();
            cold::Result result;
            for(unsigned pass=1;pass<=3;++pass){
                result=cold::run(env);
                check(result.reason==cold::Reason::TargetAbsenceUnproven&&!result.clean(),
                    "both dead writers do not prove historical PS target absence");
                check(env.targetCalls==pass&&env.reclaimRequests==pass&&!env.reclaimAcquire&&!env.reclaimWrites,
                    "exact census match without a supported model gets no lease or writes");
                check(env.census[pass-1]==J::array({win5Pin.sdkRootInstanceId,win5Pin.hidInstanceIds.front()}),
                    "both exact ledger IDs reach each absence census");
                check(!env.unhideCalls&&!env.refreshCalls&&!env.consumePaths&&!env.consumeOrigins&&
                    env.revision()==revision&&read(env.file)==before,
                    "deferred pass preserves the historical duty byte for byte");
                env.reopen();
            }
            check(env.session->record()->obligations.size()==1,"one original duty remains after reopen");
            env.verifySafety();
            alternatives.push_back({{"modeledMatch",match==win5Pin.sdkRootInstanceId?"root":"hid-child"},
                {"result",env.observe(result)}});
        }
        observation["alternatives"]=std::move(alternatives);
    });
#endif
    normalCase("guard/target-unknown",[](auto& e){e.target=Fact::Unknown;},cold::Reason::TargetAbsenceUnproven,false,0,true);
    visibilityUnknownCase();
    normalCase("guard/ancestry-unproven",[](auto& e){e.ancestry=false;},cold::Reason::PhysicalAncestryUnproven,false,0,true);
    normalCase("owned/exact-A-foreign-B",[](auto&){},cold::Reason::Complete,true,1);
    normalCase("owned/ACK-lost-readback-removed",[](auto& e){e.ack=false;},cold::Reason::Complete,true,1);
    normalCase("settlement/still-hidden-retains-duty",[](auto& e){e.apply=false;},cold::Reason::PathStillHidden,false,1,true);
    normalCase("settlement/readback-unknown-retains-duty",[](auto& e){e.failVisibilityFrom=2;},cold::Reason::VisibilityUnproven,false,1,true);
    normalCase("owned/already-not-hidden-no-unhide",[](auto& e){e.hidden={B};},cold::Reason::Complete,true,0);
    normalCase("guard/controlled-exception",[](auto& e){e.throwVisibility=true;},cold::Reason::Exception,false,0,true);
    runCase("target-only/complete-negative-census",[]{Environment env;env.addTarget(origin("target130","elite",false));const auto result=cold::run(env);check(result.clean()&&env.unhideCalls==0&&result.settledOrigins==1,"no-source target-only duty can settle by complete target/writer proof");check(env.targetCalls>=2&&!env.census.empty()&&env.census[0].empty(),"empty known pin set still reaches complete target census");check(env.session->record()->obligations.empty(),"actual Session target-only debt committed empty");env.verifySafety();observation=env.observe(result);});
    runCase("target-only/present-refuses-empty-pin-shortcut",[]{Environment env;env.addTarget(origin("target-present130","elite",false));env.target=Fact::Alive;const auto before=read(env.file);const auto result=cold::run(env);check(result.reason==cold::Reason::TargetAbsenceUnproven&&!result.clean(),"no known IDs does not prove every supported family absent");check(env.unhideCalls==0&&env.consumeOrigins==0&&read(env.file)==before,"present target-only debt remains on disk");env.verifySafety();observation=env.observe(result);});
    runCase("pin/repeated-historical-case-fold-dedup",[]{Environment env;const auto one=origin("pin-one130","dualsense-edge",false),two=origin("pin-two130","dualsense-edge",false);env.addPin(one,pin());env.addPin(two,pin(true));env.reopen();const auto result=cold::run(env);check(result.clean()&&result.settledOrigins==2,"historical duplicate pins settle separate exact origins");check(!env.census.empty()&&env.census[0].size()==2,"same historical root and HID case variants deduplicated");check(std::all_of(env.census.begin(),env.census.end(),[](const auto& ids){return ids.size()==2;}),"pins flow only as negative census witnesses");check(env.unhideCalls==0&&env.session->record()->obligations.empty(),"pins never authorize a path mutation or current admission");env.verifySafety();observation=env.observe(result);});
    runCase("store/path-failure-real-private-replace",[]{Environment env;env.addPath(origin());env.failPathAt=1;const auto before=read(env.file);const auto result=cold::run(env);check(result.reason==cold::Reason::PathCommitFailed&&!result.clean(),"actual failed store cannot publish settled path");check(read(env.file)==before&&!env.session->record()->obligations.empty(),"failed path commit preserves file and Session duty");check(!env.storeFailures.empty()&&env.storeFailures[0]["memoryUnchanged"]==true&&env.storeFailures[0]["diskUnchanged"]==true,"real Session preserves old candidate on private sharing violation");env.verifySafety();observation=env.observe(result);});
    runCase("store/origin-failure-real-private-replace",[]{Environment env;env.addTarget(origin("origin-only130","elite",false));env.failOriginAt=1;const auto before=read(env.file);const auto result=cold::run(env);check(result.reason==cold::Reason::OriginCommitFailed&&!result.clean(),"actual failed origin settlement defers");check(env.consumeOrigins==1&&read(env.file)==before&&!env.session->record()->obligations.empty(),"origin store failure keeps durable target duty");env.verifySafety();observation=env.observe(result);});
    runCase("store/partial-commit-reopen-resume",[]{Environment env;const auto o=origin("partial130");env.addPath(o);env.addPath(o,C);env.addTarget(o);env.hidden={A,C,B};env.failPathAt=2;const auto first=cold::run(env);check(first.reason==cold::Reason::PathCommitFailed&&first.settledPaths==1,"first real path commit survives second store failure");const auto committed=J::parse(read(env.file));check(committed["obligations"][0]["paths"].size()==1&&committed["obligations"][0]["paths"][0]["instanceId"]==C,"private file contains only uncommitted path duty");env.failPathAt=0;env.reopen();const auto previousUnhides=env.unhideCalls;const auto second=cold::run(env);check(second.clean()&&env.session->record()->obligations.empty(),"new actual Session resumes committed historical debt");check(env.unhideCalls==previousUnhides,"already-removed paths are not reissued on resume");env.verifySafety();observation=env.observe(second);observation["firstResult"]={{"reason",cold::reasonName(first.reason)},{"settledPaths",first.settledPaths}};observation["intermediateDisk"]=committed;});
}
void expiryMatrix(){
    Environment reference;const auto o=origin("matrix130");reference.addPath(o);reference.addTarget(o);const auto baseline=cold::run(reference);need(baseline.clean(),"reference IO sequence must complete");const auto trace=reference.events;
    for(unsigned index=1;index<=trace.size();++index){const auto operation=trace[index-1]["operation"].get<std::string>();runCase("context/expire-after-"+std::to_string(index)+"-"+operation,[&,index]{Environment env;const auto exact=origin("matrix130");env.addPath(exact);env.addTarget(exact);env.expireAfter=index;const auto result=cold::run(env);check(!env.active&&env.ioCount>=index,"controlled original context expires at selected real IO return");env.verifySafety();check(env.lateWrites==0,"expiry after any IO forbids later unhide or Session consumption");observation=env.observe(result);observation["expiredAfter"]=index;observation["referenceOperation"]=trace[index-1]["operation"];});}
}
}
int wmain(int argc,wchar_t** argv){
#ifdef YMCC_FIXTURE_SESSION_REMOTE_OFFER
    if(argc==2&&std::wstring_view(argv[1])==sessionRemote::kPeerSwitch)return 0;
    if(argc!=4||std::wstring_view(argv[3])!=L"win5/ps-edge-session-end-stale")return 2;
#endif
    bool selected=false;
#ifdef YMCC_FIXTURE_CLI_READBACK
    selected=argc==4&&std::wstring(argv[3])==L"guard/visibility-unknown";
#endif
#ifdef YMCC_FIXTURE_SESSION_END
    selected=argc==4&&std::wstring(argv[3])==L"win5/ps-edge-session-end-stale";
#endif
    const bool coldOff=argc==4&&std::wstring(argv[3])==L"win5/ps-edge-cold-off-physical-return";
    const bool sharedLateWriter=argc==4&&std::wstring(argv[3])==L"settlement/all-personas-late-writer";
    if(argc==4){
        const std::wstring key=argv[3];
        if(key==L"owned/exact-A-foreign-B"||key==L"settlement/still-hidden-retains-duty"||
           key==L"win4/ps-edge-present-after-writer-exit")onlyAlgorithmCase.assign(key.begin(),key.end());
    }
    if(argc!=3&&!selected&&!coldOff&&!sharedLateWriter&&onlyAlgorithmCase.empty())return 2;
    outputRoot=argv[1];
    if(!onlyAlgorithmCase.empty())algorithmTests();
    else if(coldOff)win5PsColdOffCase();
    else if(sharedLateWriter)sharedLateWriterCase();
    else if(selected){
#ifdef YMCC_FIXTURE_SESSION_END
        win5PsSessionCase();
#else
        visibilityUnknownCase(true);
#endif
    }else{
        parserTests();algorithmTests();expiryMatrix();win5PsColdOffCase();sharedLateWriterCase();
#ifdef YMCC_FIXTURE_SESSION_END
        win5PsSessionCase();
#endif
    }
    J result={{"pass",failures.empty()},{"caseCount",cases.size()},{"assertions",assertions},{"failures",failures},{"cases",cases},{"actualConsumer","native coldExecution::run(Environment&)"},{"actualSessionAndStore",true},{"realPrivateFileIo",true},{"controlledOSAndDriverPorts",true},{"ordinaryCliOrHostRuns",0},{"realDeviceCalls",0},{"currentAdmissionApiAvailable",false}};raw(argv[2],result.dump(2)+"\n");std::cout<<J({{"pass",failures.empty()},{"cases",cases.size()},{"assertions",assertions},{"failures",failures}}).dump()<<"\n";return failures.empty()?0:1;
}
