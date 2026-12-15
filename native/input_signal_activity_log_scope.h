#pragma once

#include <cstdint>
#include <new>
#include "json.hpp"

namespace ymcc::inputKeyStateEvidence {
enum Reason : std::uint32_t {
    CallbackHeld = 1, SelfHeldAssumption = 2, RecentActivity = 4,
    KeyboardRow = 8, MouseButtonRow = 16
};
}

namespace ymcc::inputActivityLogScope {
inline constexpr char SchemaField[] = "activityScopeSchema";
inline constexpr unsigned Schema = 1;
inline constexpr unsigned ActivityRowSchema = 1;
inline constexpr unsigned KeyStateSchema = 1;
inline constexpr char KeyStateLedgerMarker[] = "upstreamLedgerCopiesV1";
inline constexpr char ActivityProofMarker[] = "activityProofLimitsV1";
inline constexpr char HeldCountsMarker[] = "heldOnlyZeroCountsV1";
inline constexpr const char* heldZeroCounts[] = {
    "downs","ups","repeatDowns","orphanUps","deltaSum","positiveDelta","negativeDelta"
};
struct ProofFlag {const char* field; bool value;};
inline constexpr ProofFlag activityProofFlags[] = {
    {"completeInputCoverage",false}, {"emptyIsAbsenceProof",false}, {"osHeldStateProven",false},
    {"downstreamDeliveryProven",false}, {"keySequenceOrTextRetained",false}, {"mouseCoordinatesRetained",false},
    {"batchCountersAtomicWithLedger",false}, {"batchCounterWindowMaySpanConfigChange",true},
    {"batchCountersModulo64Bit",true}, {"batchCountersIndividuallyDrained",true}, {"batchFieldsMayStraddleWindows",true}
};
struct LedgerCopy {const char* nested; const char* outer; bool flag=false; bool total=false;};
inline constexpr LedgerCopy keyStateLedgerCopies[] = {
    {"upstreamTotalRows","totalRows",false,true}, {"upstreamOmittedRows","omittedRows"},
    {"upstreamOmittedActiveRows","omittedActiveRows"}, {"upstreamOmittedHeldRows","omittedHeldRows"},
    {"upstreamHeldStateMayHaveGaps","heldStateMayHaveGaps",true}, {"upstreamCountersSaturated","countersSaturated",true},
    {"upstreamContentionCounterWrapped","contentionCounterWrapped",true}, {"upstreamDroppedContention","droppedContention"},
    {"upstreamDroppedOverflow","droppedOverflow"}, {"upstreamRejectedInvalid","rejectedInvalid"},
    {"upstreamDiscardedOnReset","discardedOnReset"}, {"upstreamDiscardedHeldOnReset","discardedHeldOnReset"},
    {"upstreamDiscardedStaleEpoch","discardedStaleEpoch"}
};

inline nlohmann::json keyStateLedgerCopyMap() {
    auto out=nlohmann::json::object();
    for(const auto& copy:keyStateLedgerCopies)out[copy.nested]=copy.outer;
    return out;
}

inline nlohmann::json activityProofDefaults() {
    auto out=nlohmann::json::object();
    for(const auto& flag:activityProofFlags)out[flag.field]=flag.value;
    return out;
}

// Only after both steady markers were emitted. Keep events=0 and the full
// held history in every item: no dependence on an earlier row or rotation.
inline void compactHeldOnlyCounts(nlohmann::json& row) {
    const auto zero=[](const nlohmann::json& object,const char* key) {
        const auto it=object.find(key);
        return it!=object.end()&&it->is_number_integer()&&*it==0;
    };
    for(const auto key:{"recordedEvents","diagnosticFailures","unknownSelfSourceBatches","rawMouseCallbacksNotDecoded"})
        if(!zero(row,key))return;
    const auto items=row.find("eventRows"), batches=row.find("selfSendBatches"), mods=row.find("keyboardModifiers");
    const auto readOk=[](const nlohmann::json& state) {
        const auto ok=state.find("callingThreadQueueReadOk"), error=state.find("callingThreadQueueError");
        return ok!=state.end()&&*ok==true&&error!=state.end()&&error->is_null();
    };
    if(items==row.end()||!items->is_array()||items->empty()||items->size()>64||row.at("totalRows")!=items->size()||
       batches==row.end()||!batches->is_array()||!batches->empty()||mods==row.end()||!readOk(*mods)||
       !mods->contains("schemaVersion")||!mods->at("schemaVersion").is_number_integer()||mods->at("schemaVersion")!=1||
       !readOk(row.at("keyStateEvidence"))||row.contains(HeldCountsMarker))return;
    for(const auto& item:*items){
        if(!zero(item,"events"))return;
        const auto channel=item.find("channel"), observed=item.find("observedHeld"), assumed=item.find("selfHeldAssumption");
        if(channel==item.end()||observed==item.end()||assumed==item.end())return;
        const bool self=*channel=="YMCC-SendInput-request"||*channel=="YMCC-SendInput-count-prefix-assumption";
        const bool callback=*channel=="existing-low-level-keyboard"||*channel=="existing-raw-keyboard"||
            *channel=="existing-low-level-mouse";
        if(!(self&&observed->is_null()&&*assumed==true)&&!(callback&&*observed==true&&assumed->is_null()))return;
        for(const auto key:heldZeroCounts)if(!zero(item,key))return;
    }
    try {row.emplace(HeldCountsMarker,1);}
    catch(const std::bad_alloc&){return;}
    for(auto& item:*items)for(const auto key:heldZeroCounts)item.erase(key);
}

inline void compactSteadyKeyStateLedger(nlohmann::json& row) {
    const auto changed=row.find("configChanged");
    const auto nested=row.find("keyStateEvidence");
    if(changed==row.end()||*changed!=false||nested==row.end()||!nested->is_object())return;
    auto& keyState=*nested;
    const auto selection=keyState.find("selectionPerformed"), queue=keyState.find("callingThreadQueueReadOk");
    if(selection==keyState.end()||*selection!=true||queue==keyState.end()||(*queue!=true&&!queue->is_null()))return;
    for(const auto& copy:keyStateLedgerCopies){
        const auto outer=row.find(copy.outer), inner=keyState.find(copy.nested);
        if(outer==row.end()||inner==keyState.end()||*outer!=*inner)return;
        if(copy.flag?(!outer->is_boolean()||!inner->is_boolean()||*outer!=false):
            (!outer->is_number_unsigned()||!inner->is_number_unsigned()||(!copy.total&&*outer!=0)))return;
    }
    keyState[KeyStateLedgerMarker]=1;
    for(const auto& copy:keyStateLedgerCopies)keyState.erase(copy.nested);

    if(row.contains(ActivityProofMarker))return;
    const auto versionOne=[](const nlohmann::json& object,const char* field) {
        const auto it=object.find(field);
        return it!=object.end()&&it->is_number_integer()&&*it==1;
    };
    if(!versionOne(row,"schemaVersion")||!versionOne(row,SchemaField)||!versionOne(keyState,"schemaVersion"))return;
    for(const auto& flag:activityProofFlags){
        const auto it=row.find(flag.field);
        if(it==row.end()||!it->is_boolean()||*it!=flag.value)return;
    }
    try {row.emplace(ActivityProofMarker,1);}
    catch(const std::bad_alloc&){return;}
    for(const auto& flag:activityProofFlags)row.erase(flag.field);
    compactHeldOnlyCounts(row);
}

inline nlohmann::json activityFields() {
    return {
        {"scope", "Bounded per-key/button activity counts from existing callbacks and own SendInput. No text/order, consumer receipt, all-process producer identity or automatic key release. Held is callback history, including swallowed edges; count-prefix is an assumption."},
        {"contextScope", "Host, physical/submit/ACK summaries and modifier snapshot are latest drain-time observations, not an atomic binding to all 5s events. Host present means managed handle, not system process enumeration."},
        {"hookCoverageScope", "OEM or passive diagnostic handle cached;not hook liveness,downstream delivery or sender proof"},
        {"hookDecisionRouteEncoding", "LL route low nibble 1=passed-to-next-hook, 2=suppressed-by-YMCC, 3=unobserved; 0x10=injected,0x20=lower-integrity-injected; not producer identity"},
        {"selfSourceEncoding", "SourceId enum + 1; request and returned-prefix namespaces are independent"},
        {"rawSourceEncoding", "1=non-E1,2=E1; device handle is callback-time token, no device-path lookup here"}
    };
}

inline nlohmann::json keyStateFields() {
    using namespace inputKeyStateEvidence;
    return {
        {"selectionReasonBits", {{"callbackHeld", CallbackHeld}, {"selfHeldAssumption", SelfHeldAssumption}, {"recentActivity", RecentActivity}, {"keyboardRow", KeyboardRow}, {"mouseButtonRow", MouseButtonRow}}},
        {"selectionPolicy", "held callback/self-assumption first; descending last retained tick; ascending literal VK for ties"},
        {"selectionScope", "retained Keyboard/MouseButton rows only; no scan-code conversion; no generic/side-key remapping"},
        {"keyboardVirtualKeyFilter", "literal supplied VK 1..255 only; 0/out-of-range excluded"},
        {"mouseButtonPolicy", "1=VK_LBUTTON;2=VK_RBUTTON;3=VK_MBUTTON;4=VK_XBUTTON1;5=VK_XBUTTON2;no swap inference"},
        {"mouseAsyncScope", "Unverified mouse interpretation: GetAsyncKeyState button state may differ from logical button mapping; button-swap configuration is unobserved. Standard VK selection is not a physical/logical button mapping proof."},
        {"asyncApi", "GetAsyncKeyState-high-bit-only"},
        {"queueApi", "GetKeyboardState-calling-thread-message-queue"},
        {"scope", "Bounded drain-time observations only. Selection reasons describe retained callbacks/self assumptions, not OS held state. Zero is not absence proof; async reads can be desktop-restricted, and queue state belongs to the calling thread. Sequential samples miss edges/omitted rows and prove no source identity, game receipt, cross-key atomicity or release."}
    };
}
}
