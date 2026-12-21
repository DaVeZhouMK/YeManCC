"""Emit an offline C++ replay of the current mainline model and keyboard selectors."""
from pathlib import Path

source = (Path(__file__).resolve().parents[1] / "native/main.cpp").read_text(encoding="utf-8-sig")
def member(prefix, end="\n}"):
    start = source.index(prefix)
    print(source[start:source.index(end, start) + len(end)])

print(r"""
#include <algorithm>
#include <iostream>
#include <vector>
#include <cassert>
#include "HcOemInputCapabilityBinding.h"
#include "win5_menu_shortcut_policy.h"
""")
for prefix in ["enum class YmccFamily : int {", "struct MachineIdentity {", "enum class OemChordProfileId : int {"]:
    member(prefix, "\n};")
for prefix in ["static std::string ymccDmiNormalize(", "static void ymccResolveFamily(MachineIdentity& id) {",
               "static int oemChordProfileIdFor(YmccFamily family, const std::string& cls) {",
               "static const std::vector<std::string>& ymccDeviceClassLightingSet() {",
               "static bool ymccDeviceClassSupportsLighting(const std::string& deviceClass) {"]:
    member(prefix)
print(source[source.index("enum class OemKeyForm : int"):source.index("static OemCatalogRef oemCatalogForFamily(")])
member("static OemCatalogRef oemCatalogForFamily(")
member("static const ymcc::capabilities::oem::InputBinding<OemCatalogRef>& oemUnifiedInputBindingFor(")
print(r"""
int main(){
    namespace v=ymcc::capabilities::oem::variant;
    const auto resolve=[](std::string vendor,std::string board,std::string system,std::string cpu){
        MachineIdentity m{vendor,board,system,cpu};
        ymccResolveFamily(m);
        return m;
    };
    const std::string one="ONE-NETBOOK",amd="AMD RYZEN 7 7840U W/ RADEON 780M GRAPHICS",intel="INTEL(R) ARC(TM) G3";
    const auto check=[&](std::string vendor,std::string model,std::string sku,std::string cpu,std::string_view expected,OemChordProfileId profile,int count){
        auto m=resolve(vendor,model,sku,cpu);
        const auto& bound=oemUnifiedInputBindingFor(m.family,m.deviceClass);
        assert(m.resolved&&m.deviceClass==expected&&bound.profileId==static_cast<int>(profile));
        assert(bound.catalog.count==count);
        assert(m.inputHidKey.empty()&&m.gyroMatrixId.empty()&&m.accelMatrixId.empty());
        assert(!ymccDeviceClassSupportsLighting(m.deviceClass)&&!bound.model);
        for(int i=0;i<count;i++)assert(bound.catalog.keys[i].form==OemKeyForm::KeyboardVk);
    };
    check(one,"ONEXPLAYER F1 EVA-01","ONEXPLAYER F1 EVA-01",amd,v::flyKeys,OemChordProfileId::OneXFly,3);
    check(one,"ONEXPLAYER F1 EVT","ONEXPLAYER F1",amd,v::flyKeys,OemChordProfileId::OneXFly,3);
    check(one,"ONEXPLAYER APEX AIR ES","ONEXPLAYER APEX AIR",intel,v::airKeys,OemChordProfileId::OneXCommonKeyboard,2);
    check("AOKZOE","AOKZOE_A1X DVT","AOKZOE A1X",amd,v::aokKeys,OemChordProfileId::Aokzoe,6);
    for(auto b:{"ONEXPLAYER F1X","ONEXPLAYER F1 PRO ES","ONEXPLAYER F1 EVA-02","ONEXPLAYER F1 ESX",
         "ONEXPLAYER APEX AIRX","ONEXPLAYER X2 MINI PRO EVT","ONEXPLAYER F1???","ONEXPLAYER F1/ES"})
        assert(!resolve(one,b,b,amd).resolved);
    assert(!resolve(one,"ONEXPLAYER F1 ES","ONEXPLAYER F1",intel).resolved);
    assert(!resolve(one,"ONEXPLAYER APEX AIR ES","ONEXPLAYER APEX AIR",amd).resolved);
    assert(!resolve(one,"ONEXPLAYER APEX AIR ES","ONEXPLAYER 3",intel).resolved);
    assert(!resolve("AOKZOE","AOKZOE A1X","AOKZOE A1 PRO",amd).resolved);
    assert(!resolve("AOKZOE","AOKZOE A1XX","AOKZOE A1XX",amd).resolved);
    assert(!resolve("NON-AOKZOE","AOKZOE A1X","AOKZOE A1X",amd).resolved);
    assert(resolve("AOKZOE","AOKZOE A1X","AOKZOE A1X",amd).deviceClass=="HandheldCompanion.Devices.AOKZOEA1X");
    assert(resolve(one,"ONEXPLAYER F1PRO","ONEXPLAYER F1PRO",amd).deviceClass=="HandheldCompanion.Devices.OneXPlayerOneXFlyF1Pro");
    assert(resolve(one,"ONEXPLAYER APEX AIR","ONEXPLAYER APEX AIR",intel).deviceClass=="YeManCC.SourceDevices.OneXPlayerApexAir");
    std::cout<<"PASS keyboard variants and rejections, factory identity, light and motion isolation\n";
}
""")
