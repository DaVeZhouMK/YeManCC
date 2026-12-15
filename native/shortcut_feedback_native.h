#pragma once
// Completion/result notifications only. No monitor preference, output or input mutation.
static void nativeShortcutFeedback(const std::string& action,const char* state,const char* title,
    const std::string& message,const json& value=json::object(),
    unsigned long long power=0,unsigned long long revision=0,const json* powerScope=nullptr,
    const json* powerPublicationRevision=nullptr,unsigned long long nativeDocument=0) noexcept {
    if(action=="window.summon"||action=="window.hideToTray")return;
    try {
    if(!power)power=g_gamepadSerialActionPower?g_gamepadSerialActionPower:currentPowerGeneration();
    if(!revision)revision=GamepadSerialEvent::captureRevision();
    if(power!=currentPowerGeneration()||!GamepadSerialEvent::currentRevision(revision))return;
    static std::atomic<unsigned long long> sequence{0};
    const auto now=std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    json result={{"schemaVersion",1},{"id",std::string("shortcut-native-")+std::to_string(GetCurrentProcessId())+"-"+std::to_string(++sequence)},
        {"actionId",action},{"origin","controller-shortcut"},{"state",state},{"title",title},{"message",message},
        {"occurredAtUnixMs",now},{"expiresAtUnixMs",now+(std::strcmp(state,"failed")==0?5000:2500)},
        {"powerGeneration",power},{"presentation",{{"fullscreen",true},{"leftMonitor",true}}}};
    if(value.is_object()&&!value.empty())result["value"]=value;
    // A bound result cannot borrow the scope of a later Ready publication.
    if(powerScope)result["powerScope"]=*powerScope;
    else {
        auto source=g_gamepadSerialReady;
        if(!source.generation&&!captureSharedPowerLifecycle(source))return;
        if(source.generation!=power)return;
        result["powerScope"]=json::array({source.generation,source.suspendSerial,source.observedNotificationSequence});
    }
    if(powerPublicationRevision)result["powerPublicationRevision"]=*powerPublicationRevision;
    if(nativeDocument)result["nativeDocument"]=std::to_string(nativeDocument);
    if(ymcc::shortcutActionDeliveryCurrent("input.shortcutFeedback",result,&readSharedSystemPower))
        (void)gamepadSerialTryPostEvent("input.shortcutFeedback",result,power,revision);
    } catch (...) {} // An unavailable notification must not replay an action.
}
static void nativeShortcutFeedbackFromResult(const std::string& event,const json& data,
    unsigned long long revision) {
    if(!data.is_object()||!data.contains("ok")||!data["ok"].is_boolean())return;
    const bool ok=data["ok"].get<bool>();
    if(event=="gamepad.brightness") {
        const auto stamp=data.find("powerScope");
        const auto* scope=stamp==data.end()?nullptr:&*stamp;
        if(ok&&data.contains("value")&&data["value"].is_number_integer()) {
            const int value=data["value"].get<int>();
            const bool remembered=!data.contains("preferenceSaved") || data["preferenceSaved"]==true;
            nativeShortcutFeedback("display.brightnessAdjust",remembered?"applied":"pending","亮度",
                "亮度已调整为 "+std::to_string(value)+(remembered?"%。":"%，但开机全局偏好未保存。"),{{"text",std::to_string(value)+"%"},{"number",value},{"unit","%"}},0,revision,scope);
        } else if(data.value("planValueSaved",json(false))==true) {
            nativeShortcutFeedback("display.brightnessAdjust","pending","亮度","亮度已保存到电源计划，当前生效尚未确认。",json::object(),0,revision,scope);
        } else nativeShortcutFeedback("display.brightnessAdjust","failed","亮度","亮度未确认调整，请检查当前电源方案和显示设备。",json::object(),0,revision,scope);
    }
    // Automatic mouse policy transitions use the existing pop-up notice carrier.
}
