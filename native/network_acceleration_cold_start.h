#pragma once
// Included after network_acceleration_wake.h. A direct 302 login action can
// exit 0 without leaving either the daemon or its proxy. This is a one-shot
// cold boot check, never a fallback for resume, Home or a manual toggle.
namespace ymcc::networklogon::cold {
using Hint = std::shared_ptr<ColdLogonReceipt>;

inline Hint prepare() noexcept {
    try {
        // Read-only for the ordinary BAT. This is not a worker receipt.
        return std::make_shared<ColdLogonReceipt>(LR"(Local\YeManCC.NetworkLogon.Boot.v1.ColdV15)");
    } catch (...) { return {}; }
}

inline bool selected(const json& document) {
    const auto& modes=document.at("extensions").at("bootModes");
    const auto& boot=modes.at("boot");
    return modes.at("schema")==1 && (boot=="steam"||boot=="xbox-steam") &&
        modes.value("bootEnabled",json(true))==true &&
        document.at("startupDesired").at("networkAccelerationOnBoot")==true;
}

inline bool optedIn() noexcept {
    try {
        SettingsFileGuard guard;
        // Never recover a launch authorization from a backup or legacy mirror.
        const auto doc=ymcc::settingsBaseline::parseDocument(ymSettingsReadRaw(YM_SETTINGS_FILE));
        return ymcc::settingsBaseline::supported(doc)&&selected(doc);
    } catch (...) { return false; }
}

// The ordinary pre-launch signal never permits an already running Steam.
// If Native started later, accept only the launcher and child still held by
// this BAT, not a gamepad URI, hot client, recycled PID or stale event.
struct LaunchRecord {
    rtsslogon::Clock requested;
    ULONGLONG batBirth=0,steamBirth=0;
    DWORD bat=0,steam=0;
};
static_assert(sizeof(LaunchRecord)==40&&offsetof(LaunchRecord,bat)==32);

inline bool readLaunch(LaunchRecord& record) noexcept {
    MemoryHandle section(OpenFileMappingW(FILE_MAP_READ,FALSE,
        LR"(Local\YeManCC.NetworkLogon.Boot.v1.ColdDispatch2)"));
    if(!section.value)return GetLastError()==ERROR_FILE_NOT_FOUND;
    auto data=MapViewOfFile(section.value,FILE_MAP_READ,0,0,sizeof(record));
    if(!data)return false;
    memcpy(&record,data,sizeof(record));
    UnmapViewOfFile(data);
    return record.bat&&record.steam&&record.bat!=record.steam&&record.batBirth&&record.steamBirth>=record.batBirth;
}
inline bool bindProcess(MemoryHandle& pin,DWORD pid,ULONGLONG birth,DWORD session) noexcept {
    pin.value=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
    FILETIME created{},exit{},kernel{},user{};
    DWORD actual=0;
    return pin.value&&ProcessIdToSessionId(pid,&actual)&&session==actual&&
        GetProcessTimes(pin.value,&created,&exit,&kernel,&user)&&
        ((static_cast<ULONGLONG>(created.dwHighDateTime)<<32)|created.dwLowDateTime)==birth;
}
struct Launch {
    LaunchRecord record{};
    MemoryHandle bat{nullptr},steam{nullptr};
    bool bind(DWORD session) noexcept {
        return readLaunch(record)&&(!record.steam||
            (bindProcess(bat,record.bat,record.batBirth,session)&&
             bindProcess(steam,record.steam,record.steamBirth,session)));
    }
    bool current() const noexcept {
        return !record.steam||(rtsslogon::continuous(record.requested,rtsslogon::sample())&&
            WaitForSingleObject(bat.value,0)==WAIT_TIMEOUT&&WaitForSingleObject(steam.value,0)==WAIT_TIMEOUT);
    }
};
inline const char* occupied(const UpdateAccelProcessSnapshot& snapshot,const LaunchRecord& record) {
    if(!snapshot||snapshot->status!=ymcc::processInventory::Status::Complete)return "inventory-unknown";
    bool child=false,parent=false;
    for(const auto& row:snapshot->rows){
        if(!row.pid)continue;
        const auto name=row.name.c_str();
        if(!_wcsicmp(name,L"steamcommunity_302.cli.exe"))return "cli-present";
        if(!_wcsicmp(name,L"steamcommunity_302.caddy")||!_wcsicmp(name,L"steamcommunity_302.caddy.exe"))return "caddy-present";
        if(!_wcsicmp(name,L"Steam.exe")){
            if(row.pid!=record.steam||row.parentPid!=record.bat)return "steam-already-started";
            child=true;
        }
        if(row.pid==record.bat&&!_wcsicmp(name,L"powershell.exe"))parent=true;
    }
    return record.steam&&(!child||!parent)?"launch-not-current":nullptr;
}

struct Result {
    const char* reason="not-qualified";
    const char* field="none";
    bool attempted=false, accepted=false;
    HRESULT hr=S_OK;
    int ageSeconds=-1;
    int delaySeconds=-1;
    unsigned slot=static_cast<unsigned>(slots.size());
    Launch launch;
};

// OLE DATE is a local scheduler timestamp, not a monotonic lifetime.
// A recent run narrows an independently confirmed new boot; it never grants it.
inline int localAge(DATE last,DATE now) noexcept {
    if(!(last>0 && now>=last && now-last<1.0))return -1;
    return static_cast<int>((now-last)*86400.0+0.5);
}
inline DATE localNow() noexcept {
    SYSTEMTIME time{};GetLocalTime(&time);DATE result{};
    return SystemTimeToVariantTime(&time,&result)?result:0;
}

inline int readDelay(ITaskDefinition& definition) noexcept {
    ComPtr<ITriggerCollection> triggers;
    ComPtr<ITrigger> trigger;
    ComPtr<ILogonTrigger> login;
    Text delay;
    if(FAILED(definition.get_Triggers(&triggers))||!triggers||
       FAILED(triggers->get_Item(1,&trigger))||!trigger||FAILED(trigger.As(&login))||!login||
       FAILED(login->get_Delay(&delay.value)))return -1;
    const auto value=delay.view();
    if(value.empty())return 0;
    if(value.size()<4||value.size()>8||value.substr(0,2)!=L"PT"||value.back()!=L'S')return -1;
    int seconds=0;
    for(const auto ch:value.substr(2,value.size()-3)){
        if(ch<L'0'||ch>L'9')return -1;
        seconds=seconds*10+static_cast<int>(ch-L'0');
    }
    return seconds;
}

// Some existing installations use a per-user interactive task. Compare
// only the current token's SID or its qualified name; never resolve a name
// supplied by a task, impersonate a principal or choose another session.
inline bool sameInteractiveUser(std::wstring_view user) {
    DWORD session=0;
    std::wstring own;
    if(user.empty()||!ProcessIdToSessionId(GetCurrentProcessId(),&session)||
       !systemlogon::detail::interactiveTokenSid(GetCurrentProcess(),own,session))return false;
    if(boottask::sameRtssActionText(user,own))return true;
    const auto slash=user.find(L'\\');
    if(slash==0)return false;
    PSID sid=nullptr;
    if(!ConvertStringSidToSidW(own.c_str(),&sid))return false;
    wchar_t account[257]{},domain[257]{};
    DWORD names=257,domains=257;
    SID_NAME_USE type{};
    const bool found=LookupAccountSidW(nullptr,sid,account,&names,domain,&domains,&type)!=FALSE;
    LocalFree(sid);
    if(!found||type!=SidTypeUser)return false;
    using boottask::sameRtssActionText;
    if(slash!=user.npos)return sameRtssActionText(user.substr(0,slash),domain)&&
        sameRtssActionText(user.substr(slash+1),account);
    // Scheduler normalizes local user SIDs to a bare SAM name. Do not
    // equate a domain user with an identically named local account.
    wchar_t machine[MAX_COMPUTERNAME_LENGTH+1]{};
    DWORD size=MAX_COMPUTERNAME_LENGTH+1;
    return GetComputerNameW(machine,&size)&&sameRtssActionText(domain,machine)&&sameRtssActionText(user,account);
}

// A RunEx does not replace the definition. Do not require migration-only
// metadata (principal context, run level, wake/catch-up flags). Still refuse
// service identities, other accounts and foreign groups.
inline HRESULT runPrincipal(ITaskDefinition& definition,const char*& field) {
    field="principal-type";
    ComPtr<IPrincipal> principal;
    HRESULT hr=definition.get_Principal(&principal);
    if(FAILED(hr)||!principal)return FAILED(hr)?hr:E_UNEXPECTED;
    TASK_LOGON_TYPE type{};
    if(FAILED(hr=principal->get_LogonType(&type)))return hr;
    Text id;
    if(type==TASK_LOGON_GROUP){
        field="principal-group";
        if(FAILED(hr=principal->get_GroupId(&id.value)))return hr;
        return boottask::localBuiltinUsersGroup(id.view())?S_OK:E_ACCESSDENIED;
    }
    if(type==TASK_LOGON_INTERACTIVE_TOKEN){
        field="principal-user";
        if(FAILED(hr=principal->get_UserId(&id.value)))return hr;
        return sameInteractiveUser(id.view())?S_OK:E_ACCESSDENIED;
    }
    return E_ACCESSDENIED;
}

inline bool directLogin(IRegisteredTask& task,Result& out) {
    ComPtr<ITaskDefinition> definition;
    out.field="definition-read";
    if(FAILED(out.hr=task.get_Definition(&definition)))return false;
    if(!definition){out.hr=E_UNEXPECTED;return false;}
    out.field="direct-action";
    if(FAILED(out.hr=validate(*definition.Get(),out.slot,Action::Legacy))||
       FAILED(out.hr=runPrincipal(*definition.Get(),out.field)))return false;
    out.field="none";
    out.delaySeconds=readDelay(*definition.Get());
    return true;
}

// Kept separate from the login worker grant. Only a completed, successful
// direct login may be resubmitted through the SAME IgnoreNew task, with no
// command-line parameters, no alternate identity and no second launcher.
template<class Current>
bool inspect(IRegisteredTask& task,DWORD session,DATE now,Current current,Result& out) {
    if(!directLogin(task,out)){out.reason="definition-unverified";return false;}
    NetworkAccelerationBootHistory::Sample sample;
    sample.read(task);
    if(sample.stateHr!=S_OK||sample.resultHr!=S_OK||sample.lastHr!=S_OK){
        out.reason="history-unknown";return false;
    }
    out.ageSeconds=localAge(sample.last,now);
    if(sample.state!=TASK_STATE_READY){out.reason="not-ready";return false;}
    if(out.ageSeconds<0||out.ageSeconds>15){
        out.reason="no-recent-login";return true; // one late observation, never a blind start
    }
    if(sample.result!=0){out.reason="login-error";return false;}
    if(!session||session>MAXLONG||!current()){out.reason="retired";return false;}
    if(auto veto=occupied(readUpdateAccelProcesses(0),out.launch.record)){out.reason=veto;return false;}
    if(!directLogin(task,out)){out.reason="definition-changed";return false;}
    VARIANT_BOOL enabled=VARIANT_FALSE;
    TASK_STATE state{};DATE last{};
    if(task.get_Enabled(&enabled)!=S_OK||enabled!=VARIANT_TRUE||task.get_State(&state)!=S_OK||
       state!=TASK_STATE_READY||task.get_LastRunTime(&last)!=S_OK||last!=sample.last){
        out.reason="login-changed";return false;
    }
    if(!current()){out.reason="retired";return false;}
    if(!optedIn()){out.reason="preference-changed";return false;}
    if(auto veto=occupied(readUpdateAccelProcesses(0),out.launch.record)){out.reason=veto;return false;}
    VARIANT empty{};ComPtr<IRunningTask> running;
    if(!current()){out.reason="retired";return false;}
    out.attempted=true;
    out.hr=task.RunEx(empty,TASK_RUN_USE_SESSION_ID,static_cast<LONG>(session),nullptr,&running);
    out.accepted=SUCCEEDED(out.hr)&&running.Get()!=nullptr;
    out.reason=FAILED(out.hr)?"scheduler-error":out.accepted?"scheduler-accepted":"unconfirmed";
    if(SUCCEEDED(out.hr))ymcc::processInventory::invalidate();
    return false;
}

template<class Current>
bool check(DWORD session,Current current,Result& out) {
    std::unique_lock lock(g_networkAccelerationTaskMutex,std::try_to_lock);
    if(!lock.owns_lock()){out.reason="task-busy";return false;}
    if(!current()){out.reason="retired";return false;}
    NetworkAccelerationTasks facts;
    if(!readNetworkAccelerationTasks(facts,current)){
        out.hr=HRESULT_FROM_WIN32(GetLastError());
        out.field="task-discovery";out.reason="task-unknown";return false;
    }
    const auto slot=preferredEnabledSlot(facts.enabled);
    if(slot>=slots.size()){out.reason="no-enabled-task";return false;}
    if(facts.enabled&facts.coordinated){out.reason="worker-owned";return false;}
    if(out.slot<slots.size()&&slot!=out.slot){out.reason="slot-changed";return false;}
    out.slot=slot;
    bool exists=false,late=false;
    const bool ok=oemVendorTaskAccess(slots[slot].name,[&](IRegisteredTask* task){
        late=inspect(*task,session,localNow(),current,out);
        return true;
    },exists);
    if(!ok||!exists){out.reason="task-unavailable";return false;}
    return late;
}

inline void offer(Hint hint,const sleeppower::SharedPowerV1& power,rtsslogon::Clock start) noexcept {
    if(!hint)return;
    try {
        // The BAT event conveys timing only, not permission. Its lifetime is
        // limited to one ordinary cold launch; this process never sets it.
        auto stage=std::make_shared<MemoryHandle>(OpenEventW(SYNCHRONIZE,FALSE,
            LR"(Local\YeManCC.NetworkLogon.ColdSteam.v1)"));
        if(!stage->value){hint->finish(false,ERROR_NOT_FOUND);return;}
        auto revoked=std::make_shared<NetworkAccelerationWakeCancellation>(observeSharedPowerRevocation(power));
        if(*revoked&&submitSteamActionToPool([hint,stage,revoked,power,start]{
            Result out;
            try {
                const HANDLE gates[]={revoked->event(),stage->value};
                const DWORD opened=WaitForMultipleObjects(2,gates,FALSE,2200);
                // The normal startup publication may advance before BAT has
                // selected cold vs hot. Never cross a power revocation. Bind
                // the exact publication at the actual cold-stage boundary.
                sleeppower::SharedPowerV1 stagePower{};
                const auto current=[&]{
                    return !g_exitRequested.load()&&!g_poolCancel.load()&&!revoked->cancelled()&&
                        WaitForSingleObject(stage->value,0)==WAIT_OBJECT_0&&
                        rtsslogon::continuous(start,rtsslogon::sample())&&out.launch.current()&&
                        sleeppower::powerPublicationCurrent(&readSharedSystemPower,stagePower)&&!revoked->cancelled();
                };
                DWORD session=0;
                if(opened!=WAIT_OBJECT_0+1)out.reason="no-cold-stage";
                else if(!captureSharedPowerLifecycle(stagePower)||!sleeppower::samePowerRevocation(power,stagePower)||
                        !current())out.reason="retired";
                else if(!bootModeStartupObservation().created||bootModeStartupIdentity().empty())out.reason="not-first-boot";
                else if(!ProcessIdToSessionId(GetCurrentProcessId(),&session)||!session)out.reason="no-session";
                else if(!out.launch.bind(session)||!current())out.reason="launch-retired";
                else if(!optedIn())out.reason="not-selected";
                else if(check(session,current,out)&&current()){
                    // Keep the task mutex free while a delayed login is due.
                    if(WaitForSingleObject(revoked->event(),900)==WAIT_TIMEOUT&&current())check(session,current,out);
                    else out.reason="retired";
                }
            } catch (...) {out.reason="unavailable";}
            hint->finish(out.accepted,out.accepted?ERROR_SUCCESS:ERROR_CANCELLED);
            appendNativeLifecycleLog("network-acceleration-cold",{{"reason",out.reason},{"field",out.field},
                {"attempted",out.attempted},{"schedulerAccepted",out.accepted},{"hr",out.hr},
                {"lastRunAgeSec",out.ageSeconds},{"delaySec",out.delaySeconds},
                {"slot",out.slot==0?"v15":out.slot==1?"legacy":"none"},
                {"phase",out.launch.record.steam?"same-bat-child":"pre-launch"},
                {"scope","direct-302-cold-not-route-proof"}});
        }))return;
    } catch (...) {}
    hint->finish(false,ERROR_CANCELLED);
}
} // namespace ymcc::networklogon::cold
