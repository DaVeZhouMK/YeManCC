// Included immediately before ipc_dispatch. Only main WebView and main window
// thread can request grants. No pipe operation can grant or extend a session.
#include "manual_debug_wake.h"
namespace ymcc::manualdebug {
inline constexpr UINT confirmMessage=WM_APP+838;
struct Pending {
    Options scope;
    unsigned long long generation,suspend;
    int id;
    bool showing=false,retired=false,wake=false,study=false,acOnly=false;
};
static std::optional<Pending> pending;
static Authority authority;
static GrantStore grants;
static std::shared_ptr<SleepStudyChannel> makeStudy(std::weak_ptr<Session>,std::shared_ptr<std::atomic<bool>>);
static std::shared_ptr<std::atomic<bool>> studyLive;
static UINT_PTR studyTimer=0;
// One UI timer, not a wake timer. Only the granting window may own or
// release it. Wire requests neither create nor extend this permission.
static UINT_PTR acGrantTimer=0;
static ULONGLONG acGrantStart=0;
static void endWakeGrant() noexcept {
    if(acGrantTimer)KillTimer(nullptr,acGrantTimer);
    acGrantTimer=0;
    wakeGate.close();
}
static void CALLBACK expireAcGrant(HWND,UINT,UINT_PTR timer,DWORD){
    if(timer&&timer==acGrantTimer&&GetTickCount64()-acGrantStart>=WakeGate::acWindowDuration())
        endWakeGrant();
}
static ULONGLONG studyStarted=0;
static constexpr UINT studyDuration=15*60*1000;
static void revokeStudy() noexcept {
    if(studyLive)studyLive->store(false);
    studyLive.reset();
    if(studyTimer)KillTimer(nullptr,studyTimer);
    studyTimer=0;
    if(auto s=authority.active())std::atomic_exchange(&s->study,std::shared_ptr<SleepStudyChannel>{});
}
static void CALLBACK expireStudy(HWND,UINT,UINT_PTR timer,DWORD){
    if(timer&&timer==studyTimer&&GetTickCount64()-studyStarted>=studyDuration)revokeStudy();
}
static bool initialized=false,stored=false;
static void cancelPrompt() noexcept {
    if(pending)pending->retired=true;
}
static void retire() noexcept {
    cancelPrompt();
    revokeStudy();
    authority.revoke();
    endWakeGrant();
}
static Json runtime(){
    Json result={{"version",APP_VER_STR},{"nativeBuild",ymcc::buildidentity::marker()},
        {"tickMs",GetTickCount64()},{"update",nullptr}};
    // Read the in-memory update view only. Never initiate, resume or approve an update.
    std::unique_lock<std::mutex> lock(g_updateProgressMtx,std::try_to_lock);
    if(lock&&g_updateProgress.is_object()){
        for(auto k:{"phase","stage","percent","version","operationId"}){
            auto it=g_updateProgress.find(k);
            if(it!=g_updateProgress.end()&&(it->is_number()||(it->is_string()&&it->get_ref<const std::string&>().size()<=128)))
                result["update"][k]=*it;
        }
    }
    return result;
}
// A failed load or deletion must stay visible and revocable, even with no listener.
static void closeAccess() noexcept {
    retire();
    if(stored){
        try{stored=!grants.forget();}catch(...){stored=true;}
    }
}
static void startup() noexcept {
    if(initialized)return;
    initialized=true;
    stored=true;
    std::string secret;
    try{
        const auto root=yemancc_data_dir();
        Options opt;
        wakeGate.init(root);
        if(!grants.init(root))return;
        const auto status=grants.load(opt,secret);
        stored=status!=GrantStore::Result::absent;
        if(status==GrantStore::Result::valid&&!g_exitRequested.load())
            authority.start(opt,opt.logs?root:std::wstring{},runtime,secret);
    }catch(...){retire();}
    if(!secret.empty())SecureZeroMemory(secret.data(),secret.size());
}
static Json state(){
    auto s=authority.active();
    if(!s)return {{"enabled",false},{"needsRevoke",stored},{"wake",wakeStatus()}};
    std::lock_guard<std::mutex> lock(s->inbox);
    return {{"enabled",true},{"study",bool(std::atomic_load(&s->study))},{"wake",wakeStatus()},{"permanent",s->scope.permanent},{"logs",s->scope.logs},{"messages",s->scope.messages},
        {"requests",s->count.load()},{"message",s->lastMessage},{"reply",s->reply}};
}
static bool copyKey(HWND owner,const Session& s){
    // The key never appears in WebView responses, IPC telemetry, settings, or logs.
    std::wstring value=s.scope.permanent?L"P":std::to_wstring(GetCurrentProcessId());
    value+=L":";value.append(s.pairing.begin(),s.pairing.end());
    const size_t size=(value.size()+1)*sizeof(wchar_t);
    HGLOBAL data=GlobalAlloc(GMEM_MOVEABLE,size);
    if(!data){SecureZeroMemory(value.data(),size-sizeof(wchar_t));return false;}
    void* mem=GlobalLock(data);
    if(!mem){SecureZeroMemory(value.data(),size-sizeof(wchar_t));GlobalFree(data);return false;}
    memcpy(mem,value.c_str(),size);GlobalUnlock(data);
    SecureZeroMemory(value.data(),size-sizeof(wchar_t));
    bool sent=false;
    if(OpenClipboard(owner)){
        if(s.live()&&EmptyClipboard()){
            // Ask Windows not to retain this secret in clipboard history / cloud sync.
            const UINT exclude=RegisterClipboardFormatW(L"ExcludeClipboardContentFromMonitorProcessing");
            HGLOBAL tag=GlobalAlloc(GMEM_MOVEABLE|GMEM_ZEROINIT,sizeof(DWORD));
            if(exclude&&tag&&SetClipboardData(exclude,tag))
                sent=SetClipboardData(CF_UNICODETEXT,data)!=nullptr;
            else if(tag)GlobalFree(tag);
        }
        CloseClipboard();
    }
    if(!sent)GlobalFree(data);
    return sent;
}
static void confirm(HWND owner){
    if(!pending||pending->showing||owner!=g_hwnd)return;
    pending->showing=true;
    const auto request=*pending;
    const auto current=[&](){
        return !pending->retired&&owner==g_hwnd&&IsWindowVisible(owner)&&!IsIconic(owner)&&
            !g_exitRequested.load()&&g_view.Get()&&g_webviewGeneration.load()==request.generation&&
            g_sharedPowerSuspendSerial.load()==request.suspend;
    };
    bool granted=false;
    try{
        if(request.study){
            const auto s=authority.active();
            const auto valid=[&]{return s&&current()&&s==authority.active()&&!std::atomic_load(&s->study);};
            const bool approved=valid()&&MessageBoxW(owner,
                L"允许持有配对码的本机工具在 15 分钟内修改睡眠模式、蓝牙、游戏暂停和三项重试设置？"
                L"\n关闭授权或到期后尝试恢复，若处于待机或恢复失败将在下次启动重试。此权限不能直接发起睡眠。",
                L"高风险 · 临时调试睡眠设置",MB_YESNO|MB_ICONWARNING|MB_DEFBUTTON2|MB_APPLMODAL)==IDYES;
            if(approved&&valid()){
                revokeStudy();
                studyLive=std::make_shared<std::atomic<bool>>(false);
                auto channel=makeStudy(s,studyLive);
                studyStarted=GetTickCount64();
                if(channel&&valid()&&(studyTimer=SetTimer(nullptr,0,studyDuration,expireStudy))!=0){
                    std::atomic_store(&s->study,channel);
                    granted=true;
                }else revokeStudy();
            }
            auto result=state();
            if(!granted)result["reason"]=approved?"unavailable":"cancelled";
            if(!current()||!ipc_post_json(0,{{"id",request.id},{"result",std::move(result)}},"debugSession.studyEnable")){
                if(granted)revokeStudy();
            }else if(granted&&studyLive)studyLive->store(true);
            pending.reset();
            return;
        }
        if(request.wake){
            const auto session=authority.active();
            const auto valid=[&](){return session&&current()&&session==authority.active();};
            const auto result=valid()?MessageBoxW(owner,
                request.acOnly?
                L"允许在接下来的 15 分钟内进行插电睡眠适配？\n\n临时允许野蛮电源计划使用交流唤醒定时器，其他程序也可能唤醒设备。不修改电池供电设置。"
                L"\n持有配对码的工具可安排一次定时唤醒。不会自动进入睡眠，硬件也可能无法按时唤醒。"
                L"\n拔电后检查不通过。到期、关闭开关、关闭调试接口或退出时取消定时并尝试恢复原值。":
                L"允许本次运行进行睡眠适配？\n\n将临时允许野蛮电源计划在插电和电池供电时使用唤醒定时器，其他程序也可能唤醒设备。"
                L"\n持有配对码的工具可安排一次定时唤醒。不会自动进入睡眠，硬件也可能无法按时唤醒。"
                L"\n关闭本开关、关闭调试接口或退出程序时取消定时并恢复原值。重启后需重新授权。",
                L"高风险 · 唤醒与睡眠适配",MB_YESNO|MB_ICONWARNING|MB_DEFBUTTON2|MB_APPLMODAL):IDNO;
            const char* reason=(result==IDYES&&valid())?wakeGate.enable(request.acOnly):"cancelled";
            if(!reason&&request.acOnly){
                if(acGrantTimer)KillTimer(nullptr,acGrantTimer);
                acGrantStart=GetTickCount64();
                acGrantTimer=SetTimer(nullptr,0,WakeGate::acWindowDuration(),expireAcGrant);
                if(!acGrantTimer){endWakeGrant();reason="wake-window";}
            }
            if(!reason&&!valid()){endWakeGrant();reason="cancelled";}
            auto reply=state();
            if(reason)reply["reason"]=reason;
            if(g_webviewGeneration.load()!=request.generation||
               !ipc_post_json(0,{{"id",request.id},{"result",std::move(reply)}},"debugSession.wakeEnable")){
                if(!reason)endWakeGrant();
            }
            pending.reset();
            return;
        }
        const auto opt=request.scope;
        std::wstring detail=L"高风险操作。仅在信任调试人员和当前远程连接时允许。\n\n"
            L"持有配对码的本机程序可以在后台读取 YMCC 运行状态及更新进度。";
        if(opt.logs)detail+=L"\n允许读取指定诊断日志，可能包含设备标识、路径和游戏信息。";
        if(opt.messages)detail+=L"\n允许与调试人员交换文字消息。";
        detail+=opt.permanent?
            L"\n\n永久授权：重启 YMCC 或电脑后自动恢复，原配对码仍有效，直到你手动关闭并撤销授权。":
            L"\n\n仅本次运行有效，不限时。退出 YMCC 或手动关闭后配对码失效。";
        detail+=L"\n远程软件可能同步剪贴板，请妥善保管配对码。\n是否开启调试接口？";
        const int choice=current()?MessageBoxW(owner,detail.c_str(),L"高风险 · 授权调试接口",
            MB_YESNO|MB_ICONWARNING|MB_DEFBUTTON2|MB_APPLMODAL):IDNO;
        const bool approved=choice==IDYES&&current();
        if(approved){
            granted=authority.start(opt,opt.logs?yemancc_data_dir():std::wstring{},runtime);
            if(granted&&opt.permanent){
                auto session=authority.active();
                stored=true;
                if(!session||!grants.save(*session)){
                    retire();
                    stored=GetFileAttributesW(grants.path.c_str())!=INVALID_FILE_ATTRIBUTES||GetLastError()!=ERROR_FILE_NOT_FOUND;
                    granted=false;
                }
            }
            if(granted&&!current()){closeAccess();granted=false;}
        }
        auto result=state();
        if(!granted)result["reason"]=approved?"unavailable":"cancelled";
        if(g_webviewGeneration.load()!=request.generation||
            !ipc_post_json(0,{{"id",request.id},{"result",std::move(result)}},"debugSession.open")){
            if(granted)closeAccess();
        }
    }catch(...){
        if(request.study)revokeStudy();else if(request.wake)endWakeGrant();else closeAccess();
        if(request.generation==g_webviewGeneration.load())
            ipc_post_json(0,{{"id",request.id},{"error","debug-session-unavailable"}});
    }
    pending.reset();
}
static void control(const std::string& cmd,const Json& args,Json& resp,unsigned long long generation){
    if(cmd=="debugSession.close")closeAccess();
    else if(cmd=="debugSession.studyDisable"){
        cancelPrompt();revokeStudy();
    }else if(cmd=="debugSession.studyEnable"){
        auto s=authority.active();
        if(s&&!pending&&args.empty()&&!std::atomic_load(&s->study)&&
           g_hwnd&&IsWindowVisible(g_hwnd)&&!IsIconic(g_hwnd)&&!g_exitRequested.load()){
            pending=Pending{s->scope,generation,g_sharedPowerSuspendSerial.load(),resp.at("id").get<int>(),false,false,false,true};
            if(PostMessageW(g_hwnd,confirmMessage,0,0))return;
            pending.reset();
        }
        resp["error"]="study-unavailable";
    }else if(cmd=="debugSession.wakeDisable"){
        cancelPrompt();endWakeGrant();
    }else if(cmd=="debugSession.wakeEnable"){
        auto s=authority.active();
        const bool acOnly=args.is_object()&&args.size()==1&&args.contains("acOnly")&&args.at("acOnly")==true;
        if(s&&!pending&&(args.empty()||acOnly)&&!wakeStatus().value("enabled",false)&&
           g_hwnd&&IsWindowVisible(g_hwnd)&&!IsIconic(g_hwnd)&&!g_exitRequested.load()){
            pending=Pending{s->scope,generation,g_sharedPowerSuspendSerial.load(),resp.at("id").get<int>(),false,false,true,false,acOnly};
            if(PostMessageW(g_hwnd,confirmMessage,0,0))return;
            pending.reset();
        }
        resp["error"]="debug-wake-unavailable";
    }else if(cmd=="debugSession.armWake"||cmd=="debugSession.cancelWake"){
        if(!authority.active())resp["error"]="debug-session-unavailable";
        else{
            const auto reply=wakeRequest({{"op",cmd=="debugSession.armWake"?"wake":"cancelwake"},{"seconds",120}});
            resp["result"]=state();
            if(reply.contains("error"))resp["result"]["reason"]=reply.at("error");
            ipc_post_json(0,resp,cmd);return;
        }
    }else if(cmd=="debugSession.open"){
        Options opt{};
        if(initialized&&!stored&&!pending&&!authority.active()&&options(args,opt)&&g_hwnd&&IsWindowVisible(g_hwnd)&&!IsIconic(g_hwnd)&&!g_exitRequested.load()){
            pending=Pending{opt,generation,g_sharedPowerSuspendSerial.load(),resp.at("id").get<int>()};
            if(PostMessageW(g_hwnd,confirmMessage,0,0))return;
            pending.reset();
        }
        resp["error"]="debug-session-unavailable";
    }else if(cmd=="debugSession.copy"){
        auto s=authority.active();
        if(!s||!IsWindowVisible(g_hwnd)||!copyKey(g_hwnd,*s))resp["error"]="debug-copy-failed";
    }else if(cmd=="debugSession.reply"){
        auto s=authority.active();
        const auto text=args.value("text",std::string{});
        if(!s||!s->scope.messages||!safeMessage(text))resp["error"]="debug-reply-denied";
        else{
            std::lock_guard<std::mutex> lock(s->inbox);
            if(!s->live()||s->lastMessage.empty()||s->lastMessage!=args.value("message",std::string{}))
                resp["error"]="debug-message-changed";
            else s->reply=text;
        }
    }else if(cmd!="debugSession.state")resp["error"]="unknown-debug-action";
    if(!resp.contains("error"))resp["result"]=state();
    ipc_post_json(0,resp,cmd);
}
} // namespace ymcc::manualdebug
