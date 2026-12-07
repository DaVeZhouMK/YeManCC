#include "log_snapshot_state.h"
#include <fstream>
#include <iostream>

using Json = ymcc::logging::SnapshotJson;

static Json makeDirectXinputContext(const Json& row) {
    auto direct = row;
    for (const auto* field : {"connectedMask", "admittedMask", "primarySlot", "inputSlotPolicy", "multipleActive",
                              "specialXbox", "rogRawInputSubstitution", "source"}) direct.erase(field);
    ymcc::logging::appendXinputSlotContext(direct, row.at("connected").get<bool>(), row.at("connectedMask").get<unsigned>(),
        row.at("admittedMask").get<unsigned>(), row.at("primarySlot").get<unsigned>(), row.at("inputSlotPolicy").get_ref<const std::string&>(),
        row.at("multipleActive").get<bool>(), row.at("specialXbox").get<bool>(), row.at("rogRawInputSubstitution").get<bool>(),
        row.at("source").get_ref<const std::string&>());
    return direct;
}

int main(int argc, char** argv) {
    const auto compact=ymcc::logging::compactBusRateSampleDerived;
    if(argc==3) {
        std::ifstream inputFile;
        std::ofstream outputFile;
        const bool fromPipe=std::string_view(argv[1])=="-";
        const bool toPipe=std::string_view(argv[2])=="-";
        if(!fromPipe)inputFile.open(argv[1],std::ios::binary);
        if(!toPipe)outputFile.open(argv[2],std::ios::binary);
        std::istream& input=fromPipe?std::cin:inputFile;
        std::ostream& output=toPipe?std::cout:outputFile;
        if(!input||!output)return 2;
        for(std::string line;std::getline(input,line);) {
            auto row=Json::parse(line);
            const auto event=row.value("event",std::string{});
            if(event=="gamepad-xinput-input") {
                ymcc::logging::compactXinputAnalogZeros(event,row);
                auto direct = row.contains("inputSlotPolicy") ? makeDirectXinputContext(row) : row;
                ymcc::logging::compactXinputDefaultSlotContext(event,row);
                if (direct.dump() != row.dump()) return 39;
            }
            else if(event=="mouse-mode-context") {
                ymcc::logging::compactMouseEmptyForeground(row);
                ymcc::logging::compactMouseBackendDefaults(row);
            }
            else if(event=="system-xinput-readback")ymcc::logging::compactSystemXInputDisconnectedSlots(row);
            else {
                auto original = row;
                compact(row);
                const auto originalScope = original.find("busRateSampleScope");
                if (event == "input-capture-bus-rate-sample" && originalScope != original.end() &&
                    originalScope->is_number_integer() && *originalScope == 1 && row.at("busRateSampleScope") == 5) {
                    const auto direct = ymcc::logging::makeHealthyBusRateSample(original.at("tickCount").get<unsigned long long>(),
                        original.at("windowMs").get<long long>(), original.at("busySkips").get<unsigned long long>(),
                        original.at("rateFlags").get<unsigned>(), original.at("expectedPublishHz").get<unsigned long long>(),
                        original.contains("windowInterruption"));
                    if (direct.is_null()) return 38;
                    for (auto it = direct.begin(); it != direct.end(); ++it) original[it.key()] = it.value();
                    for (const auto* field : {"busySkips", "rateFlags", "expectedPublishHz", "meanIntervalUs", "excessiveCallbackRate"})
                        original.erase(field);
                    if (original.dump() != row.dump()) return 38;
                }
            }
            output << row.dump() << '\n';
        }
        output.flush();
        return input.eof()&&output ? 0 : 2;
    }
    const Json original={{"busRateSampleScope",1},{"tickCount",4},{"windowMs",1001},
        {"rateFlags",4},{"meanIntervalUs",333666},{"excessiveCallbackRate",true}};
    auto packed=original;
    compact(packed);
    if(packed!=Json{{"busRateSampleScope",2},{"tickCount",4},{"windowMs",1001},{"rateFlags",4}})return 3;
    const auto once=packed;
    compact(packed);
    if(packed!=once)return 4;
    for(int i=0;i<7;++i) {
        auto invalid=original;
        if(i==0)invalid["tickCount"]=true;
        if(i==1)invalid["windowMs"]=(1ull<<63);
        if(i==2)invalid["rateFlags"]=8;
        if(i==3)invalid["meanIntervalUs"]=333667;
        if(i==4)invalid["excessiveCallbackRate"]=false;
        if(i==5)invalid["windowMs"]=0;
        if(i==6)invalid.erase("busRateSampleScope");
        const auto before=invalid;
        compact(invalid);
        if(invalid!=before)return 5+i;
    }
    auto normal=original;
    normal.update(Json{{"rateFlags",0},{"excessiveCallbackRate",false},{"busySkips",0}});
    auto zeroBusy=normal;
    compact(zeroBusy);
    if(zeroBusy!=Json{{"busRateSampleScope",3},{"tickCount",4},{"windowMs",1001},{"rateFlags",0}})return 18;
    compact(zeroBusy);
    if(zeroBusy!=Json{{"busRateSampleScope",3},{"tickCount",4},{"windowMs",1001},{"rateFlags",0}})return 19;
    for(const auto& overrideFields: {Json{{"busySkips",2},{"rateFlags",1}},Json{{"busySkips",false}},
            Json{{"rateFlags",2}},Json{{"windowInterruption","power-context-changed"}},
            Json{{"tickCount",0},{"meanIntervalUs",0}},Json{{"windowMs",2001},{"meanIntervalUs",667000}},
            Json{{"windowMs",999},{"meanIntervalUs",333000}}}) {
        auto row=normal;
        row.update(overrideFields);
        const auto busy=row.at("busySkips");
        compact(row);
        if(row.at("busRateSampleScope")!=2||row.at("busySkips").type()!=busy.type()||row.at("busySkips")!=busy)return 20;
    }
    for(const auto& hz: {Json(125),Json(124),Json(125.0),Json(true),Json(nullptr)}) {
        auto row=normal;
        row["expectedPublishHz"]=hz;
        const bool qualified=hz.is_number_integer()&&hz==125;
        compact(row);
        if(row.at("busRateSampleScope")!=(qualified?5:3)||row.contains("rateFlags")==qualified)return 21;
        if(qualified?row.contains("expectedPublishHz"):row.at("expectedPublishHz").dump()!=hz.dump())return 22;
        const auto before=row.dump();
        compact(row);
        if(row.dump()!=before)return 23;
    }
    auto interrupted=normal;
    interrupted.update(Json{{"windowInterruption","power-context-changed"},{"expectedPublishHz",125}});
    compact(interrupted);
    if(interrupted.at("busRateSampleScope")!=2||interrupted.at("expectedPublishHz")!=125)return 24;
    const auto direct = ymcc::logging::makeHealthyBusRateSample;
    for (const auto ticks : {1ULL, 4ULL, 125ULL, static_cast<unsigned long long>((std::numeric_limits<long long>::max)())}) {
        for (const auto ms : {1000LL, 1001LL, 2000LL}) {
            Json legacy = {{"busRateSampleScope", 1}, {"tickCount", ticks}, {"windowMs", ms}, {"busySkips", 0},
                {"rateFlags", 0}, {"expectedPublishHz", 125}, {"excessiveCallbackRate", false},
                {"meanIntervalUs", ticks > 1 ? static_cast<unsigned long long>(ms) * 1000 / (ticks - 1) : 0}};
            compact(legacy);
            if (direct(ticks, ms, 0, 0, 125, false).dump() != legacy.dump()) return 36;
        }
    }
    if (!direct(0, 1000, 0, 0, 125, false).is_null() || !direct(1ULL << 63, 1000, 0, 0, 125, false).is_null() ||
        !direct(125, 999, 0, 0, 125, false).is_null() || !direct(125, 2001, 0, 0, 125, false).is_null() ||
        !direct(125, 1000, 1, 0, 125, false).is_null() || !direct(125, 1000, 0, 4, 125, false).is_null() ||
        !direct(125, 1000, 0, 0, 124, false).is_null() || !direct(125, 1000, 0, 0, 125, true).is_null()) return 37;
    const auto analog=ymcc::logging::compactXinputAnalogZeros;
    const Json mixed={{"leftTrigger",0},{"rightTrigger",17},{"leftX",-13},{"leftY",0},{"rightX",0},{"rightY",0}};
    auto axes=mixed;
    analog("gamepad-xinput-input",axes);
    if(axes!=Json{{"xinputAnalogZeroMaskV1",57},{"rightTrigger",17},{"leftX",-13}})return 12;
    const auto onceAxes=axes;
    analog("gamepad-xinput-input",axes);
    if(axes!=onceAxes)return 13;
    for(int i=0;i<4;++i) {
        auto noPack=mixed;
        if(i==1)noPack["leftY"]=false;
        if(i==2)noPack.erase("rightY");
        if(i==3){noPack["rightY"]=4;noPack["leftY"]=2;}
        const auto before=noPack.dump();
        analog(i==0?"domain-pad-truth":"gamepad-xinput-input",noPack);
        if(noPack.dump()!=before)return 14+i;
    }
    const auto slot=ymcc::logging::compactXinputDefaultSlotContext;
    constexpr const char* event="gamepad-xinput-input";
    const Json live={{"connected",true},{"source","xinput"},{"inputSlotPolicy","single-lowest-connected-slot"},
        {"connectedMask",1},{"admittedMask",1},{"primarySlot",0},{"multipleActive",false},
        {"specialXbox",false},{"rogRawInputSubstitution",false},{"buttonMask",512},{"digitalChangeMaskV1",4}};
    auto simple=live;
    slot(event,simple);
    if (makeDirectXinputContext(live).dump() != simple.dump()) return 40;
    if(simple!=Json{{"xinputDefaultSlotContextV3",1},{"connected",true},{"buttonMask",512},
        {"digitalChangeMaskV1",4}})return 25;
    const auto onceSimple=simple;
    slot(event,simple);
    if(simple!=onceSimple)return 26;
    auto disconnected=live;
    disconnected.update(Json{{"connected",false},{"source","none"},{"connectedMask",0},{"admittedMask",0}});
    const auto directDisconnected = makeDirectXinputContext(disconnected);
    slot(event,disconnected);
    if (directDisconnected.dump() != disconnected.dump()) return 41;
    if(!disconnected.contains("xinputDefaultSlotContextV3")||disconnected.contains("connectedMask")||
       disconnected.contains("inputSlotPolicy")||
       disconnected.contains("admittedMask")||disconnected.contains("source")||disconnected.at("connected")!=false)return 27;
    for(const auto& change:{Json{{"connected",1}},Json{{"primarySlot",0.0}},Json{{"specialXbox",0}},
            Json{{"inputSlotPolicy","hc-single-selected-source"}},Json{{"connectedMask",3}},
            Json{{"primarySlot",1}},Json{{"multipleActive",true}},Json{{"specialXbox",true}},
            Json{{"rogRawInputSubstitution",true}},Json{{"source","none"}},Json{{"xinputDefaultSlotContextV1",2}},
            Json{{"xinputDefaultSlotContextV2",1}},Json{{"inputSlotPolicy","permissive-any-connected-input"}}}) {
        auto row=live;
        row.update(change);
        const auto before=row.dump();
        slot(event,row);
        if(row.dump()!=before)return 28;
    }
    auto incomplete=live;
    for (const auto& change : {Json{{"inputSlotPolicy","hc-single-selected-source"}}, Json{{"primarySlot",1}},
         Json{{"admittedMask",2}}, Json{{"multipleActive",true}}, Json{{"specialXbox",true}},
         Json{{"rogRawInputSubstitution",true},{"source","rog-hid-raw"}}}) {
        auto special = live;
        special.update(change);
        if (makeDirectXinputContext(special).dump() != special.dump()) return 42;
    }
    incomplete.erase("primarySlot");
    const auto before=incomplete.dump();
    slot(event,incomplete);
    auto other=live;
    slot("domain-pad-truth",other);
    if(incomplete.dump()!=before||other!=live)return 29;
    const Json mouse={{"foregroundImage",""},{"foregroundClass",""},{"foregroundCategory",""},
        {"gameObservation",""},{"foregroundCreated","0"},{"backendReadbackFresh",false},{"foregroundPid",7}};
    auto encoded=mouse;
    ymcc::logging::compactMouseEmptyForeground(encoded);
    if(encoded!=Json{{"backendReadbackFresh",false},{"foregroundPid",7},{"mouseEmptyForegroundV1",1}})return 30;
    for(const auto& delta:{Json{{"backendReadbackFresh",true}},Json{{"cachedWindowSample",false}},
            Json{{"foregroundCreated",0}},Json{{"foregroundImage","app.exe"}},Json{{"gameObservation",nullptr}}}) {
        auto row=mouse;
        row.update(delta);
        const auto mouseBefore=row.dump();
        ymcc::logging::compactMouseEmptyForeground(row);
        if(row.dump()!=mouseBefore)return 31;
    }
    const Json mouseDefaults = {{"backend","ymcc"},{"verification","backend-state"},{"ymccAvailable",true},
        {"joyxoffAvailable",true},{"joyxoffOn",false},{"desktopVirtualBlocked",false},{"mappingVerified",false},
        {"foregroundTransientGraceMs",250},{"sequence",4},{"desktopIsolationRequestInput",2}};
    auto packedDefaults = mouseDefaults;
    const Json expectedDefaults = {{"backend","ymcc"},{"verification","backend-state"},
        {"mouseBackendDefaultsV1",1},{"sequence",4},{"desktopIsolationRequestInput",2}};
    for (int repeat=0;repeat<2;++repeat) {
        ymcc::logging::compactMouseBackendDefaults(packedDefaults);
        if (packedDefaults.dump()!=expectedDefaults.dump()) return 43;
    }
    for (const auto& delta : {Json{{"backend","joyxoff"}},Json{{"verification","process-liveness"}},
            Json{{"cachedWindowSample",false}},Json{{"foregroundTransientGraceMs",250.0}},Json{{"mappingVerified",true}},
            Json{{"joyxoffOn",0}},Json{{"joyxoffAvailable",false}},Json{{"desktopVirtualBlocked",true}},
            Json{{"ymccAvailable",nullptr}},Json{{"mouseBackendDefaultsV1",false}}}) {
        auto row=mouseDefaults;
        row.update(delta);
        const auto defaultsBefore=row.dump();
        ymcc::logging::compactMouseBackendDefaults(row);
        if (row.dump()!=defaultsBefore) return 44;
    }
    auto missingDefaults=mouseDefaults;
    missingDefaults.erase("joyxoffOn");
    const auto missingBefore=missingDefaults.dump();
    ymcc::logging::compactMouseBackendDefaults(missingDefaults);
    if (missingDefaults.dump()!=missingBefore) return 45;
    const Json system={{"source","system32-xinput1_4"},{"reason","buttons-change"},{"observerScopeSchema",1},
        {"connectedMask",5},{"packets0",-1},{"buttons0",1},{"packets1",0},{"buttons1",0},
        {"packets2",0},{"buttons2",0},{"packets3",0},{"buttons3",0}};
    auto systemPacked=system;
    ymcc::logging::compactSystemXInputDisconnectedSlots(systemPacked);
    auto systemExpected=system;
    for(const auto* key:{"packets1","buttons1","packets3","buttons3"})systemExpected.erase(key);
    systemExpected["disconnectedSlotZerosV1"]=1;
    if(systemPacked!=systemExpected)return 32;
    for(const auto& delta:{Json{{"reason","mask-change"}},Json{{"observerScope","legacy"}},Json{{"connectedMask",-1}},
        Json{{"connectedMask",15}},Json{{"connectedMask",1ull<<40}},Json{{"packets1",1}},
        Json{{"buttons3",false}},Json{{"observerScopeSchema",true}}}){
        auto row=system;row.update(delta);const auto systemBefore=row.dump();
        ymcc::logging::compactSystemXInputDisconnectedSlots(row);
        if(row.dump()!=systemBefore)return 33;
    }
    std::cout << "BUS sample, XInput and mouse encodings passed\n";
}
