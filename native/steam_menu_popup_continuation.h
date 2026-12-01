#pragma once
#include "json.hpp"
#include <cstdint>
#include <optional>
#include <string_view>
#include <utility>

// A synchronous suffix of one already-qualified menu button. This helper has
// no process reader, retained ticket, queue, retry, timer or permission source.
namespace ymcc::menupopup {
using Json=nlohmann::json;
struct GestureWindow {
    std::uint64_t sampledAt,remainingMs;
};
inline bool activationTicket(std::string_view value) noexcept {
    return !value.empty()&&value.size()<=96&&value.find_first_not_of(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._:-")==value.npos;
}
// Steam's native activation event is timing evidence, not permission to
// focus a view or a receipt for physical input.
inline bool nativeActivationPending(const Json& target,const Json& request) {
    if(request.value("qamRoute",Json())!=Json("game"))return false;
    const auto trace=target.find("inputTrace");
    if(trace==target.end()||!trace->is_object())return false;
    const auto route=trace->find("nativeRoute");
    if(route==trace->end()||!route->is_object())return false;
    const auto activation=route->find("activation");
    if(activation==route->end()||!activation->is_object()||
       activation->value("schema",Json())!=Json(1)||activation->value("diagnosticOnly",Json())!=Json(true)||
       activation->value("source",Json())!=Json("steam-native-overlay-activation-subscription")||
       activation->value("status",Json())!=Json("observing")||activation->value("attempted",Json())!=Json(true))return false;
    const auto observed=activation->find("observedWindowMs");
    if(observed==activation->end()||!observed->is_number())return false;
    const auto ms=observed->get<double>();
    if(!(ms>=0&&ms<200))return false;
    const auto matching=activation->find("matchingCallbackReceived");
    if(matching==activation->end()||!matching->is_boolean())return false;
    if(*matching==false)return true;

    // The subscription labels both activation and deactivation as matches.
    // Only a fresh, exact latest deactivation can still buy the same pause.
    const auto events=activation->find("events"),count=activation->find("eventCount");
    if(events==activation->end()||!events->is_array()||events->empty()||events->size()>16||
       count==activation->end()||!count->is_number_integer()||*count!=events->size())return false;
    const auto& event=events->back();
    if(!event.is_object()||event.value("active",Json())!=Json(false))return false;
    const auto ordinal=event.find("ordinal"),when=event.find("elapsedMs"),pid=event.find("pid"),app=event.find("appid");
    if(ordinal==event.end()||!ordinal->is_number_integer()||*ordinal!=events->size()||
       when==event.end()||!when->is_number()||pid==event.end()||!pid->is_number_integer()||
       app==event.end()||!app->is_number_integer())return false;
    const auto at=when->get<double>();
    if(!(at>=0&&at<=ms))return false;
    const auto& identity=request["menuGame"];
    return *pid==identity.value("hostPid",Json())&&
        (*app==identity.value("appid",Json())||*app==identity.value("registeredAppid",Json()));
}
template<class Current,class Sender,class Clock,class Pause>
inline Json continueAfterButton(const Json& request,Json initial,std::uint64_t started,
    Current&& current,Sender&& send,Clock&& now,Pause&& pause,std::optional<GestureWindow> gestureWindow={}) {
    bool attempted=false,eligible=false;
    std::uint32_t settleMs=0;
    const auto unconfirmed=[&](const char* reason) noexcept {
        try {
            Json leaf={{"schema",1},{"scope","held-active-qam-popup-original-activation"},
                {"status","followup-unconfirmed"},{"reason",reason},{"activationPhase","native-followup"},
                {"callbackSubmitted",attempted?Json(nullptr):Json(false)},
                {"inputCapabilityGranted",false},{"physicalInputProven",false},{"followupAttempted",attempted}};
            if(settleMs)leaf["nativeActivationSettleMs"]=settleMs;
            initial["menuTarget"]["windowFocus"]["menuTreeActivation"]=std::move(leaf);
        }catch(...){} // Preserve the original delivered key even if reporting fails.
    };
    try {
        if(!request.is_object()||request.value("operation",Json())!=Json("menu.button")||
            request.value("menu",Json())!=Json("quick-access")||!request.contains("menuGame")||
            !request["menuGame"].is_object()||request["menuGame"].size()!=13||!initial.is_object()||
            initial.value("ok",Json())!=Json(true)||initial.value("keyDelivered",Json())!=Json(true)||
            initial.value("runtimeAccepted",Json())!=Json(true)||!initial.contains("before")||
            !initial["before"].is_number_integer()||(initial["before"]!=0&&initial["before"]!=1)||
            initial.value("menu",Json())!=Json(2))return initial;
        const auto target=initial.find("menuTarget");
        if(target==initial.end()||!target->is_object())return initial;
        const auto focus=target->find("windowFocus");
        if(focus==target->end()||!focus->is_object())return initial;
        const auto leaf=focus->find("menuTreeActivation");
        if(leaf==focus->end()||!leaf->is_object()||leaf->value("status",Json())!=Json("pending-browser-task"))return initial;
        const auto ticket=leaf->find("ticket");
        if(ticket==leaf->end()||!ticket->is_string()||!activationTicket(ticket->get_ref<const std::string&>()))return initial;
        eligible=true;
        // Count the first native send in this window. Neither a second CDP
        // request nor the JS ticket starts another four seconds here.
        const auto within=[&]() noexcept {try{const auto tick=static_cast<std::uint64_t>(now());return tick>=started&&tick-started<4000;}catch(...){return false;}};
        const auto admitted=[&]() noexcept {try{return within()&&current()&&within();}catch(...){return false;}};
        if(!admitted()){unconfirmed("native-continuation-not-current");return initial;}
        // Only a fresh opening may defer the existing suffix, once. A late
        // first reply leaves the old behavior and the original deadline intact.
        if(nativeActivationPending(*target,request)){
            const auto tick=static_cast<std::uint64_t>(now());
            constexpr std::uint32_t delay=40;
            // Reserve time for the original continuation, not just the pause.
            const bool canSettle=!gestureWindow||(tick>=gestureWindow->sampledAt&&
                gestureWindow->remainingMs>delay&&tick-gestureWindow->sampledAt<gestureWindow->remainingMs-delay);
            if(tick>=started&&tick-started<200&&canSettle){
                pause(delay);
                settleMs=delay;
                if(!admitted()){unconfirmed("native-continuation-not-current-after-settle");return initial;}
            }
        }
        Json continuation={{"operation","menu.qam.observe"},{"menu","quick-access"},
            {"menuGame",request["menuGame"]},{"menuGamePopupActivation",*ticket}};
        attempted=true;
        const auto reply=send(continuation,admitted); // Exactly one existing-channel call; never a button.
        if(!admitted()){unconfirmed("native-continuation-owner-ended");return initial;}
        const auto value=reply.is_object()?reply.find("menuPopupActivation"):reply.end();
        if(!reply.is_object()||reply.value("ok",Json())!=Json(true)||value==reply.end()||!value->is_object()||
            value->size()>16||value->value("schema",Json())!=Json(1)||
            value->value("scope",Json())!=Json("held-active-qam-popup-original-activation")||
            !value->contains("status")||!(*value)["status"].is_string()||(*value)["status"].get_ref<const std::string&>().size()>96||
            !value->contains("callbackSubmitted")||!(*value)["callbackSubmitted"].is_boolean()||
            value->value("inputCapabilityGranted",Json())!=Json(false)||value->value("physicalInputProven",Json())!=Json(false)||
            value->contains("nativeActivationSettleMs")||
            value->dump().size()>4096){unconfirmed("native-continuation-reply-unconfirmed");return initial;}
        // Only the activation leaf changes. Original button result, delivery,
        // menu state, source diagnostics and uncertainty remain intact.
        auto& output=initial["menuTarget"]["windowFocus"]["menuTreeActivation"];
        output=*value;
        try{
            if(settleMs&&output.size()<16){
                output["nativeActivationSettleMs"]=settleMs;
                if(output.dump().size()>4096)output.erase("nativeActivationSettleMs");
            }
        }catch(...){output.erase("nativeActivationSettleMs");} // Optional, native-owned timing only.
        return initial;
    }catch(...){if(eligible)unconfirmed("native-continuation-unavailable");return initial;}
}
}
