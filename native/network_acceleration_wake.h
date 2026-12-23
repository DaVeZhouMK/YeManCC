#pragma once
#include <functional>
// Included after the update-page accelerator helpers. No timer/thread/polling is
// owned here: the root schedules the request after public Ready.
struct NetworkAccelerationWakeScope {
    std::uint64_t generation = 0, suspendSerial = 0, notificationSequence = 0, publicationRevision = 0;
    bool sameCycle(const ymcc::sleeppower::SharedPowerV1& power) const noexcept {
        return generation == power.generation && suspendSerial == power.suspendSerial;
    }
};
using NetworkAccelerationWakeCancellation = ymcc::sleeppower::RevocationMirrors::Registration;
static bool networkAccelerationWakeCurrent(const ymcc::sleeppower::SharedPowerV1& power,
    const NetworkAccelerationWakeCancellation& cancellation) noexcept {
    return sharedPowerLifecycleCurrent(power) && !cancellation.cancelled();
}
#ifndef YMCC_NETWORK_ACCEL_WAKE_FIXTURE
#include "network_acceleration_task_scheduler.h"
struct NetworkAccelerationTasks {
    unsigned present = 0, enabled = 0, coordinated = 0;
    bool sameDefinitions(const NetworkAccelerationTasks& other) const noexcept {
        return present == other.present && coordinated == other.coordinated;
    }
};

static HRESULT networkAccelerationTaskValidate(IRegisteredTask* task, unsigned slot, VARIANT_BOOL& enabled,
    ymcc::networklogon::Action& kind) {
    HRESULT hr = task->get_Enabled(&enabled);
    ComPtr<ITaskDefinition> definition;
    if (SUCCEEDED(hr)) hr = task->get_Definition(&definition);
    if (FAILED(hr) || !definition) return FAILED(hr) ? hr : E_UNEXPECTED;
    if (enabled != VARIANT_FALSE && enabled != VARIANT_TRUE) return HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
    hr=ymcc::networklogon::classify(*definition.Get(),slot,kind);
    if(SUCCEEDED(hr)&&kind==ymcc::networklogon::Action::Coordinated)
        hr=ymcc::networklogon::pairadapter::taskSecurityCurrent(*task,false);
    return hr;
}

// The existing pure startup read already has validated task handles. Capture
// scheduler history there, not on wake, login admission, mutation or rollback.
// Last result may belong to a previous logon; it is never a readiness signal.
struct NetworkAccelerationBootHistory {
    struct Sample {
        TASK_STATE state{};
        DATE last{};
        LONG result{};
        HRESULT stateHr=E_PENDING, lastHr=E_PENDING, resultHr=E_PENDING;
        void read(IRegisteredTask& task) noexcept {
            stateHr=task.get_State(&state);
            lastHr=task.get_LastRunTime(&last);
            resultHr=task.get_LastTaskResult(&result);
        }
        json describe() const {
            json value;
            if(stateHr==S_OK)value["state"]=static_cast<int>(state);
            else value["stateHr"]=stateHr;
            SYSTEMTIME time{};
            if(lastHr==S_OK && last>0 && VariantTimeToSystemTime(last,&time)){
                char text[40]{};
                snprintf(text,sizeof(text),"%04u-%02u-%02uT%02u:%02u:%02u",time.wYear,time.wMonth,time.wDay,
                    time.wHour,time.wMinute,time.wSecond);
                value["lastRunLocal"]=text;
            }else value["lastRunHr"]=lastHr;
            if(resultHr==S_OK)value["lastResult"]=result;
            else value["lastResultHr"]=resultHr;
            return value;
        }
    };
    std::array<Sample,2> samples{};
    void report(const NetworkAccelerationTasks& facts, bool ok, DWORD error) const noexcept {
        try {
            json log={{"scope","first-task-read-not-execution"},{"ok",ok}};
            if(!ok)log["win32Error"]=error;
            else for(unsigned slot=0;slot<samples.size();++slot){
                const unsigned bit=1u<<slot;
                auto& row=log[slot==0?"v15":"legacy"];
                row["definition"]=!(facts.present&bit)?"absent":(facts.coordinated&bit)?"worker":"direct-cli";
                row["enabled"]=(facts.enabled&bit)!=0;
                if(facts.enabled&bit)row["scheduler"]=samples[slot].describe();
            }
            appendNativeLifecycleLog("network-acceleration-boot",log);
        } catch(...) {} // Diagnostics cannot veto or authorize a task.
    }
};

static bool readNetworkAccelerationTasks(NetworkAccelerationTasks& facts, const std::function<bool()>& current = {},
    NetworkAccelerationBootHistory* history = nullptr) {
    facts = {};
    const auto allowed=[&] {
        if(!current||current())return true;
        SetLastError(ERROR_CANCELLED);
        return false;
    };
    for (unsigned slot = 0; slot < ymcc::networklogon::slots.size(); ++slot) {
        if(!allowed())return false;
        bool exists = false;
        if (!oemVendorTaskAccess(ymcc::networklogon::slots[slot].name, [&](IRegisteredTask* task) {
            if(!allowed())return false;
            VARIANT_BOOL enabled{};
            ymcc::networklogon::Action kind{};
            const auto hr = networkAccelerationTaskValidate(task, slot, enabled, kind);
            if (!allowed()) return false;
            if (FAILED(hr)) { SetLastError(static_cast<DWORD>(hr)); return false; }
            if (enabled != VARIANT_FALSE) {
                facts.enabled |= 1u << slot;
                if(history && slot<history->samples.size())history->samples[slot].read(*task);
            }
            if (kind == ymcc::networklogon::Action::Coordinated) facts.coordinated |= 1u << slot;
            return true;
        }, exists)) return false;
        if (!allowed()) return false;
        if (exists) facts.present |= 1u << slot;
    }
    return true;
}

static bool setNetworkAccelerationTaskEnabled(unsigned slot, bool enabled, bool expected, bool expectedCoordinated,
    const PowerPolicyWriteScope& power) {
    if (!power.publicationCurrent()) { SetLastError(ERROR_CANCELLED); return false; }
    bool exists = false;
    const bool ok = oemVendorTaskAccess(ymcc::networklogon::slots[slot].name, [&](IRegisteredTask* task) {
        VARIANT_BOOL live{};
        ymcc::networklogon::Action kind{};
        HRESULT hr = networkAccelerationTaskValidate(task, slot, live, kind);
        if (SUCCEEDED(hr) && ((live != VARIANT_FALSE) != expected ||
            (kind == ymcc::networklogon::Action::Coordinated) != expectedCoordinated)) hr = HRESULT_FROM_WIN32(ERROR_RETRY);
        if (SUCCEEDED(hr) && !power.publicationCurrent()) hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        if (SUCCEEDED(hr)) hr = task->put_Enabled(enabled ? VARIANT_TRUE : VARIANT_FALSE);
        if (FAILED(hr)) SetLastError(static_cast<DWORD>(hr));
        return SUCCEEDED(hr);
    }, exists);
    if (ok && !exists) SetLastError(ERROR_FILE_NOT_FOUND);
    return ok && exists;
}

static std::mutex g_networkAccelerationTaskMutex;

static ymcc::networklogon::PairMigration networkAccelerationMaintainPair(unsigned slot,bool rollback,
    const ymcc::sleeppower::SharedPowerV1& power,const ymcc::sleeppower::RevocationMirrors::Registration& registration) {
    using namespace ymcc::networklogon;
    const NetworkPairPermit permit(&readSharedSystemPower,power,registration,[]() noexcept {
        return !g_exitRequested.load(std::memory_order_acquire)&&!g_poolCancel.load(std::memory_order_acquire);
    });
    if(!permit.current())return PairMigration::Retired;
    DWORD session=0;
    const HANDLE process=GetCurrentProcess();
    if(!ProcessIdToSessionId(GetCurrentProcessId(),&session)||!elevatedInteractiveBroker(process,session))
        return PairMigration::Unavailable;
    // Rollback remains available even if the coordinated worker is no longer installed.
    MemoryHandle worker(rollback?nullptr:pinProtected(workerImage,false));
    if(!rollback&&!worker.value)return PairMigration::Unavailable;
    const HRESULT initialized=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if(FAILED(initialized)&&initialized!=RPC_E_CHANGED_MODE)return PairMigration::Unavailable;
    struct Apartment {bool owned;~Apartment(){if(owned)CoUninitialize();}} apartment{SUCCEEDED(initialized)};
    ComPtr<ITaskService> service;
    VARIANT empty{};
    if(!permit.current())return PairMigration::Retired;
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       FAILED(service->Connect(empty,empty,empty,empty)))return PairMigration::Unavailable;
    PWSTR data=nullptr;
    if(FAILED(SHGetKnownFolderPath(FOLDERID_ProgramData,0,nullptr,&data))||!data)return PairMigration::Unavailable;
    struct KnownPath {PWSTR value;~KnownPath(){CoTaskMemFree(value);}} known{data};
    const auto state=std::filesystem::path(known.value)/L"YeManCC-Maintenance";
    if(!state.is_absolute()||!ymcc::updateconfig::ordinaryParents(state)||
       !ymcc::updaterecovery::secureDirectory(state.wstring(),false))return PairMigration::Unavailable;
    const auto backup=state/L"network-acceleration-backups-v1";
    if(!permit.current())return PairMigration::Retired;
    if(!ymcc::updaterecovery::secureDirectory(backup.wstring(),!rollback))
        return rollback?PairMigration::InvalidBackup:PairMigration::BackupFailed;
    return rollback?rollbackNetworkPairAt(*service.Get(),slot,permit,backup,g_networkAccelerationTaskMutex):
        migrateNetworkPairAt(*service.Get(),slot,permit,backup,g_networkAccelerationTaskMutex);
}
static json networkAccelerationBootRetired(bool changed) {
    return {{"ok", false}, {"win32Error", ERROR_CANCELLED},
        {"reason", "network-acceleration-power-expired"}, {"rollbackOk", !changed}};
}

static json networkAccelerationBootTask(const json& args,const PowerPolicyWriteScope& power) {
    const bool mutating = args.contains("enabled") || args.contains("restore");
    const auto retired = networkAccelerationBootRetired;
    const auto current = [&]() noexcept {return !g_exitRequested.load(std::memory_order_acquire)&&power.publicationCurrent();};
    if (!current()) return retired(false);
    std::unique_lock<std::mutex> lock(g_networkAccelerationTaskMutex);
    if (!current()) return retired(false);
    static bool observed=false, reportedError=false; // guarded by the task mutex
    NetworkAccelerationBootHistory history;
    const bool observe=!mutating && !observed;
    NetworkAccelerationTasks before;
    if (!readNetworkAccelerationTasks(before,current,observe?&history:nullptr)) {
        const auto error=GetLastError();
        if(observe && !reportedError && current()){
            reportedError=true;
            lock.unlock();
            history.report(before,false,error);
        }
        return current()?json{{"ok", false}, {"win32Error", error}}:retired(false);
    }
    if(observe && current()){
        observed=true;
        lock.unlock();
        history.report(before,true,ERROR_SUCCESS);
    }
    const auto result = [&](unsigned enabled) -> json {
        return {{"ok", true}, {"present", before.present}, {"enabled", enabled}, {"coordinated", before.coordinated}};
    };
    if (!current()) return retired(false);
    if (!mutating) return result(before.enabled);
    unsigned desired;
    if (args.contains("restore")) {
        if (!args["restore"].is_number_unsigned() || !args.contains("expectedEnabled") ||
            !args["expectedEnabled"].is_number_unsigned() || !args.contains("expectedPresent") ||
            !args["expectedPresent"].is_number_unsigned() || !args.contains("expectedCoordinated") ||
            !args["expectedCoordinated"].is_number_unsigned() || args["expectedCoordinated"] != before.coordinated ||
            args["expectedEnabled"] != before.enabled || args["expectedPresent"] != before.present ||
            args["restore"].get<unsigned long long>() > 3)
            return {{"ok", false}, {"win32Error", ERROR_RETRY}};
        desired = args["restore"].get<unsigned>();
        if (desired & ~before.present) return {{"ok", false}, {"win32Error", ERROR_FILE_NOT_FOUND}};
    } else {
        if (!args["enabled"].is_boolean()) return {{"ok", false}, {"win32Error", ERROR_INVALID_PARAMETER}};
        desired = args["enabled"].get<bool>() ? (before.present & 1u ? 1u : before.present & 2u) : 0u;
    }
    if (desired == before.enabled) return result(desired);
    unsigned updated = before.enabled;
    DWORD error = ERROR_SUCCESS;
    // Disable the other task before enabling the chosen owner. Never stop a running session.
    for (bool enable : {false, true}) {
        for (unsigned slot = 0; slot < ymcc::networklogon::slots.size(); ++slot) {
            const unsigned bit = 1u << slot;
            const bool want = (desired & bit) != 0, had = (updated & bit) != 0;
            if (want == had || want != enable) continue;
            if (!current()) return retired(updated != before.enabled);
            if (!setNetworkAccelerationTaskEnabled(slot, want, had, (before.coordinated & bit) != 0, power)) { error = GetLastError(); break; }
            updated ^= bit;
        }
        if (error) break;
    }
    NetworkAccelerationTasks after;
    if (!error) {
        if (!readNetworkAccelerationTasks(after,current)) error = GetLastError();
        else if (!after.sameDefinitions(before) || after.enabled != desired) error = ERROR_RETRY;
    }
    if (!current()) return retired(updated != before.enabled);
    if (!error) return result(desired);
    bool rollbackOk = true;
    const bool needsRollback = updated != before.enabled;
    for (bool enable : {false, true}) {
        for (unsigned slot = 0; slot < ymcc::networklogon::slots.size(); ++slot) {
            const unsigned bit = 1u << slot;
            const bool want = (before.enabled & bit) != 0, had = (updated & bit) != 0;
            if (want == had || want != enable) continue;
            if (!current()) return retired(true);
            if (setNetworkAccelerationTaskEnabled(slot, want, had, (before.coordinated & bit) != 0, power)) updated ^= bit;
            else rollbackOk = false;
        }
        if (!rollbackOk) break;
    }
    if (rollbackOk) {
        NetworkAccelerationTasks restored;
        rollbackOk = readNetworkAccelerationTasks(restored,current) && restored.sameDefinitions(before) && restored.enabled == before.enabled;
    }
    if (!current()) return retired(needsRollback);
    return {{"ok", false}, {"win32Error", error}, {"rollbackOk", rollbackOk}};
}

static IpcFn bindNetworkAccelerationBootTask(const json& args) {
    const auto invalid=[](const json&)->json{return {{"ok",false},{"win32Error",ERROR_INVALID_PARAMETER}};};
    const auto retired=[](const json&){return networkAccelerationBootRetired(false);};
    if(!args.is_object()||(args.contains("enabled")&&args.contains("restore")))return invalid;
    const auto revision=args.find("powerPublicationRevision");
    if(!args.contains("powerScope")||revision==args.end()||!revision->is_number_unsigned())return retired;
    if(!args.contains("enabled")&&!args.contains("restore")&&args.size()!=2)return invalid;
    try {
        const PowerPolicyWriteScope power(args);
        return [power](const json& work){return networkAccelerationBootTask(work,power);};
    } catch(const std::runtime_error&) {return retired;}
}

static bool networkAccelerationWakeTaskEnabled(bool& enabled,const std::function<bool()>& current) {
    NetworkAccelerationTasks facts;
    const bool ok = readNetworkAccelerationTasks(facts,current);
    enabled = ok && facts.enabled != 0;
    return ok;
}
static HRESULT networkAccelerationDemandTaskValidate(IRegisteredTask& task,unsigned slot) {
    VARIANT_BOOL enabled{};
    ComPtr<ITaskDefinition> definition;
    HRESULT hr=task.get_Enabled(&enabled);
    if(SUCCEEDED(hr))hr=task.get_Definition(&definition);
    if(SUCCEEDED(hr)&&(enabled!=VARIANT_TRUE||!definition||!ymcc::networklogon::ownedDemandDefinition(*definition.Get(),slot)))
        hr=HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
    if(SUCCEEDED(hr))hr=ymcc::networklogon::pairadapter::taskSecurityCurrent(task,true);
    return hr;
}
// Caller holds the task-definition mutex. Only the exact, triggerless
// companion consumes a key; the original login task is never Run here.
static bool networkAccelerationWakeRunCoordinated(unsigned slot, const ymcc::sleeppower::SharedPowerV1& power,
    const NetworkAccelerationWakeCancellation& cancellation, bool& powerDeferred, bool& runAttempted,
    const std::function<bool()>* originCurrent, ULONGLONG originDeadline) {
    using namespace ymcc::networklogon;
    bool exists = false;
    const bool ok = oemVendorTaskAccess(slots[slot].demandName, [&](IRegisteredTask* task) {
        HRESULT hr = networkAccelerationDemandTaskValidate(*task,slot);
        DWORD session=0;
        if (SUCCEEDED(hr) && (!ProcessIdToSessionId(GetCurrentProcessId(),&session) || !session || session>MAXLONG))
            hr = HRESULT_FROM_WIN32(ERROR_NO_SUCH_LOGON_SESSION);
        const auto originalCurrent = [&] {
            return networkAccelerationWakeCurrent(power,cancellation) &&
                ymcc::sleeppower::powerPublicationCurrent(&readSharedSystemPower,power);
        };
        if (SUCCEEDED(hr) && !originalCurrent()) { powerDeferred = true; hr = HRESULT_FROM_WIN32(ERROR_CANCELLED); }
        if (SUCCEEDED(hr)) {
            const auto started = ymcc::rtsslogon::sample();
            const auto key = g_networkWakeHandoffs.issue(slot,&readSharedSystemPower,g_sharedPowerRevocations,power,cancellation,started,originDeadline);
            if (!keyed(key)) { powerDeferred = !originalCurrent(); hr = HRESULT_FROM_WIN32(ERROR_CANCELLED); }
            else {
                struct Pending { unsigned slot; DemandKey key; bool retained=false;
                    ~Pending(){ if(!retained)g_networkWakeHandoffs.discard(slot,key); } } pending{slot,key};
                try {
                    const auto encoded = encodeDemandKey(key);
                    Text argument{SysAllocStringLen(encoded.data(),static_cast<UINT>(encoded.size()))};
                    if (!argument.value) hr = E_OUTOFMEMORY;
                    else if ((originCurrent&&!(*originCurrent)())||!originalCurrent()) {
                        powerDeferred = true; hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
                    }
                    else {
                        VARIANT params{}; params.vt = VT_BSTR; params.bstrVal = argument.value;
                        ComPtr<IRunningTask> running;
                        const auto now = ymcc::rtsslogon::sample();
                        // Without a new published boundary, a broken clock span is terminal
                        // for this wake intent, not a request to re-arm it on Ready.
                        if (!ymcc::rtsslogon::continuous(started,now)) hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
                        else if (now.tickMs-started.tickMs>=DemandHandoffs::lifetimeMs||
                            (originDeadline&&now.tickMs>=originDeadline)) hr = HRESULT_FROM_WIN32(ERROR_TIMEOUT);
                        else if ((originCurrent && !(*originCurrent)()) || !originalCurrent()) {
                            powerDeferred = true;
                            hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
                        }
                        else {
                            runAttempted = true;
                            hr = task->RunEx(params,TASK_RUN_USE_SESSION_ID,static_cast<LONG>(session),nullptr,&running);
                            if (SUCCEEDED(hr)) {
                                pending.retained = true; // No retry; a late worker can only claim during the original window.
                                ymcc::processInventory::invalidate();
                                if (!running) hr = HRESULT_FROM_WIN32(ERROR_IO_PENDING); // A successful HRESULT alone is not a launch receipt.
                            }
                        }
                    }
                } catch (...) { hr = E_FAIL; }
            }
        }
        if (FAILED(hr)) SetLastError(static_cast<DWORD>(hr));
        return SUCCEEDED(hr);
    }, exists);
    if (ok && exists) return true;
    if (ok) SetLastError(ERROR_FILE_NOT_FOUND);
    return false;
}
static bool networkAccelerationWakeSubmit(const ymcc::sleeppower::SharedPowerV1& power,
    const NetworkAccelerationWakeCancellation& cancellation, bool& powerDeferred, bool& runAttempted,
    const std::function<bool()>* originCurrent=nullptr, ULONGLONG originDeadline=0,
    bool* migrationRequired=nullptr) {
    if (migrationRequired) *migrationRequired = false;
    std::lock_guard<std::mutex> lock(g_networkAccelerationTaskMutex);
    if (!networkAccelerationWakeCurrent(power, cancellation)) { powerDeferred = true; return false; }
    const auto fail = [&] {
        // A task query may fail before the final power check is reached.
        if (!runAttempted && !powerDeferred) {
            const DWORD error = GetLastError();
            powerDeferred = !networkAccelerationWakeCurrent(power, cancellation);
            SetLastError(error);
        }
        return false;
    };
    NetworkAccelerationTasks facts;
    if (!readNetworkAccelerationTasks(facts,[&]{return networkAccelerationWakeCurrent(power,cancellation);})) return fail();
    if (!facts.enabled) { SetLastError(ERROR_CANCELLED); return fail(); }
    const auto slot = ymcc::networklogon::preferredEnabledSlot(facts.enabled);
    using ymcc::networklogon::Action;
    // An old CLI task can still run after Scheduler accepts a request and
    // after Native revokes power. Without the keyed companion there is no
    // final Worker admission; do not switch to a lower-priority slot either.
    if (slot >= ymcc::networklogon::slots.size()) { SetLastError(ERROR_INVALID_DATA); return fail(); }
    if (!(facts.coordinated & (1u << slot))) {
        if (migrationRequired) *migrationRequired = true;
        SetLastError(ERROR_NOT_SUPPORTED);
        return fail();
    }
    bool exists = false;
    const bool ok = oemVendorTaskAccess(ymcc::networklogon::slots[slot].name, [&](IRegisteredTask* task) {
        VARIANT_BOOL enabled{};
        ymcc::networklogon::Action kind{};
        HRESULT hr = networkAccelerationTaskValidate(task, slot, enabled, kind);
        if (SUCCEEDED(hr) && kind != Action::Coordinated) hr = HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
        if (SUCCEEDED(hr) && enabled == VARIANT_FALSE) hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        if (SUCCEEDED(hr) && !networkAccelerationWakeCurrent(power, cancellation)) {
            powerDeferred = true; // No keyed RunEx has been called.
            hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        }
        if (FAILED(hr)) SetLastError(static_cast<DWORD>(hr));
        return SUCCEEDED(hr);
    }, exists);
    if (ok && exists) return networkAccelerationWakeRunCoordinated(slot,power,cancellation,powerDeferred,runAttempted,
        originCurrent,originDeadline) || fail();
    if (ok) SetLastError(ERROR_FILE_NOT_FOUND);
    return fail();
}
static bool startUpdateAccel(const UpdateAccelProcessSnapshot& before, const PowerPolicyWriteScope& power) {
    const auto running = updateAccelRunningIn(before);
    if (!running.has_value()) return false;
    if (*running) return true;
    std::lock_guard<std::mutex> lock(g_networkAccelerationTaskMutex);
    if (!power.publicationCurrent()) return false;
    NetworkAccelerationTasks facts;
    if (!readNetworkAccelerationTasks(facts,[&]{return power.publicationCurrent();})) return false;
    std::error_code error;
    if (!fspath::is_regular_file(g_updateAccelPath, error) || error) return false;
    const auto args = facts.present & 1u ? ymcc::networklogon::slots[0].cliArguments : nullptr;
    if (!power.publicationCurrent()) return false;
    const HINSTANCE result = ymcc::processEfficiency::shellExecute(nullptr, L"open", g_updateAccelPath.c_str(), args, ymcc::networklogon::cliDirectory, SW_HIDE);
    const bool accepted = reinterpret_cast<intptr_t>(result) > 32;
    if (accepted) ymcc::processInventory::invalidate();
    return accepted;
}
static json networkAccelerationToggleRetired() {
    return {{"exists", false}, {"running", false}, {"known", false}, {"ok", false},
        {"reason", "network-acceleration-power-expired"}};
}

static json dispatchNetworkAccelerationToggle(const PowerPolicyWriteScope& power) {
    const auto retired=networkAccelerationToggleRetired;
    const auto current=[&]{return !g_exitRequested.load(std::memory_order_acquire)&&power.publicationCurrent();};
    if (!current()) return retired();
    std::error_code error;
    const bool exists = fspath::is_regular_file(g_updateAccelPath, error);
    if (!current()) return retired();
    // UNKNOWN cannot authorize either launch or stop.
    const auto before = readUpdateAccelProcesses(0);
    const auto runningBefore = updateAccelRunningIn(before);
    if (!current()) return retired();
    bool ok = false;
    if (runningBefore.has_value() && !error) {
        if (*runningBefore) ok = stopUpdateAccel(before, power);
        else if (exists) ok = startUpdateAccel(before, power);
    }
    if (!current()) return retired();
    const auto running = ok ? readUpdateAccelRunning(0) : runningBefore;
    if (!current()) return retired();
    return {{"exists", exists && !error}, {"running", running.value_or(false)},
        {"known", running.has_value() && !error}, {"ok", ok}};
}
static IpcFn bindNetworkAccelerationToggle(const json& request) {
    const auto retired=[](const json&){return networkAccelerationToggleRetired();};
    const auto revision=request.find("powerPublicationRevision");
    if(!request.contains("powerScope")||revision==request.end()||!revision->is_number_unsigned())return retired;
    try {
        const PowerPolicyWriteScope power(request);
        return [power](const json&){return dispatchNetworkAccelerationToggle(power);};
    } catch(const PowerWriteAdmissionRejected&) {return retired;}
}
#else
static bool networkAccelerationWakeTaskEnabled(bool&,const std::function<bool()>&);
static bool networkAccelerationWakeSubmit(const ymcc::sleeppower::SharedPowerV1&,
    const NetworkAccelerationWakeCancellation&, bool&, bool&, const std::function<bool()>*, ULONGLONG, bool*);
#endif
static std::mutex g_networkAccelerationWakeMutex;
static NetworkAccelerationWakeScope g_networkAccelerationWakeChecked;
static json recheckNetworkAccelerationAfterWake(NetworkAccelerationWakeScope scope,const NetworkAccelerationWakeCancellation* cancellation) {
    using namespace ymcc::sleeppower;
    std::lock_guard<std::mutex> lock(g_networkAccelerationWakeMutex);
    auto result = [&](bool ok, const char* reason, bool submitted = false, DWORD error = ERROR_SUCCESS) -> json {
        const json facts{{"generation", scope.generation}, {"suspendSerial", scope.suspendSerial},
            {"notificationSequence", scope.notificationSequence}, {"publicationRevision", scope.publicationRevision}, {"ok", ok}, {"reason", reason},
            {"submitted", submitted}, {"runningConfirmed", std::string(reason) == "already-running"}, {"win32Error", error}};
        appendNativeLifecycleLog("network-acceleration-wake", facts);
        return facts;
    };
    const auto statusBeforeLaunch = [&](const SharedPowerV1& current) {
        if (g_exitRequested.load(std::memory_order_acquire) || (current.generation && !scope.sameCycle(current)))
            return "stale-or-suspended";
        return current.observedNotificationSequence > scope.notificationSequence
            ? "notification-advanced-before-launch" : "power-deferred-before-launch";
    };
    SharedPowerV1 power;
    const bool observed = readSharedSystemPower(&power, sizeof(power)) == 1;
    if (!observed || !scope.sameCycle(power) || power.observedNotificationSequence != scope.notificationSequence ||
        g_exitRequested.load(std::memory_order_acquire))
        return result(false, statusBeforeLaunch(power));
    if (power.publicationRevision != scope.publicationRevision)
        return result(false, power.publicationRevision > scope.publicationRevision
            ? "publication-advanced-before-launch" : "stale-power-publication");
    // A newer receipt does not refund a launch decision already spent in this suspend cycle.
    if (g_networkAccelerationWakeChecked.sameCycle(power))
        return {{"generation", scope.generation}, {"suspendSerial", scope.suspendSerial}, {"ok", true},
            {"notificationSequence", scope.notificationSequence}, {"reason", "already-checked"}, {"submitted", false}};
    if (!powerAdmitted(power) || !cancellation || !*cancellation)
        return result(false, statusBeforeLaunch(power));
    if (!networkAccelerationWakeCurrent(power,*cancellation)) {
        SharedPowerV1 current;
        readSharedSystemPower(&current, sizeof(current));
        return result(false, statusBeforeLaunch(current));
    }
    const auto previouslyChecked = g_networkAccelerationWakeChecked;
    g_networkAccelerationWakeChecked = scope;
    const auto retryableBeforeLaunch = [&](const char* reason, DWORD error) {
        g_networkAccelerationWakeChecked = previouslyChecked;
        return result(false, reason, false, error);
    };
    const auto deferBeforeLaunch = [&] {
        SharedPowerV1 current;
        readSharedSystemPower(&current, sizeof(current));
        return retryableBeforeLaunch(statusBeforeLaunch(current), ERROR_SUCCESS);
    };
    const auto current=[&]{return !g_exitRequested.load(std::memory_order_acquire)&&networkAccelerationWakeCurrent(power,*cancellation);};
    bool enabled = false;
    const bool taskKnown = networkAccelerationWakeTaskEnabled(enabled,current);
    const DWORD taskError = taskKnown ? ERROR_SUCCESS : GetLastError();
    if (!current()) return deferBeforeLaunch();
    if (!taskKnown) return retryableBeforeLaunch("startup-state-unavailable", taskError);
    if (!enabled) return result(true, "startup-disabled");
    // One fresh receipt from the same owner as updateAccel.get/updateAccel.set.
    // UNKNOWN cannot authorize startup; IgnoreNew arbitrates concurrent task runs.
    const auto running = readUpdateAccelRunning(0);
    const DWORD processError = running.has_value() ? ERROR_SUCCESS : GetLastError();
    if (!current()) return deferBeforeLaunch();
    if (!running.has_value()) return retryableBeforeLaunch("process-state-unavailable", processError);
    if (*running) return result(true, "already-running");
    std::error_code error;
    const bool exists = fspath::is_regular_file(g_updateAccelPath, error);
    if (!current()) return deferBeforeLaunch();
    if (!exists || error) return result(false, "executable-unavailable", false, error ? static_cast<DWORD>(error.value()) : ERROR_FILE_NOT_FOUND);
    bool blockedBeforeRun = false, runAttempted = false, migrationRequired = false;
    const bool accepted = networkAccelerationWakeSubmit(power, *cancellation, blockedBeforeRun, runAttempted,
        nullptr, 0, &migrationRequired);
    if (!runAttempted && blockedBeforeRun) return deferBeforeLaunch();
    if (migrationRequired) return result(false, "startup-migration-required", false, ERROR_NOT_SUPPORTED);
    if (accepted && runAttempted && !current())
        return result(false, "power-changed-after-launch", true, ERROR_CANCELLED);
    // An ambiguous or failed RunEx is terminal: the submission boundary was crossed.
    return result(accepted, accepted ? "launch-request-accepted" : "launch-request-failed", runAttempted, accepted ? ERROR_SUCCESS : GetLastError());
}

static IpcFn bindNetworkAccelerationWake(const json& args) {
    const auto reject=[](const char* reason)->IpcFn {
        return [reason](const json&)->json{return {{"ok",false},{"reason",reason}};};
    };
    const auto metric = [&](const char* name) -> std::optional<std::uint64_t> {
        if (!args.is_object()) return std::nullopt;
        const auto it = args.find(name);
        if (it == args.end() || !it->is_number_integer()) return std::nullopt;
        const auto value = it->get<std::uint64_t>();
        if (value > 9007199254740991ULL) return std::nullopt;
        return value;
    };
    const auto generation = metric("generation");
    if (!generation || !*generation) return reject("invalid-generation");
    const auto serial = metric("suspendSerial");
    if (!serial) return reject("invalid-suspend-serial");
    const auto sequence = metric("notificationSequence");
    if (!sequence) return reject("invalid-notification-sequence");
    const auto revision = metric("publicationRevision");
    if (!revision) return reject("invalid-publication-revision");
    const NetworkAccelerationWakeScope scope{*generation,*serial,*sequence,*revision};
    // A matching snapshot at execution cannot replace a grant revoked while queued.
    ymcc::sleeppower::SharedPowerV1 power;
    std::shared_ptr<const NetworkAccelerationWakeCancellation> cancellation;
    if(!g_exitRequested.load(std::memory_order_acquire)&&readSharedSystemPower(&power,sizeof(power))==1&&
       ymcc::sleeppower::powerAdmitted(power)&&scope.sameCycle(power)&&
       power.observedNotificationSequence==scope.notificationSequence&&power.publicationRevision==scope.publicationRevision)
        cancellation=std::make_shared<const NetworkAccelerationWakeCancellation>(observeSharedPowerRevocation(power));
    return [scope,cancellation](const json&){return recheckNetworkAccelerationAfterWake(scope,cancellation.get());};
}
