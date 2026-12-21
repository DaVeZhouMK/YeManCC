"""Compile generated menu-preference.cpp with /std:c++20 /EHsc /Inative /Ideps/json ole32.lib."""
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
main = (root / 'native/main.cpp').read_text(encoding='utf-8')
ports = (root / 'tools/menu_brightness_level_selftest.cpp').read_text(encoding='utf-8')
writer = main.index('static bool nativeRememberDisplayPreference(const json& patch,')
handler = main.index('    ipc_on("game.menuLevel",')
code = ports[:ports.index('int main() {')] + r'''
#include <functional>
#include <optional>
#include "boot_mode_preferences.h"
using json=nlohmann::json;
static json settings;
static int commits;
static std::atomic<unsigned long long> g_webviewGeneration{1};
static std::atomic<bool> g_exitRequested{false};
namespace ymcc::desktophud { unsigned long long wallNow(){return 1000;} }
struct HardwareWriteLease {explicit HardwareWriteLease(const char*){}};
struct PowerPolicyWriteScope {
    explicit PowerPolicyWriteScope(const json&){}
    bool publicationCurrent()const{return allowed;}
};
static std::string W2U(const wchar_t*){std::abort();}
static bool ymSettingsWriteSection(const char* section,json prepared,
    const std::function<bool(json&,json&)>& prepare,const std::function<bool()>& current){
    auto next=settings;
    if(fault=="retire")allowed=false;
    if(fault=="supply")supply^=1;
    if(!prepare(prepared,next)||!current()||fault=="save")return false;
    next[section]=prepared;
    settings=next;
    ++commits;
    return true;
}
'''
code += main[writer:main.index('static const GUID YM_GUID_YEMAN_SCHEME =',writer)]
code += 'const GUID YM_GUID_YEMAN_SCHEME=plan, YM_GUID_VIDEO_SUBGROUP=group, YM_GUID_VIDEO_BRIGHTNESS=setting;'
code += r'''
int main(){
    ymcc::powerSource::setExternalReader(sample);
    std::function<json(const json&)> call;
    const auto ipc_on=[&](const char*,auto fn){call=fn;};
'''
code += main[handler:main.index('    ipc_on("radial.level"',handler)]
code += r'''
    std::string line;
    while(std::getline(std::cin,line)){
        const auto input=json::parse(line);
        const auto& args=input.at("args");
        if(args.at("action")!="display.brightness")return 2;
        allowed=planActive=true;
        supply=initial=input.at("side")=="ac"?1:0;
        commits=writes=activations=reads=0;
        level=input.at("level").get<ULONG>();
        fault=input.value("fault",std::string{});
        settings=input.at("settings");
        const auto result=call(args);
        std::cout<<json{{"result",result},{"settings",settings},{"level",level},
            {"commits",commits},{"writes",writes},{"activations",activations}}.dump()<<std::endl;
    }
}
'''
(Path(sys.argv[1]) / 'menu-preference.cpp').write_text(code, encoding='utf-8')

