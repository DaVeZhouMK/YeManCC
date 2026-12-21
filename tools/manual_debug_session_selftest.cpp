// Run from an isolated, writable test directory. No product process or hardware needed.
// Uses the same pipe, ACL, worker and command handlers as main.cpp. The confirmation
// decision and outer WebView transport are supplied by this test only.
#include "manual_debug_session.h"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <optional>
#include <stdexcept>
using json=nlohmann::json;
namespace fs=std::filesystem;
#define APP_VER_STR "test-1"
namespace ymcc::buildidentity { const char* marker(){return "fixture";} }
static std::mutex g_updateProgressMtx;
static json g_updateProgress={{"phase","downloading"},{"percent",17},{"secret","not for delivery"}};
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> g_webviewGeneration{1},g_sharedPowerSuspendSerial{1};
static struct MockView{bool Get()const{return true;}}g_view;
static std::wstring testRoot;
static std::wstring yemancc_data_dir(){return testRoot;}
static json response;
static int answer=IDNO,dialogs=0;
static bool suspendInPrompt=false,delivery=true;
static bool ipc_post_json(int,const json& out,const std::string& ={}){response=out;return delivery;}
static std::wstring promptDetail;
static int decide(HWND,LPCWSTR text,LPCWSTR,unsigned flags){
    promptDetail=text;
    if(!(flags&MB_DEFBUTTON2)||!(flags&MB_ICONWARNING))throw std::runtime_error("unsafe confirmation");
    ++dialogs;if(suspendInPrompt)++g_sharedPowerSuspendSerial;
    return answer;
}
// Deliberately omit manual_debug_wake_windows.inc. No Windows plan or alarm
// can be touched by this fixture, even when a live session is tested on a PC.
namespace ymcc::manualdebug {
struct WakePlatform {
    static inline int scheme=1,writes=0,applies=0;
    static inline DWORD ac=0,dc=2;
    static inline bool allowed=true,ready=true,failDC=false,unsupported=false,busy=false;
    static inline ULONGLONG tick=500000000;
    static bool writable(){return ready;}
    static int active(){return scheme;}
    static bool policyAllows(){return allowed;}
    static bool read(bool plugged,DWORD& out){out=plugged?ac:dc;return true;}
    static bool write(bool plugged,DWORD value){
        if(!ready||(!plugged&&failDC))return false;
        (plugged?ac:dc)=value;++writes;return true;
    }
    static bool apply(){++applies;return scheme==1;}
    static ULONGLONG now(){return tick;}
    void cancel() noexcept {busy=false;}
    bool arm(ULONGLONG){return busy=!unsupported;}
    bool pending() const {return busy;}
};
}
#define MessageBoxW decide
#define IsWindowVisible(h) TRUE
#define IsIconic(h) FALSE
#define PostMessageW(h,m,w,l) TRUE
#include "manual_debug_ui.inc"
#undef MessageBoxW
#undef IsWindowVisible
#undef IsIconic
#undef PostMessageW
using namespace ymcc::manualdebug;
static int checked=0;
static void require(bool ok,const char* label){
    if(!ok)throw std::runtime_error(label);
    ++checked;
}
static auto endpoint(){return L"\\\\.\\pipe\\YeManCC.Debug.v1."+std::to_wstring(GetCurrentProcessId());}
static HANDLE client(){
    auto path=endpoint();
    for(int n=0;n<100;++n){
        HANDLE h=CreateFileW(path.c_str(),GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,SECURITY_SQOS_PRESENT|SECURITY_IDENTIFICATION,nullptr);
        if(h!=INVALID_HANDLE_VALUE)return h;
        if(GetLastError()!=ERROR_PIPE_BUSY)break;
        Sleep(4);
    }
    return INVALID_HANDLE_VALUE;
}
static void off(){
    require(!authority.active(),"still active");
    for(int i=0;i<100;++i){
        if(!WaitNamedPipeW(endpoint().c_str(),5)&&GetLastError()==ERROR_FILE_NOT_FOUND)return;
        Sleep(5);
    }
    throw std::runtime_error("pipe survived revoke");
}
static json call(json req){
    Handle c(client());require(!!c,"client connect");
    DWORD mode=PIPE_READMODE_MESSAGE;
    require(!!SetNamedPipeHandleState(c.h,&mode,nullptr,nullptr),"message mode");
    std::string wire=req.dump();DWORD n=0;
    require(!!WriteFile(c.h,wire.data(),(DWORD)wire.size(),&n,nullptr),"request");
    char buffer[65536];
    require(!!ReadFile(c.h,buffer,sizeof(buffer),&n,nullptr),"response");
    DWORD ack=0;WriteFile(c.h,"+",1,&ack,nullptr);
    return json::parse(buffer,buffer+n);
}
static void ui(const std::string& action,json args=json::object()){
    json resp={{"id",11}};
    response=nullptr;
    control("debugSession."+action,args,resp,g_webviewGeneration.load());
}
static void wakePrompt(){
    ui("wakeEnable");
    require(pending&&pending->wake&&!wakeStatus().at("enabled").get<bool>(),"wake before confirmation");
    confirm(g_hwnd);
}
static void checkWake(){
    using P=WakePlatform;
    const auto key=authority.active()->key;
    const auto request=[&](const char* op,int delay=120){
        return call({{"key",key},{"op",op},{"seconds",delay}});
    };
    require(P::writes==0&&request("wake")["error"]=="wake-disabled","default gate");
    require(request("wakeEnable")["error"]=="denied","pipe escalated");
    require(request("sleepcheck")["error"]=="wake-disabled","no gate preflight");
    answer=IDNO;wakePrompt();require(!P::writes&&response["result"]["reason"]=="cancelled","cancel wake");
    answer=IDYES;
    suspendInPrompt=true;wakePrompt();suspendInPrompt=false;
    require(!P::writes&&!wakeStatus()["enabled"].get<bool>(),"stale wake prompt");
    P::scheme=0;wakePrompt();require(!P::writes&&response["result"]["reason"]=="wake-plan","wrong scheme");
    P::scheme=1;P::allowed=false;wakePrompt();require(!P::writes&&response["result"]["reason"]=="wake-policy","policy");
    P::allowed=true;P::failDC=true;wakePrompt();
    require(P::ac==0&&P::dc==2&&!P::busy&&response["result"]["reason"]=="wake-write","partial rollback");
    P::failDC=false;wakePrompt();
    require(P::ac==1&&P::dc==1&&wakeStatus()["enabled"]==true&&!P::busy,"manual wake enable");
    require(request("sleepcheck")["error"]=="wake-not-ready","unarmed gate");
    require(request("wake",29)["error"]=="wake-delay"&&request("wake",3601)["error"]=="wake-delay","bad delays");
    P::unsupported=true;require(request("wake")["error"]=="wake-unsupported"&&!P::busy,"unsupported");
    P::unsupported=false;
    require(request("wake")["wake"]["ready"]==true&&P::busy,"arm");
    require(request("wake")["error"]=="wake-already-armed","replace timer");
    require(request("sleepcheck")["ok"]==true&&request("sleep")["error"]=="denied","admission is read only");
    P::scheme=0;require(request("sleepcheck")["error"]=="wake-not-ready","scheme drift");P::scheme=1;
    P::dc=0;require(request("sleepcheck")["error"]=="wake-not-ready","DC drift");P::dc=1;
    P::ready=false;require(request("sleepcheck")["error"]=="wake-not-ready","power race");P::ready=true;
    ++g_sharedPowerSuspendSerial;require(request("sleepcheck")["error"]=="wake-not-ready"&&P::busy,"reused suspended alarm");
    require(request("cancelwake")["ok"]==true&&!P::busy,"cancel alarm");
    ui("armWake");require(P::busy&&wakeStatus()["seconds"]==120,"ui timer");
    P::tick+=1100000000;require(request("sleepcheck")["error"]=="wake-not-ready","too little time");
    P::tick+=100000000;require(!wakeStatus()["armed"].get<bool>()&&!P::busy,"expired timer");
    ui("armWake");ui("wakeDisable");
    require(!P::busy&&P::ac==0&&P::dc==2&&authority.active(),"restore baseline");
    delivery=false;wakePrompt();delivery=true;
    require(P::ac==0&&P::dc==2&&!wakeStatus()["enabled"].get<bool>(),"lost wake reply");
    wakePrompt();ui("armWake");P::ready=false;ui("wakeDisable");
    require(!P::busy&&wakeStatus()["restorePending"]==true,"failed rollback not visible");
    P::ready=true;ui("wakeDisable");require(P::ac==0&&P::dc==2&&wakeStatus()["restorePending"]==false,"rollback retry");
    wakePrompt();const auto applyBefore=P::applies;P::scheme=0;ui("wakeDisable");
    require(P::applies==applyBefore&&P::dc==2&&P::ac==0,"activated inactive plan");P::scheme=1;
    wakePrompt();P::dc=0;ui("wakeDisable");require(P::dc==0,"external setting clobbered");P::dc=2;
    // Simulate a process disappearing after its plan changes. A different gate
    // must restore the original values without opening the adaptation permission.
    {
        WakeGate interrupted;
        interrupted.init(testRoot);
        require(!interrupted.enable()&&P::ac==1&&P::dc==1,"could not simulate interruption");
    }
    P::ready=false;wakeGate.init(testRoot);
    require(wakeStatus()["restorePending"]==true&&!wakeStatus()["enabled"].get<bool>(),"unsafe startup recovery");
    P::ready=true;wakeGate.init(testRoot);
    require(P::ac==0&&P::dc==2&&wakeStatus()["restorePending"]==false,"recovery from interruption");
    wakePrompt();ui("armWake");
}
static void restart(){
    retire();off();
    initialized=stored=false;grants=GrantStore{};
    startup();
}
static void open(bool logs=true,bool messages=true,bool permanent=false){
    ui("open",{{"logs",logs},{"messages",messages},{"permanent",permanent}});
    require(pending.has_value()&&!authority.active(),"premature open");
    confirm(g_hwnd);
}
int wmain(int argc,wchar_t** argv){
    try {
        if(argc<2)return 2;
        const auto dir=fs::absolute(argv[1]);
        const std::wstring mode=argc>=3?argv[2]:L"";
        if(!fs::create_directory(dir)&&mode!=L"--resume"&&mode!=L"--revoked")return 2;
        testRoot=dir.wstring();
        startup();
        if(mode==L"--grant"||mode==L"--resume"||mode==L"--revoked"){
            if(mode==L"--revoked"){
                off();require(!stored&&!fs::exists(grants.path),"grant survived revoke");
                std::cout<<"PASS revoked after process restart"<<std::endl;
                return 0;
            }
            if(mode==L"--grant"){off();answer=IDYES;open(false,true,true);}
            require(authority.active()&&stored&&authority.active()->scope.permanent,"no persistent session");
            require(dialogs==(mode==L"--grant"?1:0),"unexpected prompt");
            if(mode==L"--grant")std::cout<<"P:"<<authority.active()->pairing<<std::endl;
            else std::cout<<"resumed"<<std::endl;
            std::string action;std::getline(std::cin,action);
            if(mode==L"--resume"){require(action=="revoke","expected revoke");ui("close");}
            else{require(action=="exit","expected exit");retire();}
            off();
            return 0;
        }
        require(!stored&&!fs::exists(grants.path),"created a grant at startup");
        const auto log=dir/L"model-adaptation.log";
        std::ofstream(log,std::ios::binary)<<std::string(20000,'A');
        off();
        confirm(g_hwnd);
        require(dialogs==0,"unsolicited confirmation");
        ui("open",{{"permanent",true},{"enabled",true},{"logs",true},{"messages",true}});
        require(!pending&&response.contains("error"),"remembered activation accepted");
        off();
        open();off();require(dialogs==1&&response["result"]["reason"]=="cancelled","cancel");
        open(true,true,true);off();
        require(!stored&&!fs::exists(grants.path)&&promptDetail.find(L"永久授权")!=std::wstring::npos,"permanent cancel");
        answer=IDYES;suspendInPrompt=true;open(true,true,true);off();suspendInPrompt=false;
        ui("open",{{"logs",true},{"messages",true},{"permanent",true}});
        retire();confirm(g_hwnd);off();
        delivery=false;open(true,true,true);off();delivery=true;
        require(!stored&&!fs::exists(grants.path),"activation survived failed delivery");
        open(true,false,true);
        require(authority.active()&&stored&&fs::exists(grants.path),"permanent grant");
        const auto longCode=authority.active()->pairing;
        require(authority.active()->key!=longCode&&state().dump().find(longCode)==std::string::npos,"long key exposed");
        {
            std::ifstream in(fs::path(grants.path),std::ios::binary);
            std::string encrypted((std::istreambuf_iterator<char>(in)),{});
            require(encrypted.size()>38&&encrypted.find(longCode)==std::string::npos,"plaintext on disk");
        }
        checkWake();
        const auto prompts=dialogs;
        restart();
        require(!WakePlatform::busy&&WakePlatform::ac==0&&WakePlatform::dc==2&&wakeStatus()["enabled"]==false,"permanent pairing restored wake");
        require(dialogs==prompts&&stored&&authority.active()&&authority.active()->pairing==longCode,"restore failed");
        require(authority.active()->scope.logs&&!authority.active()->scope.messages,"scope changed");
        require(!call({{"op","status"},{"key",longCode}})["ok"].get<bool>(),"accepted raw master key");
        {
            Handle locked(CreateFileW(grants.path.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr));
            require(!!locked,"cannot hold grant");
            ui("close");off();
            require(stored&&response["result"]["needsRevoke"]==true,"revoke failure silently ignored");
        }
        restart();off();
        require(stored&&state()["needsRevoke"]==true,"blocked revoke reopened");
        ui("close");off();restart();off();
        require(!stored&&!fs::exists(grants.path),"revoke not durable");
        open(false,false,true);
        require(authority.active()&&authority.active()->pairing!=longCode,"permanent pairing not rotated");
        retire();off();
        {
            std::fstream changed(fs::path(grants.path),std::ios::in|std::ios::out|std::ios::binary);
            changed.seekp(5);changed.put(char(77));
        }
        restart();off();
        require(stored&&state()["needsRevoke"]==true,"invalid grant not flagged");
        ui("close");off();
        require(!stored,"invalid grant not removed");
        open();restart();off();require(!stored,"ordinary grant persisted");
        open(false,false);
        require(!!authority.active(),"opening denied");
        const auto old=authority.active()->key;
        require(!call({{"op","status"},{"key","wrong"}})["ok"].get<bool>(),"bad key");
        require(!call({{"op","message"},{"key",old},{"text","test"}})["ok"].get<bool>(),"scope bypass");
        require(!call({{"op","log"},{"key",old},{"name","model-adaptation"}})["ok"].get<bool>(),"log bypass");
        require(!call({{"op","shell"},{"key",old}})["ok"].get<bool>(),"exec bypass");
        ui("close");off();
        open();require(!!authority.active(),"reopen");
        const auto key=authority.active()->key;
        require(key!=old&&!call({{"op","status"},{"key",old}})["ok"].get<bool>(),"old key");
        const auto status=call({{"op","status"},{"key",key}});
        require(!status.contains("remainingMs")&&status.at("permanent")==false,"unexpected time limit");
        require(status.at("version")=="test-1"&&status.at("update").at("percent")==17&&!status.at("update").contains("secret"),"snapshot");
        require(!call({{"op","log"},{"name","..\\private"},{"key",key}})["ok"].get<bool>(),"path escape");
        auto tail=call({{"op","log"},{"key",key},{"name","model-adaptation"}});
        require(tail.at("dataBase64").get<std::string>().size()==21848&&tail.at("next")==20000,"tail");
        std::ofstream(log,std::ios::app|std::ios::binary)<<"XYZ";
        json more={{"op","log"},{"key",key},{"name","model-adaptation"},{"offset",tail.at("next")},{"fileId",tail.at("fileId")}};
        require(call(more)["dataBase64"]=="WFla","delta");
        std::ofstream(log,std::ios::trunc)<<"short";
        require(call(more)["error"]=="log-changed","truncation");
        for(auto high:{"gyro-motion-samples","virtual-gamepad-samples","tdp-detail"}){
            std::ofstream(dir/(std::string(high)+".log"),std::ios::binary)<<"sample";
            require(call({{"op","log"},{"key",key},{"name",high}})["dataBase64"]=="c2FtcGxl","sample log");
        }
        std::ofstream(dir/L"unrelated.txt")<<"private";
        fs::create_hard_link(dir/L"unrelated.txt",dir/L"focus-trace.log");
        require(call({{"op","log"},{"key",key},{"name","focus-trace"}})["error"]=="unsafe-log","hardlink");
        call({{"op","message"},{"key",key},{"text","check-A"}});
        ui("reply",{{"message","stale"},{"text","stale"}});
        require(response.contains("error"),"stale reply");
        ui("reply",{{"message","check-A"},{"text","收到"}});
        require(call({{"op","message"},{"key",key}})["reply"]=="收到","response");
        ui("state");require(response.dump().find(key)==std::string::npos,"credential in view");
        if(argc>=3){
            // Hand the disposable test credential to the parent over redirected stdout only.
            std::cout<<GetCurrentProcessId()<<":"<<key<<std::endl;
            std::string token;std::getline(std::cin,token);
            require(token=="mock-wake","expected mock wake handshake");
            wakePrompt();require(wakeStatus()["enabled"]==true,"mock consent");
            std::cout<<"mock-ready"<<std::endl;
            std::getline(std::cin,token);
            require(token=="complete"&&!WakePlatform::busy,"client failed");
        }
        {
            Handle stall(client());require(!!stall,"stalled connect");
            Sleep(20);retire();off();
        }
        confirm(g_hwnd);off();
        std::cout<<"PASS manual debug checks "<<checked<<std::endl;
        return 0;
    }catch(const std::exception& ex){retire();std::cerr<<"FAILED "<<ex.what()<<std::endl;return 1;}
}
