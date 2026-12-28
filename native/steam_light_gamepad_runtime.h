#pragma once

struct SteamLightGamepadLeaseState {
    std::shared_ptr<const FocusLightIsolationTicket> proof;
    unsigned long long session = 0;
    ULONGLONG initialDeadline = 0;
    bool nativeOnly = false;
    std::atomic<ULONGLONG> acknowledgedDeadline{0}, hostBusyUntil{0};
    std::atomic<unsigned> hostBusyWindows{0};
    std::atomic<bool> fallback{false};
    std::atomic<bool> missingSession{false};
    ULONGLONG nextSessionCheck = 0; // UI owner only
    bool sessionRetry = false;
};
static std::atomic<std::shared_ptr<SteamLightGamepadLeaseState>> g_steamLightGamepadLeaseState;

struct SteamLightGamepadIntent {
    unsigned long long serial = 0;
    unsigned long long session = 0;
    ULONGLONG deadline = 0;
    long long expiresAt = 0;
    bool enabled = false;
    const char* releaseCause = "none"; // UI decision, not evidence of remote consumption
    unsigned busyWindowsAtRelease = 0;
    mutable std::atomic<ULONGLONG> renewAfter{0};
    mutable std::atomic<bool> remoteReleaseConfirmed{false};
    std::shared_ptr<const FocusLightIsolationTicket> proof;
    std::shared_ptr<SteamLightGamepadLeaseState> lease;
};
static std::atomic<std::shared_ptr<const SteamLightGamepadIntent>> g_steamLightGamepadIntent;
static std::atomic<bool> g_steamLightGamepadQueued{false};
static std::atomic<unsigned long long> g_steamLightGamepadSettledSerial{0};
static std::atomic<ULONGLONG> g_steamLightGamepadReleaseUntil{0};
static unsigned long long g_steamLightGamepadSerial = 0;
static ULONGLONG g_steamLightGamepadNextRenewal = 0;
static constexpr ULONGLONG kSteamLightGamepadLeaseMs = 3000;
// Native wall time and Steam Date.now() can straddle a clock tick. Leave
// room on the wire rather than relaxing the receiver's hard 3 s limit.
static constexpr ULONGLONG kSteamLightGamepadWireMs = kSteamLightGamepadLeaseMs - 16;
static constexpr ULONGLONG kSteamLightGamepadRenewalMs = 750;
static constexpr ULONGLONG kSteamLightGamepadRenewalReserveMs = 2 * kSteamLightGamepadRenewalMs;

static void steamLightGamepadRequireFallback(const std::shared_ptr<SteamLightGamepadLeaseState>& lease, const char* reason) {
    if (!lease || g_steamLightGamepadLeaseState.load(std::memory_order_acquire) != lease) return;
    const auto acknowledged = lease->acknowledgedDeadline.load(std::memory_order_acquire);
    if (inputHostConfiguredPersona() == "disabled" &&
        GetTickCount64() < (std::max)(acknowledged, lease->initialDeadline)) return;
    if (lease->fallback.exchange(true, std::memory_order_acq_rel)) return;
    appendNativeLifecycleLog("summon-light-fallback", {{"session", lease->session}, {"reason", reason},
        {"mode", "original-gamepad"}, {"virtualPriorityPreserved", true}, {"attemptLimitMs", kSteamLightGamepadLeaseMs},
        {"gameOpen", g_focusIsolationGameOpen.load(std::memory_order_acquire)}, {"gameInputSuppressionProven", false}});
    if (g_hwnd) PostMessageW(g_hwnd, WM_LIGHT_ISOLATION_RECHECK, 0, 0);
}

static bool steamLightGamepadFallbackRequired() {
    const auto lease = g_steamLightGamepadLeaseState.load(std::memory_order_acquire);
    if (!lease) return false;
    if (lease->fallback.load(std::memory_order_acquire)) return true;
    if (lease->proof->power != currentPowerGeneration()) return false;
    const auto acknowledged = lease->acknowledgedDeadline.load(std::memory_order_acquire);
    const auto deadline = inputHostConfiguredPersona() == "disabled" ? (std::max)(acknowledged, lease->initialDeadline) : acknowledged ? acknowledged : lease->initialDeadline;
    if (GetTickCount64() >= deadline)
        steamLightGamepadRequireFallback(lease, acknowledged ? "steam-lease-expired" : "steam-lease-unconfirmed");
    return lease->fallback.load(std::memory_order_acquire);
}

static bool steamLightGamepadAttemptActive() {
    const auto lease = g_steamLightGamepadLeaseState.load(std::memory_order_acquire);
    return lease && lease->proof->power == currentPowerGeneration() &&
        InputHostVirtualIntentMutation::lightRevision.load(std::memory_order_acquire) == lease->proof->intent &&
        !g_focusIsolationGameOpen.load(std::memory_order_acquire) && inputHostConfiguredPersona() == "disabled" &&
        g_powerLifecycle.load(std::memory_order_acquire) == PowerLifecycle::Ready &&
        !g_exitRequested.load(std::memory_order_acquire) && gamepadUiOutputIsolationEligible() &&
        focusLightNoGameQualified(GetTickCount64(), &lease->proof->sharedPower) &&
        lease->proof->intent == InputHostVirtualIntentMutation::lightRevision.load(std::memory_order_acquire) &&
        g_steamLightGamepadLeaseState.load(std::memory_order_acquire) == lease;
}

static void steamLightGamepadEndIsolation() {
    g_steamLightGamepadLeaseState.store({}, std::memory_order_release);
}

static void steamLightGamepadRetireInactiveLease() {
    const auto lease = g_steamLightGamepadLeaseState.load(std::memory_order_acquire);
    if (lease && lease->nativeOnly &&
        g_focusIsolationPrepared.load(std::memory_order_acquire) &&
        g_controllerFrontendIsolationEnabled.load(std::memory_order_acquire) &&
        !g_exitRequested.load(std::memory_order_acquire) &&
        g_powerLifecycle.load(std::memory_order_acquire) == PowerLifecycle::Ready &&
        inputHostConfiguredPersona() == "disabled" && lease->proof->power == currentPowerGeneration() &&
        lease->proof->intent == InputHostVirtualIntentMutation::lightRevision.load(std::memory_order_acquire)) {
        if (lease->fallback.load(std::memory_order_acquire)) return;
        if (!g_focusIsolationGameOpen.load(std::memory_order_acquire) &&
            !lease->acknowledgedDeadline.load(std::memory_order_acquire)) {
            const auto intent = g_steamLightGamepadIntent.load(std::memory_order_acquire);
            if (intent && intent->enabled && intent->lease == lease) {
                auto parked = std::make_shared<SteamLightGamepadLeaseState>();
                parked->proof = lease->proof;
                parked->session = lease->session;
                parked->initialDeadline = lease->initialDeadline;
                parked->nativeOnly = true;
                // A focus bounce keeps the same attempt. Preserve both the
                // missing-session evidence and the one-retry limit, never an ACK.
                parked->missingSession.store(lease->missingSession.load(std::memory_order_acquire),
                    std::memory_order_relaxed);
                parked->sessionRetry = lease->sessionRetry;
                g_steamLightGamepadLeaseState.store(std::move(parked), std::memory_order_release);
            }
            return;
        }
    }
    steamLightGamepadEndIsolation();
}

static bool steamLightGamepadIntentCurrent(const std::shared_ptr<const SteamLightGamepadIntent>& intent) {
    if (!intent || g_steamLightGamepadIntent.load(std::memory_order_acquire) != intent) return false;
    if (!intent->enabled) return true;
    return !g_exitRequested.load(std::memory_order_acquire) &&
        g_controllerFrontendIsolationEnabled.load(std::memory_order_acquire) && GetTickCount64() < intent->deadline &&
        g_focusLightIsolationTicket.load(std::memory_order_acquire) == intent->proof &&
        intent->lease && intent->lease->nativeOnly == (inputHostConfiguredPersona() == "disabled") &&
        focusLightIsolationCurrent() && gamepadUiOutputIsolationEligible() &&
        !radialHasInputOwner() && !customSteamLibraryInputSuppressed() &&
        g_focusLightIsolationTicket.load(std::memory_order_acquire) == intent->proof &&
        g_steamLightGamepadIntent.load(std::memory_order_acquire) == intent;
}

static void steamLightGamepadQueue() {
    if (g_steamLightGamepadQueued.exchange(true, std::memory_order_acq_rel)) return;
    struct QueueResponsibility {
        std::atomic<bool> pending{true};
        void retire() noexcept {
            if (pending.exchange(false, std::memory_order_acq_rel))
                g_steamLightGamepadQueued.store(false, std::memory_order_release);
        }
        ~QueueResponsibility() { retire(); }
    };
    std::shared_ptr<QueueResponsibility> responsibility;
    bool submitted = false;
    try {
        responsibility = std::make_shared<QueueResponsibility>();
        submitted = poolSubmit([responsibility] {
        const auto intent = g_steamLightGamepadIntent.load(std::memory_order_acquire);
        static std::string owner;
        static json binding;
        static DWORD boundAccount = 0;
        static bool lastEnabled = false;
        static bool lastReleasing = false;
        static int lastPendingRelease = 0;
        static std::string lastReason;
        try {
            if (owner.empty()) owner = ymcc::deckymirror::randomHex(16);
            if (intent && steamLightGamepadIntentCurrent(intent)) {
                json result = {{"ok", true}, {"enabled", false}, {"reason", "no-steam-lease"}};
                bool steamRequestReturned = false;
                const auto session = g_steamSettingsObserver.sessionSnapshot();
                if (intent->enabled) {
                    const json candidate = {{"pid", session.pid}, {"created", std::to_string(session.created)}, {"root", W2U(session.root)}};
                    if (session.pid && session.account && session.created &&
                        sleepSteamLiveProcessMatches(candidate, session.root)) {
                        binding = candidate;
                        boundAccount = session.account;
                    } else {
                        // A visible Steam window can precede the observer's
                        // identity. One coalesced hint per missing-session
                        // attempt; never mint an ACK or refill its deadline.
                        if ((!session.pid || !session.created || !session.account || session.root.empty()) &&
                            !intent->lease->missingSession.exchange(true, std::memory_order_acq_rel) &&
                            steamLightGamepadIntentCurrent(intent))
                            (void)g_steamSettingsObserver.requestIdentityRefresh();
                        result = {{"ok", false}, {"enabled", false}, {"reason", "steam-instance-unavailable"}};
                    }
                }
                if (!binding.is_null() && (!intent->enabled || result.value("ok", false))) {
                    result = steamLiveRequest(boundAccount, {
                        {"operation", "input.gamepadLease"}, {"owner", owner}, {"serial", intent->serial},
                        {"enabled", intent->enabled}, {"expiresAt", intent->expiresAt}, {"lightSessionProcess", binding}
                    }, [intent, session] { return steamLightGamepadIntentCurrent(intent) &&
                        (!intent->enabled || g_steamSettingsObserver.sessionSnapshot() == session); });
                    steamRequestReturned = true;
                    // A local no-binding release needs no remote receipt. A remote
                    // OFF must attest the current serial and a consistent release tail.
                    if (!intent->enabled && result.value("ok", false)) {
                        const auto serial = result.find("serial"), count = result.find("pendingReleaseCount");
                        const bool valid = serial != result.end() && serial->is_number_integer() &&
                            *serial == intent->serial && result.value("scope", std::string()) == "steam-gamepad-navigation" &&
                            !result.value("enabled", true) && result.contains("releasing") &&
                            count != result.end() && count->is_number_integer() &&
                            (result.at("releasing").get<bool>() ? *count > 0 : *count == 0);
                        if (!valid) result = {{"ok",false},{"reason","steam-release-unconfirmed"}};
                    }
                }
                const bool releasing = result.value("ok", false) && result.value("releasing", false);
                if (!intent->enabled && result.value("ok", false) && !result.value("enabled", true) && !releasing &&
                    steamLightGamepadIntentCurrent(intent)) {
                    binding = nullptr; boundAccount = 0;
                    intent->remoteReleaseConfirmed.store(steamRequestReturned, std::memory_order_release);
                    g_steamLightGamepadSettledSerial.store(intent->serial, std::memory_order_release);
                }
                const bool current = steamLightGamepadIntentCurrent(intent) &&
                    (!intent->enabled || g_steamSettingsObserver.sessionSnapshot() == session);
                // Steam reports min(wall time, performance.now() budget), so
                // legitimate receipts can contain fractional milliseconds.
                // Check the original value BEFORE rounding down; never grant
                // a whole millisecond for a sub-ms, oversized or invalid ACK.
                const auto remaining = result.find("remainingMs");
                const double reportedMs = remaining != result.end() && remaining->is_number()
                    ? remaining->get<double>() : -1.0;
                const auto acceptedMs = reportedMs >= 1.0 && reportedMs <= kSteamLightGamepadLeaseMs
                    ? static_cast<ULONGLONG>(reportedMs) : 0ULL;
                bool enabled = false;
                if (intent->enabled && current) {
                    const auto serial = result.find("serial");
                    if (result.value("ok", false) && result.value("enabled", false) && !releasing &&
                        serial != result.end() && serial->is_number_integer() && *serial == intent->serial &&
                        acceptedMs != 0 &&
                        result.value("scope", std::string()) == "steam-gamepad-navigation" &&
                        !steamLightGamepadFallbackRequired() && steamLightGamepadIntentCurrent(intent) &&
                        g_steamSettingsObserver.sessionSnapshot() == session) {
                        const auto acknowledgedDeadline = (std::min)(intent->deadline,
                            GetTickCount64() + acceptedMs);
                        intent->lease->hostBusyUntil.store(0, std::memory_order_release);
                        intent->lease->acknowledgedDeadline.store(acknowledgedDeadline, std::memory_order_release);
                        enabled = !intent->lease->fallback.load(std::memory_order_acquire);
                        // Preserve time for a renewal and retry inside the original lease.
                        // An unconfirmed intent continues to use the existing retry cadence.
                        if (acknowledgedDeadline > kSteamLightGamepadRenewalReserveMs)
                            intent->renewAfter.store(acknowledgedDeadline - kSteamLightGamepadRenewalReserveMs,
                                std::memory_order_release);
                    } else steamLightGamepadRequireFallback(intent->lease, "steam-lease-not-established");
                }
                const bool acknowledged = result.value("ok", false) && current && (!intent->enabled || enabled);
                const auto reason = result.value("reason", std::string(!current ? "steam-lease-superseded" :
                    enabled ? "navigation-suppressed" : intent->enabled ? "steam-lease-unconfirmed" :
                    releasing ? "navigation-releasing" : acknowledged ? "navigation-released" : "steam-release-unconfirmed"));
                int pendingRelease = 0;
                if (!intent->enabled && releasing && current && !result.value("enabled", true)) {
                    const auto count = result.find("pendingReleaseCount"), serial = result.find("serial"), scope = result.find("scope");
                    if (count != result.end() && count->is_number_integer() &&
                        serial != result.end() && serial->is_number_integer() && *serial == intent->serial &&
                        scope != result.end() && scope->is_string() && *scope == "steam-gamepad-navigation") {
                        const auto reported = count->get<long long>();
                        if (reported > 0 && reported <= (std::numeric_limits<int>::max)())
                            pendingRelease = static_cast<int>(reported);
                    }
                }
                // The release tail can only drain blocked keys. Retry serials and
                // clocks can still advance without providing any new evidence.
                const bool releaseProgress = pendingRelease > 0 &&
                    (lastPendingRelease == 0 || pendingRelease < lastPendingRelease);
                if (enabled != lastEnabled || releasing != lastReleasing || reason != lastReason || releaseProgress) {
                    appendNativeLifecycleLog("summon-light-gamepad", {
                        {"session", intent->session}, {"serial", intent->serial}, {"requested", intent->enabled},
                        {"intentLightTicketSerial", intent->proof ? intent->proof->logSerial : 0},
                        {"releaseCause", intent->releaseCause},
                        {"hostBusyWindows", intent->enabled && intent->lease ?
                            intent->lease->hostBusyWindows.load(std::memory_order_relaxed) : intent->busyWindowsAtRelease},
                        {"enabled", enabled}, {"reason", reason}, {"scope", "steam-gamepad-navigation"},
                        {"steamRequestReturned", steamRequestReturned},
                        {"acknowledged", acknowledged}, {"current", current},
                        {"releasing", releasing}, {"pendingReleaseCount", result.value("pendingReleaseCount", 0)},
                        {"result", acknowledged ? "acknowledged" : "unconfirmed"},
                        {"remainingMs", static_cast<int>(acceptedMs)}, {"deviceVisibilityChanged", false},
                        {"replyFractionalMs", acceptedMs != 0 && reportedMs != static_cast<double>(acceptedMs)},
                        {"requestWindowMs", intent->enabled ? kSteamLightGamepadWireMs : 0ULL},
                        {"leaseMs", kSteamLightGamepadLeaseMs}, {"renewalMs", kSteamLightGamepadRenewalMs}
                    });
                    lastEnabled = enabled; lastReleasing = releasing; lastReason = reason;
                    lastPendingRelease = pendingRelease;
                }
            }
        } catch (...) {
            if (intent && intent->enabled && steamLightGamepadIntentCurrent(intent))
                steamLightGamepadRequireFallback(intent->lease, "steam-lease-worker-failed");
            appendNativeLifecycleLog("summon-light-gamepad", {{"enabled", false}, {"reason", "lease-worker-failed"},
                {"intentLightTicketSerial", intent && intent->proof ? intent->proof->logSerial : 0},
                {"scope", "steam-gamepad-navigation"}, {"deviceVisibilityChanged", false}});
        }
        responsibility->retire();
        if (g_steamLightGamepadIntent.load(std::memory_order_acquire) != intent) steamLightGamepadQueue();
        });
    } catch (...) {}
    if (!submitted) {
        if (responsibility) responsibility->retire();
        else g_steamLightGamepadQueued.store(false, std::memory_order_release);
        const auto intent = g_steamLightGamepadIntent.load(std::memory_order_acquire);
        if (intent && intent->enabled && steamLightGamepadIntentCurrent(intent))
            steamLightGamepadRequireFallback(intent->lease, "steam-lease-queue-unavailable");
    }
}

static void steamLightGamepadUiChanged() {
    const auto checkedProof = g_focusLightIsolationTicket.load(std::memory_order_acquire);
    if (!checkedProof) {
        const auto previous = g_steamLightGamepadIntent.load(std::memory_order_acquire);
        const bool settled = previous && !previous->enabled && !previous->proof &&
            previous->session == g_focusSessionSequence &&
            previous->serial == g_steamLightGamepadSettledSerial.load(std::memory_order_acquire);
        // A fresh proof is required to acquire. Only skip the UI probe when
        // there is no lease state to maintain and no release left to settle.
        if ((!previous || settled) && !g_steamLightGamepadLeaseState.load(std::memory_order_acquire) &&
            steamLightGamepadUiProbeCanIdle()) return;
    }
    const auto now = GetTickCount64();
    bool deferRelease = false;
    const bool proofQualified = checkedProof && focusLightIsolationCurrent(&deferRelease);
    const bool demand = !g_exitRequested.load(std::memory_order_acquire) &&
        g_powerLifecycle.load(std::memory_order_acquire) == PowerLifecycle::Ready &&
        gamepadUiOutputIsolationEligible() && !radialHasInputOwner() && !customSteamLibraryInputSuppressed();
    if (!demand) steamLightGamepadRetireInactiveLease();
    const auto previous = g_steamLightGamepadIntent.load(std::memory_order_acquire);
    const auto proof = g_focusLightIsolationTicket.load(std::memory_order_acquire);
    bool enabled = demand && proofQualified && proof == checkedProof;
    auto lease = g_steamLightGamepadLeaseState.load(std::memory_order_acquire);
    if (deferRelease && demand && checkedProof == proof && previous && previous->enabled &&
        previous->session == g_focusSessionSequence && previous->proof == proof && previous->lease == lease &&
        lease && lease->nativeOnly && !lease->fallback.load(std::memory_order_acquire) &&
        GetTickCount64() < lease->acknowledgedDeadline.load(std::memory_order_acquire)) return;
    if (enabled) {
        const bool nativeOnly = inputHostConfiguredPersona() == "disabled";
        if (!lease || lease->nativeOnly != nativeOnly || (lease->proof != checkedProof &&
            (!lease->fallback.load(std::memory_order_acquire) || lease->proof->power != checkedProof->power))) {
            const bool sameAttempt = lease && nativeOnly && lease->nativeOnly &&
                lease->session == g_focusSessionSequence && lease->proof->power == checkedProof->power &&
                lease->proof->intent == checkedProof->intent;
            // A confirmed ON followed by a settled OFF closes the old attempt.
            // A proof refresh alone, a cancelled OFF or a failed ON must never
            // replenish the fallback budget. The new lease still needs its own ACK.
            const auto acknowledged = lease ? lease->acknowledgedDeadline.load(std::memory_order_acquire) : 0;
            const bool released = sameAttempt && acknowledged > now && previous && !previous->enabled &&
                previous->session == g_focusSessionSequence && previous->lease == lease &&
                previous->serial == g_steamLightGamepadSettledSerial.load(std::memory_order_acquire) &&
                previous->remoteReleaseConfirmed.load(std::memory_order_acquire);
            const auto deadline = !released && lease && lease->nativeOnly == nativeOnly && lease->proof->power == checkedProof->power ?
                (std::max)(lease->initialDeadline, acknowledged) : now + kSteamLightGamepadLeaseMs;
            const bool retried = sameAttempt && lease->sessionRetry;
            const bool missing = sameAttempt && lease->missingSession.load(std::memory_order_acquire) &&
                !lease->acknowledgedDeadline.load(std::memory_order_acquire);
            lease = std::make_shared<SteamLightGamepadLeaseState>();
            lease->sessionRetry = retried;
            lease->missingSession.store(missing, std::memory_order_relaxed);
            lease->proof = checkedProof;
            lease->session = g_focusSessionSequence;
            lease->initialDeadline = deadline;
            lease->nativeOnly = nativeOnly;
            g_steamLightGamepadLeaseState.store(lease, std::memory_order_release);
        }
        // Deck has no native XInput borrower. Only a newly available cached Steam
        // session can reopen a failed first acquisition, after OFF has settled.
        if (nativeOnly && lease->fallback.load(std::memory_order_acquire) &&
            !lease->sessionRetry && lease->missingSession.load(std::memory_order_acquire) &&
            !lease->acknowledgedDeadline.load(std::memory_order_acquire) &&
            previous && !previous->enabled && previous->lease == lease &&
            previous->serial == g_steamLightGamepadSettledSerial.load(std::memory_order_acquire) &&
            lease->session == g_focusSessionSequence && lease->proof->power == checkedProof->power &&
            lease->proof->intent == checkedProof->intent &&
            now >= lease->nextSessionCheck) {
            lease->nextSessionCheck = now + kSteamLightGamepadRenewalMs;
            if (deckLightSteamSessionReady()) {
                lease = std::make_shared<SteamLightGamepadLeaseState>();
                lease->proof = checkedProof;
                lease->session = g_focusSessionSequence;
                lease->initialDeadline = now + kSteamLightGamepadLeaseMs;
                lease->nativeOnly = true;
                lease->sessionRetry = true;
                g_steamLightGamepadLeaseState.store(lease, std::memory_order_release);
            }
        }
        enabled = !steamLightGamepadFallbackRequired();
    }
    if (!previous && !enabled) return;
    const bool releasePending = previous && !previous->enabled && now < g_steamLightGamepadReleaseUntil.load(std::memory_order_acquire) &&
        previous->serial != g_steamLightGamepadSettledSerial.load(std::memory_order_acquire);
    if (previous && previous->session == g_focusSessionSequence && previous->enabled == enabled && previous->proof == proof &&
        ((!enabled && !releasePending) || now < g_steamLightGamepadNextRenewal ||
         (enabled && previous->lease == lease && now < previous->deadline &&
          (now < previous->renewAfter.load(std::memory_order_acquire) ||
           g_steamLightGamepadQueued.load(std::memory_order_acquire))))) return;
    auto intent = std::make_shared<SteamLightGamepadIntent>();
    intent->serial = ++g_steamLightGamepadSerial;
    intent->session = g_focusSessionSequence;
    intent->enabled = enabled;
    if (!enabled && previous) {
        // Demand loss may have retired the lease already. Snapshot the original
        // transition for the existing low-rate receipt, not every UI evaluation.
        intent->busyWindowsAtRelease = previous->enabled && previous->lease ?
            previous->lease->hostBusyWindows.load(std::memory_order_relaxed) : previous->busyWindowsAtRelease;
        intent->releaseCause = !previous->enabled ? previous->releaseCause :
            !demand ? "ui-demand-ended" : previous->session != intent->session ? "session-changed" :
            !checkedProof ? "ticket-absent" : !proofQualified ? "ticket-revoked" :
            checkedProof != proof ? "ticket-replaced" : "lease-fallback";
    }
    intent->proof = enabled ? checkedProof : proof;
    intent->lease = lease;
    intent->deadline = enabled ? now + kSteamLightGamepadWireMs : g_steamLightGamepadReleaseUntil.load(std::memory_order_acquire);
    if (enabled) g_steamLightGamepadReleaseUntil.store(intent->deadline, std::memory_order_release);
    intent->expiresAt = static_cast<long long>(sgNowEpoch() * 1000.0) +
        static_cast<long long>(intent->deadline > now ? intent->deadline - now : 0);
    g_steamLightGamepadNextRenewal = now + kSteamLightGamepadRenewalMs;
    g_steamLightGamepadIntent.store(intent, std::memory_order_release);
    steamLightGamepadQueue();
}
