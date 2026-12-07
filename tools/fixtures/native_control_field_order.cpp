#include "native_signal_window_log_scope.h"
#include "json.hpp"
#include <iostream>

int main() {
    using json=nlohmann::json;
    namespace scope=ymcc::nativeSignalWindowLogScope;
    const ymcc::virtualSignal::Decision decision{true,true,2,1000,{1,1,1}};
    const json order={"rawLtByte","rawRtByte","lt","rt","ltRaw","rtRaw","lxShort","lyShort","rxShort","ryShort",
        "leftTouchX","leftTouchY","rightTouchX","rightTouchY","leftPressure","rightPressure","gyroX","gyroY","gyroZ",
        "accelX","accelY","accelZ","qw","qx","qy","qz"};
    const json input={{"foregroundObservation",{{"windowStableDuringRead",true},{"classReadSucceeded",true}}},
        {"allObservedControls",{{"schemaVersion",1},{"fieldOrder",order},{"snapshotKnown",true},{"bindingKnown",true},
            {"retiredBindingWindows",json::array()},{"overwrittenOldestControlEdges",0},{"nonfiniteValues",0},
            {"overwrittenRetiredBindingWindows",0},{"lostRetiredBindingObservations",0},{"controlEdges",json::array({9,10})}}},
        {"submitAttempted",true},{"hostAckAccepted",true},{"semanticNeutral",false},
        {"composition",json::object()},{"source",json::object()}};
    auto compact=input;
    scope::write(compact,decision,true,true);
    const auto guide=scope::guide<json>()["controlFieldOrder"];
    if (compact.at(scope::controlOrderMarker)!=1 || compact.at("allObservedControls").contains("fieldOrder") ||
        guide.at("value")!=order) return 1;
    compact["allObservedControls"]["fieldOrder"]=guide.at("value");
    compact.erase(scope::controlOrderMarker);
    compact.erase(scope::markerField);
    if (compact!=input) return 2;
    auto unknown=input;
    unknown["allObservedControls"]["fieldOrder"][0]="changed";
    scope::write(unknown,decision,true,true);
    if (unknown.contains(scope::controlOrderMarker) || unknown["allObservedControls"]["fieldOrder"][0]!="changed") return 3;
    auto neutral=input;
    neutral["semanticNeutral"]=true;
    scope::write(neutral,decision,true,true);
    if (neutral.contains(scope::controlOrderMarker) || neutral["allObservedControls"]["fieldOrder"]!=order) return 4;
    auto retired=input;
    retired["allObservedControls"]["retiredBindingWindows"]=json::array({{{"fieldOrder",order}}});
    scope::write(retired,decision,true,true);
    if (retired.contains(scope::controlOrderMarker) || retired["allObservedControls"]["retiredBindingWindows"][0]["fieldOrder"]!=order) return 5;
    std::cout << "NATIVE_CONTROL_FIELD_ORDER_PASS checks=5\n";
}
