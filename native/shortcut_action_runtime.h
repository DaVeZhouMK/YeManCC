#pragma once
// Included beside nativeKeyboardShortcutDispatch, after original source/power helpers.
static void ipc_on(const std::string&, std::function<json(const json&)>);
static ymcc::ShortcutActionMailbox g_shortcutActionMailbox(
    std::string("shortcut-")+std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64()));
static int64_t nativeShortcutUnixMs() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}
static bool nativeShortcutUiDispatch(const NativeKeyboardShortcutRule& rule,uint64_t sourceEpoch,
    uint64_t wmiGeneration,uint64_t wmiSequence,bool keyboardWmiFallback,OemProducerTokens producerTokens) {
    const auto action=rule.uiAction;const auto params=rule.uiParams;
    auto power = g_gamepadSerialReady;
    if (power.generation ? !sharedPowerLifecycleCurrent(power) : !captureSharedPowerLifecycle(power)) return false;
    const auto actionRevision=GamepadSerialEvent::captureRevision();
    const auto revision=ymSettingsSection("input").value("revision",0ll);
    // Issue, claim and verification copy this guard. Once any copy observes
    // invalidation, the same request stays revoked; a new press owns new state.
    const auto revoked=std::make_shared<std::atomic<bool>>(false);
    const auto current=[power,revision,actionRevision,sourceEpoch,wmiGeneration,keyboardWmiFallback,producerTokens,revoked] {
        if(revoked->load(std::memory_order_acquire))return false;
        bool allowed=false;
        try { allowed=GamepadSerialEvent::currentRevision(actionRevision) && !g_exitRequested.load(std::memory_order_acquire) && !g_shortcutRecordingActive.load(std::memory_order_acquire) &&
            g_inputReady.load(std::memory_order_acquire) && sgVirtualWriterAllowedNow() &&
            ymSettingsSection("input").value("revision",0ll)==revision && oemProducerTokensCurrent(producerTokens) &&
            (sourceEpoch==kOemShortcutUnboundEpoch || sourceEpoch==g_oemShortcutEdgeEpoch.load(std::memory_order_acquire)) &&
            (!wmiGeneration || msiWmiGenerationCurrent(wmiGeneration)) && (!keyboardWmiFallback || !msiWmiShortcutAuthoritative()) &&
            !radialHasInputOwner() && ((producerTokens.requiredMask & ((1ull << 20) - 1)) == 0 ||
                (!g_inputReleaseRequired.load(std::memory_order_acquire) && !customSteamLibraryInputSuppressed())) &&
            sharedPowerLifecycleCurrent(power);
        } catch(...) {} // A failed current-source read cannot revive this request.
        if(!allowed)revoked->store(true,std::memory_order_release);
        return allowed&&!revoked->load(std::memory_order_acquire);
    };
    return nativeYmccShortcutSubmit([action,params,power,revision,actionRevision,current] {
        if(!current())return;
        const auto scope=json::array({power.generation,power.suspendSerial,power.observedNotificationSequence});
        const auto request=g_shortcutActionMailbox.issue(action,params,
            {power.generation,power.suspendSerial,power.observedNotificationSequence},static_cast<uint64_t>(revision),
            GetTickCount64(),nativeShortcutUnixMs(),current);
        if(request.empty()) {
            appendNativeLifecycleLog("shortcut-action-request",{{"actionId",action},{"status","not-issued"}});
            if(current())nativeShortcutFeedback(action,"failed","快捷动作","当前未能提交快捷动作。",json::object(),power.generation,actionRevision,&scope);
            return;
        }
        const bool posted=gamepadSerialTryPostEvent("input.shortcutAction",request,power.generation,actionRevision);
        appendNativeLifecycleLog("shortcut-action-request",{{"id",request["id"]},{"actionId",action},{"status",posted?"issued":"not-posted"}});
        if(!posted&&current())nativeShortcutFeedback(action,"failed","快捷动作","当前未能发送快捷动作。",json::object(),power.generation,actionRevision,&scope);
    },SerialJobKind::YmccOwn,sourceEpoch,wmiGeneration,wmiSequence,keyboardWmiFallback,producerTokens);
}
static json nativeShortcutTdpEvent(int delta,const ymcc::sleeppower::SharedPowerV1& power) {
    const auto powerCurrent=[power] { return ymcc::sleeppower::powerPublicationCurrent(&readSharedSystemPower,power); };
    if(!powerCurrent())return {{"delta",0}};
    const auto revision=ymSettingsSection("input").value("revision",0ll);
    const auto epoch=g_oemShortcutEdgeEpoch.load(std::memory_order_acquire);
    const auto actionRevision=GamepadSerialEvent::captureRevision();
    const auto current=[powerCurrent,revision,epoch,actionRevision] {return GamepadSerialEvent::currentRevision(actionRevision) && g_inputReady.load(std::memory_order_acquire) &&
        sgVirtualWriterAllowedNow() && !g_exitRequested.load(std::memory_order_acquire) && !g_shortcutRecordingActive.load(std::memory_order_acquire) &&
        g_oemShortcutEdgeEpoch.load(std::memory_order_acquire)==epoch && ymSettingsSection("input").value("revision",0ll)==revision &&
        powerCurrent();};
    json event={{"delta",delta}};
    if(!powerCurrent())return {{"delta",0}};
    const auto ticket=g_shortcutActionMailbox.issueResultTicket("power.tdpAdjust",
        {power.generation,power.suspendSerial,power.observedNotificationSequence},static_cast<uint64_t>(revision),
        GetTickCount64(),nativeShortcutUnixMs(),current,power.publicationRevision);
    if(!ticket.empty()) {
        event["feedbackId"]=ticket["id"];
        event["powerScope"]=ticket["powerScope"];
        event["powerPublicationRevision"]=power.publicationRevision;
    }
    else event["delta"]=0; // bounded admission: never enqueue an untracked duplicate burst
    return event;
}
static std::function<void()> nativeShortcutTdpJob(int delta, const ymcc::sleeppower::SharedPowerV1* samplePower) {
    auto power = g_gamepadSerialReady;
    if (power.generation
        ? !ymcc::sleeppower::powerPublicationCurrent(&readSharedSystemPower, power)
        : !captureSharedPowerLifecycle(power)) return {};
    if (samplePower && !ymcc::sleeppower::samePowerRevocation(*samplePower, power)) return {};
    return [delta,power] {
        if(!g_inputReady.load(std::memory_order_acquire))return;
        const auto event=nativeShortcutTdpEvent(delta,power);
        if(event.contains("feedbackId"))gamepadSerialPostEvent("gamepad.tdp-delta",event);
    };
}
static void nativeShortcutActionRegisterIpc() {
    ipc_on("input.shortcutAction.claim",[](const json& args)->json {
        if(!args.is_object()||!args.contains("id")||!args["id"].is_string()||args["id"].get_ref<const std::string&>().size()>128)return {{"ok",false}};
        const auto request=g_shortcutActionMailbox.claim(args["id"].get<std::string>(),GetTickCount64());
        return {{"ok",!request.empty()}};
    });
    ipc_on("input.shortcutAction.complete",[](const json& args)->json {
        if(!args.is_object()||!args.contains("id")||!args["id"].is_string()||!args.contains("outcome"))return {{"ok",false}};
        const auto feedback=g_shortcutActionMailbox.complete(args["id"].get<std::string>(),args["outcome"],GetTickCount64(),nativeShortcutUnixMs());
        if(feedback.empty())return {{"ok",false}};
        appendNativeLifecycleLog("shortcut-action-result",feedback);
        const bool silent=args["outcome"].is_object() && args["outcome"].value("silent",false);
        if (!silent && feedback["actionId"] == "power.tdpAdjust" && feedback["state"] == "applied") {
            const auto direction = args["outcome"].find("sliderDirection");
            ymcc::sleeppower::SharedPowerV1 power;
            if (direction != args["outcome"].end() && (*direction == 1 || *direction == -1) &&
                captureSharedPowerLifecycle(power) &&
                ymcc::shortcutActionDeliveryCurrent("input.shortcutFeedback", feedback, &readSharedSystemPower))
                keyFeedbackRequest(*direction == 1 ? L"SliderUp" : L"SliderDown", power);
        }
        if(!silent)ipc_emit("input.shortcutFeedback",feedback);
        return {{"ok",true}};
    });
}
