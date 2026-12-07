// The generated include contains the three customTouch IPC closures verbatim.
// Only the external power, editor, and settings ports below are simulated.
#include <atomic>
#include <cassert>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <json.hpp>

using json=nlohmann::json;
static unsigned revision=12, writes=0, applies=0, events=0;
static bool retireBefore=false, retireAfter=false;
static json durable={{"positions",json::object()},{"template","old"}};

struct PowerWriteAdmissionRejected:std::runtime_error{using runtime_error::runtime_error;};
struct PowerPolicyWriteScope {
    unsigned original;
    explicit PowerPolicyWriteScope(const json& args):original(args.at("powerPublicationRevision").get<unsigned>()){
        if(!publicationCurrent()||args.at("powerScope")!=json::array({7u,2u,11u}))throw PowerWriteAdmissionRejected("stale");
    }
    bool publicationCurrent()const{return original==revision;}
};
namespace ymcc {
namespace sleeppower{struct SharedPowerV1{};}
namespace keyfeedback{bool matchesPower(const json&,const sleeppower::SharedPowerV1&){return false;}}
namespace screenpads{struct Profile{int load(){return 0;}} activeProfile;int getConfig(){return 0;}void configure(int,int,bool){}void refresh(){}}
namespace customtouch{
struct Editing{bool value=false;bool load(){return value;}} editing;
unsigned editorTicket=0;
json config=durable;
json defaults(){return {{"positions",json::object()},{"template","old"}};}
bool parse(const json& input,const json&,json& out){out=input;return true;}
bool configure(const json& next){++applies;config=next;return true;}
json state(){return {{"ok",true},{"config",config},{"editing",editing.load()}};}
void setEditorTheme(const std::string&){}
bool begin(const sleeppower::SharedPowerV1*,const std::function<bool()>& current){if(!current())return false;editing.value=true;++editorTicket;return true;}
bool finish(bool){editing.value=false;return true;}
std::function<bool(const json&,const json&,const std::function<bool()>&)> save=
    [](const json& next,const json& expected,const std::function<bool()>& current){
        if(retireBefore)++revision;
        if(!current()||expected!=durable)return false;
        durable=next;++writes;
        if(retireAfter)++revision;
        return true;
    };
}}
static struct Flag{bool load(std::memory_order)const{return false;}} g_keyFeedbackSoundEnabled;
static std::string g_keyFeedbackDocument;
static bool keyFeedbackPresentationMatches(const json&){return false;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return false;}
static json ymSettingsSection(std::string_view section){return section=="customTouch"?durable:json::object();}
static std::map<std::string,std::function<json(const json&)>> handlers;
static void ipc_on(const char* name,std::function<json(const json&)> fn){handlers.emplace(name,std::move(fn));}
static void ipc_emit(const char*,const json&){++events;}
static void registerHandlers(){
#include "custom-touch-ipc.inc"
}

int main(){
    registerHandlers();
    auto& set=handlers.at("customTouch.set");auto& get=handlers.at("customTouch.get");auto& edit=handlers.at("customTouch.edit");
    json next=durable;next["template"]="new";
    json request={{"config",next},{"expected",durable}};
    const auto retired=[](const json& result){return result.at("reason")=="custom-touch-power-superseded";};
    assert(retired(set(request))&&writes==0&&applies==0);
    const auto stamp=[&]{return json{{"powerScope",json::array({7u,2u,11u})},{"powerPublicationRevision",revision}};};
    request.update(stamp());
    retireBefore=true;const auto before=set(request);retireBefore=false;
    assert(retired(before)&&before.at("settingsSaved")==false&&writes==0&&applies==0&&events==0);
    request.update(stamp());
    retireAfter=true;const auto after=set(request);retireAfter=false;
    assert(retired(after)&&after.at("settingsSaved")==true&&writes==1&&durable==next&&applies==0&&events==0);
    assert(retired(get(request))&&applies==0);
    assert(get(json::object()).at("config")!=next&&applies==0);
    assert(get(stamp()).at("config")==next&&applies==1&&writes==1&&events==0);
    json begin=stamp();begin["action"]="begin";++revision;
    assert(retired(edit(begin))&&!ymcc::customtouch::editing.load());
    begin.update(stamp());const auto opened=edit(begin);
    assert(opened.at("editing")==true);
    const unsigned ticket=ymcc::customtouch::editorTicket;
    ++revision;
    assert(edit({{"action","cancel"},{"editorTicket",ticket-1}}).at("editing")==true);
    assert(edit({{"action","cancel"},{"editorTicket",ticket}}).at("editing")==false);
    std::cout<<"CUSTOM_TOUCH_IPC_POWER_OK checks=10 ports=memory\n";
}
