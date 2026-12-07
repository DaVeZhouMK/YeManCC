#pragma once
// Included after the update-page accelerator helpers. No timer/thread/polling is
// owned here: the root schedules the request after public Ready.
struct NetworkAccelerationWakeScope {
    std::uint64_t generation = 0, suspendSerial = 0, notificationSequence = 0;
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
static constexpr const wchar_t* kNetworkAccelerationTaskNames[] = {L"Steamcommunity302 V15", L"Steamcommunity_302"};
static constexpr wchar_t kNetworkAccelerationDir[] = L"C:\\SOFT\\steamcommunity";
static constexpr wchar_t kNetworkAccelerationServiceArgs[] = L"--start-service";
struct NetworkAccelerationTasks { unsigned present = 0, enabled = 0; };

static std::wstring networkAccelerationTaskText(BSTR text, bool unquote = false) {
    std::wstring value = text ? std::wstring(text, SysStringLen(text)) : L"";
    const auto first = value.find_first_not_of(L" \t\r\n");
    if (first == std::wstring::npos) return {};
    value = value.substr(first, value.find_last_not_of(L" \t\r\n") - first + 1);
    if (unquote && value.size() >= 2 && value.front() == L'"' && value.back() == L'"')
        value = value.substr(1, value.size() - 2);
    return value;
}

static HRESULT networkAccelerationTaskValidate(IRegisteredTask* task, unsigned slot, VARIANT_BOOL& enabled) {
        HRESULT hr = task->get_Enabled(&enabled);
        ComPtr<ITaskDefinition> definition; ComPtr<ITaskSettings> settings;
        TASK_INSTANCES_POLICY instances{};
        if (SUCCEEDED(hr)) hr = task->get_Definition(&definition);
        if (SUCCEEDED(hr)) hr = definition->get_Settings(&settings);
        if (SUCCEEDED(hr)) hr = settings->get_MultipleInstances(&instances);
        if (SUCCEEDED(hr) && instances != TASK_INSTANCES_IGNORE_NEW) hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        VARIANT_BOOL demand{};
        if (SUCCEEDED(hr)) hr = settings->get_AllowDemandStart(&demand);
        if (SUCCEEDED(hr) && demand == VARIANT_FALSE) hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        ComPtr<ITriggerCollection> triggers; LONG triggerCount = 0;
        if (SUCCEEDED(hr)) hr = definition->get_Triggers(&triggers);
        if (SUCCEEDED(hr)) hr = triggers->get_Count(&triggerCount);
        if (SUCCEEDED(hr) && triggerCount != 1) hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        if (SUCCEEDED(hr)) {
            ComPtr<ITrigger> trigger; TASK_TRIGGER_TYPE2 type{}; VARIANT_BOOL triggerEnabled{};
            hr = triggers->get_Item(1, &trigger);
            if (SUCCEEDED(hr)) hr = trigger->get_Type(&type);
            if (SUCCEEDED(hr)) hr = trigger->get_Enabled(&triggerEnabled);
            if (SUCCEEDED(hr) && (type != TASK_TRIGGER_LOGON || triggerEnabled == VARIANT_FALSE))
                hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        }
        ComPtr<IActionCollection> actions; ComPtr<IAction> action; ComPtr<IExecAction> exec;
        LONG count = 0;
        if (SUCCEEDED(hr)) hr = definition->get_Actions(&actions);
        if (SUCCEEDED(hr)) hr = actions->get_Count(&count);
        if (SUCCEEDED(hr) && count != 1) hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        if (SUCCEEDED(hr)) hr = actions->get_Item(1, &action);
        if (SUCCEEDED(hr)) hr = action.As(&exec);
        BSTR path = nullptr, arguments = nullptr, directory = nullptr;
        if (SUCCEEDED(hr)) hr = exec->get_Path(&path);
        if (SUCCEEDED(hr)) hr = exec->get_Arguments(&arguments);
        if (SUCCEEDED(hr)) hr = exec->get_WorkingDirectory(&directory);
        const auto image = networkAccelerationTaskText(path, true);
        const auto args = networkAccelerationTaskText(arguments);
        const auto cwd = networkAccelerationTaskText(directory);
        SysFreeString(path); SysFreeString(arguments); SysFreeString(directory);
        const auto expectedArgs = slot == 0 ? kNetworkAccelerationServiceArgs : L"";
        if (SUCCEEDED(hr) && (_wcsicmp(image.c_str(), g_updateAccelPath.c_str()) != 0 || args != expectedArgs ||
                _wcsicmp(cwd.c_str(), kNetworkAccelerationDir) != 0)) hr = HRESULT_FROM_WIN32(ERROR_INVALID_DATA);
        return hr;
}

static bool readNetworkAccelerationTasks(NetworkAccelerationTasks& facts) {
    facts = {};
    for (unsigned slot = 0; slot < std::size(kNetworkAccelerationTaskNames); ++slot) {
        bool exists = false;
        if (!oemVendorTaskAccess(kNetworkAccelerationTaskNames[slot], [&](IRegisteredTask* task) {
            VARIANT_BOOL enabled{};
            const auto hr = networkAccelerationTaskValidate(task, slot, enabled);
            if (FAILED(hr)) { SetLastError(static_cast<DWORD>(hr)); return false; }
            if (enabled != VARIANT_FALSE) facts.enabled |= 1u << slot;
            return true;
        }, exists)) return false;
        if (exists) facts.present |= 1u << slot;
    }
    return true;
}

static bool setNetworkAccelerationTaskEnabled(unsigned slot, bool enabled, bool expected,
    const PowerPolicyWriteScope& power) {
    if (!power.publicationCurrent()) { SetLastError(ERROR_CANCELLED); return false; }
    bool exists = false;
    const bool ok = oemVendorTaskAccess(kNetworkAccelerationTaskNames[slot], [&](IRegisteredTask* task) {
        VARIANT_BOOL live{};
        HRESULT hr = networkAccelerationTaskValidate(task, slot, live);
        if (SUCCEEDED(hr) && (live != VARIANT_FALSE) != expected) hr = HRESULT_FROM_WIN32(ERROR_RETRY);
        if (SUCCEEDED(hr) && !power.publicationCurrent()) hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        if (SUCCEEDED(hr)) hr = task->put_Enabled(enabled ? VARIANT_TRUE : VARIANT_FALSE);
        if (FAILED(hr)) SetLastError(static_cast<DWORD>(hr));
        return SUCCEEDED(hr);
    }, exists);
    if (ok && !exists) SetLastError(ERROR_FILE_NOT_FOUND);
    return ok && exists;
}

static std::mutex g_networkAccelerationTaskMutex;
static json networkAccelerationBootTask(const json& args) {
    if (!args.is_object() || (args.contains("enabled") && args.contains("restore")))
        return {{"ok", false}, {"win32Error", ERROR_INVALID_PARAMETER}};
    const bool mutating = args.contains("enabled") || args.contains("restore");
    const auto retired = [](bool changed) -> json {
        return {{"ok", false}, {"win32Error", ERROR_CANCELLED},
            {"reason", "network-acceleration-power-expired"}, {"rollbackOk", !changed}};
    };
    std::optional<PowerPolicyWriteScope> power;
    const auto revision = args.find("powerPublicationRevision");
    if (mutating) {
        if (!args.contains("powerScope") || revision == args.end() || !revision->is_number_unsigned()) return retired(false);
        try { power.emplace(args); }
        catch (const PowerWriteAdmissionRejected&) { return retired(false); }
    }
    const auto current = [&] {
        return !power || power->publicationCurrent();
    };
    std::lock_guard<std::mutex> lock(g_networkAccelerationTaskMutex);
    if (!current()) return retired(false);
    NetworkAccelerationTasks before;
    if (!readNetworkAccelerationTasks(before)) return {{"ok", false}, {"win32Error", GetLastError()}};
    const auto result = [&](unsigned enabled) -> json {
        return {{"ok", true}, {"present", before.present}, {"enabled", enabled}};
    };
    if (!mutating) return result(before.enabled);
    if (!current()) return retired(false);
    unsigned desired;
    if (args.contains("restore")) {
        if (!args["restore"].is_number_unsigned() || !args.contains("expectedEnabled") ||
            !args["expectedEnabled"].is_number_unsigned() || !args.contains("expectedPresent") ||
            !args["expectedPresent"].is_number_unsigned() ||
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
        for (unsigned slot = 0; slot < std::size(kNetworkAccelerationTaskNames); ++slot) {
            const unsigned bit = 1u << slot;
            const bool want = (desired & bit) != 0, had = (updated & bit) != 0;
            if (want == had || want != enable) continue;
            if (!setNetworkAccelerationTaskEnabled(slot, want, had, *power)) { error = GetLastError(); break; }
            updated ^= bit;
        }
        if (error) break;
    }
    NetworkAccelerationTasks after;
    if (!error) {
        if (!readNetworkAccelerationTasks(after)) error = GetLastError();
        else if (after.present != before.present || after.enabled != desired) error = ERROR_RETRY;
    }
    if (!current()) return retired(updated != before.enabled);
    if (!error) return result(desired);
    bool rollbackOk = true;
    const bool needsRollback = updated != before.enabled;
    for (bool enable : {false, true}) {
        for (unsigned slot = 0; slot < std::size(kNetworkAccelerationTaskNames); ++slot) {
            const unsigned bit = 1u << slot;
            const bool want = (before.enabled & bit) != 0, had = (updated & bit) != 0;
            if (want == had || want != enable) continue;
            if (!current()) return retired(true);
            if (setNetworkAccelerationTaskEnabled(slot, want, had, *power)) updated ^= bit;
            else rollbackOk = false;
        }
        if (!rollbackOk) break;
    }
    if (rollbackOk) {
        NetworkAccelerationTasks restored;
        rollbackOk = readNetworkAccelerationTasks(restored) && restored.present == before.present && restored.enabled == before.enabled;
    }
    if (!current()) return retired(needsRollback);
    return {{"ok", false}, {"win32Error", error}, {"rollbackOk", rollbackOk}};
}

static bool networkAccelerationWakeTaskEnabled(bool& enabled) {
    NetworkAccelerationTasks facts;
    const bool ok = readNetworkAccelerationTasks(facts);
    enabled = ok && facts.enabled != 0;
    return ok;
}
static bool networkAccelerationWakeSubmit(const ymcc::sleeppower::SharedPowerV1& power,
    const NetworkAccelerationWakeCancellation& cancellation, bool& powerDeferred, bool& runAttempted) {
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
    if (!readNetworkAccelerationTasks(facts)) return fail();
    if (!facts.enabled) { SetLastError(ERROR_CANCELLED); return fail(); }
    const unsigned slot = facts.enabled & 1u ? 0 : 1;
    bool exists = false;
    const bool ok = oemVendorTaskAccess(kNetworkAccelerationTaskNames[slot], [&](IRegisteredTask* task) {
        VARIANT_BOOL enabled{};
        HRESULT hr = networkAccelerationTaskValidate(task, slot, enabled);
        if (SUCCEEDED(hr) && enabled == VARIANT_FALSE) hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        VARIANT empty{}; VariantInit(&empty); ComPtr<IRunningTask> running;
        if (SUCCEEDED(hr) && !networkAccelerationWakeCurrent(power, cancellation)) {
            powerDeferred = true; // Run has not been called.
            hr = HRESULT_FROM_WIN32(ERROR_CANCELLED);
        }
        if (SUCCEEDED(hr)) {
            runAttempted = true;
            hr = task->Run(empty, &running); // IgnoreNew arbitrates a concurrent logon/start request.
            if (SUCCEEDED(hr)) ymcc::processInventory::invalidate();
        }
        if (FAILED(hr)) SetLastError(static_cast<DWORD>(hr));
        return SUCCEEDED(hr);
    }, exists);
    if (ok && exists) return true;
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
    if (!readNetworkAccelerationTasks(facts)) return false;
    std::error_code error;
    if (!fspath::is_regular_file(g_updateAccelPath, error) || error) return false;
    const auto args = facts.present & 1u ? kNetworkAccelerationServiceArgs : nullptr;
    if (!power.publicationCurrent()) return false;
    const HINSTANCE result = ymcc::processEfficiency::shellExecute(nullptr, L"open", g_updateAccelPath.c_str(), args, kNetworkAccelerationDir, SW_HIDE);
    const bool accepted = reinterpret_cast<intptr_t>(result) > 32;
    if (accepted) ymcc::processInventory::invalidate();
    return accepted;
}
static json dispatchNetworkAccelerationToggle(const json& request) {
    const auto retired = []() -> json {
        return {{"exists", false}, {"running", false}, {"known", false}, {"ok", false},
            {"reason", "network-acceleration-power-expired"}};
    };
    const auto revision = request.find("powerPublicationRevision");
    if (!request.contains("powerScope") || revision == request.end() || !revision->is_number_unsigned()) return retired();
    std::optional<PowerPolicyWriteScope> power;
    try { power.emplace(request); }
    catch (const PowerWriteAdmissionRejected&) { return retired(); }
    if (!power->publicationCurrent()) return retired();
    std::error_code error;
    const bool exists = fspath::is_regular_file(g_updateAccelPath, error);
    // UNKNOWN cannot authorize either launch or stop.
    const auto before = readUpdateAccelProcesses(0);
    const auto runningBefore = updateAccelRunningIn(before);
    if (!power->publicationCurrent()) return retired();
    bool ok = false;
    if (runningBefore.has_value() && !error) {
        if (*runningBefore) ok = stopUpdateAccel(before, *power);
        else if (exists) ok = startUpdateAccel(before, *power);
    }
    if (!power->publicationCurrent()) return retired();
    const auto running = ok ? readUpdateAccelRunning(0) : runningBefore;
    if (!power->publicationCurrent()) return retired();
    return {{"exists", exists && !error}, {"running", running.value_or(false)},
        {"known", running.has_value() && !error}, {"ok", ok}};
}
#else
static bool networkAccelerationWakeTaskEnabled(bool&);
static bool networkAccelerationWakeSubmit(const ymcc::sleeppower::SharedPowerV1&,
    const NetworkAccelerationWakeCancellation&, bool&, bool&);
#endif
static std::mutex g_networkAccelerationWakeMutex;
static NetworkAccelerationWakeScope g_networkAccelerationWakeChecked;
static json recheckNetworkAccelerationAfterWake(NetworkAccelerationWakeScope scope) {
    using namespace ymcc::sleeppower;
    std::lock_guard<std::mutex> lock(g_networkAccelerationWakeMutex);
    auto result = [&](bool ok, const char* reason, bool submitted = false, DWORD error = ERROR_SUCCESS) -> json {
        const json facts{{"generation", scope.generation}, {"suspendSerial", scope.suspendSerial},
            {"notificationSequence", scope.notificationSequence}, {"ok", ok}, {"reason", reason},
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
    // A newer receipt does not refund a launch decision already spent in this suspend cycle.
    if (g_networkAccelerationWakeChecked.sameCycle(power))
        return {{"generation", scope.generation}, {"suspendSerial", scope.suspendSerial}, {"ok", true},
            {"notificationSequence", scope.notificationSequence}, {"reason", "already-checked"}, {"submitted", false}};
    if (!powerAdmitted(power)) return result(false, statusBeforeLaunch(power));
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
    const auto cancellation = observeSharedPowerRevocation(power);
    if (!cancellation || !networkAccelerationWakeCurrent(power, cancellation)) return deferBeforeLaunch();
    bool enabled = false;
    const bool taskKnown = networkAccelerationWakeTaskEnabled(enabled);
    const DWORD taskError = taskKnown ? ERROR_SUCCESS : GetLastError();
    if (!networkAccelerationWakeCurrent(power, cancellation)) return deferBeforeLaunch();
    if (!taskKnown) return retryableBeforeLaunch("startup-state-unavailable", taskError);
    if (!enabled) return result(true, "startup-disabled");
    // One fresh receipt from the same owner as updateAccel.get/updateAccel.set.
    // UNKNOWN cannot authorize startup; IgnoreNew arbitrates concurrent task runs.
    const auto running = readUpdateAccelRunning(0);
    const DWORD processError = running.has_value() ? ERROR_SUCCESS : GetLastError();
    if (!networkAccelerationWakeCurrent(power, cancellation)) return deferBeforeLaunch();
    if (!running.has_value()) return retryableBeforeLaunch("process-state-unavailable", processError);
    if (*running) return result(true, "already-running");
    std::error_code error;
    const bool exists = fspath::is_regular_file(g_updateAccelPath, error);
    if (!networkAccelerationWakeCurrent(power, cancellation)) return deferBeforeLaunch();
    if (!exists || error) return result(false, "executable-unavailable", false, error ? static_cast<DWORD>(error.value()) : ERROR_FILE_NOT_FOUND);
    bool blockedBeforeRun = false, runAttempted = false;
    const bool accepted = networkAccelerationWakeSubmit(power, cancellation, blockedBeforeRun, runAttempted);
    if (!runAttempted && blockedBeforeRun) return deferBeforeLaunch();
    // An ambiguous or failed Run is terminal: the submission boundary was crossed.
    return result(accepted, accepted ? "launch-request-accepted" : "launch-request-failed", runAttempted, accepted ? ERROR_SUCCESS : GetLastError());
}

static json dispatchNetworkAccelerationWake(const json& args) {
    const auto metric = [&](const char* name) -> std::optional<std::uint64_t> {
        if (!args.is_object()) return std::nullopt;
        const auto it = args.find(name);
        if (it == args.end() || !it->is_number_integer()) return std::nullopt;
        const auto value = it->get<std::uint64_t>();
        if (value > 9007199254740991ULL) return std::nullopt;
        return value;
    };
    const auto generation = metric("generation");
    if (!generation || !*generation) return {{"ok", false}, {"reason", "invalid-generation"}};
    const auto serial = metric("suspendSerial");
    if (!serial) return {{"ok", false}, {"reason", "invalid-suspend-serial"}};
    const auto sequence = metric("notificationSequence");
    if (!sequence) return {{"ok", false}, {"reason", "invalid-notification-sequence"}};
    return recheckNetworkAccelerationAfterWake({*generation, *serial, *sequence});
}
