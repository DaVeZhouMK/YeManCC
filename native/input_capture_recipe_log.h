#pragma once
#include "json.hpp"
#include <cmath>

namespace ymcc::inputCaptureRecipeLog {
inline constexpr char marker[]="accelSharedRecipeSchema";
inline constexpr unsigned version=1;
inline constexpr const char* texts[]={"sourceSha256","sourceScope","provider","validationScope"};
inline constexpr const char* paths[]={"sourcePath","sourceBundle"};
inline constexpr char legacy[]="legacyFieldOverride";

// Replace only this literal pair. Do not infer provider, observation, binding
// or output state from a dictionary entry; those remain explicit every row.
inline void compactDeckCapabilityText(nlohmann::json& cap) {
    const auto matches=[&](const char* key,const char* expected){
        const auto it=cap.find(key);
        return it!=cap.end() && it->is_string() && it->get_ref<const std::string&>()==expected;
    };
    if(!cap.is_object() || cap.contains("deckTextV1") ||
       !cap.contains("schema") || !cap.at("schema").is_number_integer() || cap.at("schema")!=1 ||
       !matches("deviceClass","HandheldCompanion.Devices.SteamDeck") ||
       !matches("controllerProvider","neptune-hid") || !matches("sourceRoute","controller-specific") ||
       !matches("reason","controller-route-implemented;fresh-selected-source-and-runtime-owner-still-required") ||
       !matches("verificationScope","software-route-and-current-model-binding;not-physical-or-output-acceptance"))return;
    cap["deckTextV1"]=true;
    cap.erase("reason");
    cap.erase("verificationScope");
}

// Deck samples still carry the live binding and both comparison flags.
inline void compactDeckEvent(nlohmann::json& event) {
    const auto zeroAxis=[](const nlohmann::json& axis) {
        if(!axis.is_object() || axis.size()!=6)return false;
        for(const auto key:{"sequence","rejectedNumericSamples","timestamp100ns","receiptTick","bindingGeneration"}){
            const auto it=axis.find(key);
            if(it==axis.end() || !it->is_number_unsigned() || it->get<unsigned long long>()!=0)return false;
        }
        const auto time=axis.find("hcTimeOfDayMs");
        return time!=axis.end() && time->is_number_float() && time->get<double>()==0.0 &&
               !std::signbit(time->get<double>());
    };
    if(!event.is_object() || event.size()!=5 || !event.contains("activeBindingGeneration") ||
       !event.at("activeBindingGeneration").is_number_unsigned() ||
       !event.contains("sameBindingGeneration") || event.at("sameBindingGeneration")!=false ||
       !event.contains("currentBindingGeneration") || event.at("currentBindingGeneration")!=false ||
       !event.contains("gyro") || !event.contains("accel") ||
       !zeroAxis(event.at("gyro")) || !zeroAxis(event.at("accel")))return;
    event["deckZeroAxesV1"]=true;
    event.erase("gyro");
    event.erase("accel");
}

inline void compact(nlohmann::json& receipt) {
    if(!receipt.is_object()||receipt.contains(marker))return;
    const auto gyro=receipt.find("gyro"),accel=receipt.find("accel");
    if(gyro==receipt.end()||accel==receipt.end()||!gyro->is_object()||!accel->is_object())return;
    const auto gyroId=gyro->find("id"),accelId=accel->find("id");
    if(gyroId==gyro->end()||accelId==accel->end()||!gyroId->is_string()||!accelId->is_string())return;
    const auto matches=[&](const char* key,auto type,bool optional=false) {
        const auto g=gyro->find(key),a=accel->find(key);
        if(g==gyro->end()||a==accel->end())return optional&&g==gyro->end()&&a==accel->end();
        return g->type()==type&&a->type()==type&&*g==*a;
    };
    using Type=nlohmann::json::value_t;
    for(const auto key:texts)if(!matches(key,Type::string))return;
    for(const auto key:paths)if(!matches(key,Type::string,true))return;
    if(!matches(legacy,Type::boolean))return;
    receipt[marker]=version;
    for(const auto key:texts)accel->erase(key);
    for(const auto key:paths)accel->erase(key);
    accel->erase(legacy);
}
}
