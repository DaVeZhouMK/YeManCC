#pragma once
// Steam shortcuts use the same native menu transport as the touch buttons.
// PS/Xbox still use their original virtual Guide pulse in the caller.
static bool nativeSteamShortcutEmit(ymcc::FrontendButton button,uint64_t sourceEpoch,uint64_t wmiGeneration,
    uint64_t wmiSequence,bool keyboardWmiFallback,OemProducerTokens producerTokens,bool (*routeCurrent)()=nullptr,
    NativeSteamQamOrigin (*physicalOrigin)()=nullptr) {
    auto power=g_gamepadSerialReady;
    const bool captured=power.generation?sharedPowerLifecycleCurrent(power):captureSharedPowerLifecycle(power);
    const auto revision=GamepadSerialEvent::captureRevision();
    if(!captured||!GamepadSerialEvent::currentRevision(revision)||
        !g_inputReady.load(std::memory_order_acquire)||!sgVirtualWriterAllowedNow()) {
        nativeFrontendButtonReceipt(button,false,"input-power-gate",json(),captured?&power:nullptr,revision);return false;
    }
    const auto generation=power.generation;
    const auto actionEpoch=sourceEpoch==kOemShortcutUnboundEpoch?g_oemShortcutEdgeEpoch.load(std::memory_order_acquire):sourceEpoch;
    const auto coldDeadline=nativeSteamMenuColdDeadline(GetTickCount64());
    const bool quick=button==ymcc::FrontendButton::SteamQuickAccess;
    const auto origin=quick?(physicalOrigin?physicalOrigin():nativeSteamQamOrigin()):NativeSteamQamOrigin{};
    const auto qamTicket=ymcc::qamfollowup::snapshot();
    const auto statusDemand=g_gamepadStatusOverlay.accessoryDemand();
    const auto allowed=[power,generation,actionEpoch,revision,wmiGeneration,keyboardWmiFallback,producerTokens,routeCurrent] {
        return (!routeCurrent || routeCurrent()) && sharedPowerLifecycleCurrent(power) && currentPowerGeneration()==generation && GamepadSerialEvent::currentRevision(revision) &&
            actionEpoch==g_oemShortcutEdgeEpoch.load(std::memory_order_acquire) && oemProducerTokensCurrent(producerTokens) &&
            (!wmiGeneration || msiWmiGenerationCurrent(wmiGeneration)) &&
            (!keyboardWmiFallback || !msiWmiShortcutAuthoritative()) &&
            !g_exitRequested.load() && !g_shortcutRecordingActive.load() && !radialHasInputOwner() &&
            g_inputReady.load(std::memory_order_acquire) && sgVirtualWriterAllowedNow();
    };
    const bool queued=nativeYmccShortcutSubmit([button,power,allowed,qamTicket,coldDeadline,actionEpoch,generation,revision,quick,origin,statusDemand] {
        if(!allowed()) {
            nativeFrontendButtonReceipt(button,false,"input-power-gate",json(),&power,revision);return;
        }
        // A new menu key supersedes an older touch recovery. Abandon only the
        // captured ticket; a later touch must keep its own recovery window.
        ymcc::qamfollowup::abandon(qamTicket);
        auto result=nativeSteamMenuButton(quick,allowed,json(),coldDeadline,actionEpoch,quick?&origin:nullptr);
        try {result["menuActionOrigin"]={{"schema",1},{"channel","shortcut"},
            {"generation",std::to_string(actionEpoch)},{"inputRevision",std::to_string(revision)},
            {"powerGeneration",std::to_string(generation)},{"powerSource","native-before-action-queue"}};
        }catch(...){} // Diagnostics must not change the original receipt or key.
        // ok is transport acceptance. Do not announce a menu change for
        // a returned key suppressed by Steam, and never reissue the toggle.
        const bool ok=result.value("ok",false)&&result.value("keyDelivered",json{})==true;
        if(ok&&(statusDemand&3u)==1&&allowed())gamepadStatusSteamShortcut(quick,power,statusDemand);
        nativeFrontendButtonReceipt(button,ok,ok?(result.value("runtimeAccepted",json{})!=true?
            (quick?"steam-qam-delivered-unconfirmed":"steam-main-delivered-unconfirmed"):"steam-native-button-sent"):
            result.value("mutated",false)?"steam-menu-result-uncertain":"steam-menu-unavailable",result,&power,revision);
    },SerialJobKind::ExternalInjection,sourceEpoch,wmiGeneration,wmiSequence,keyboardWmiFallback,producerTokens);
    if(!queued)nativeFrontendButtonReceipt(button,false,"action-queue-unavailable",json(),&power,revision);
    return queued;
}
