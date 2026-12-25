#pragma once
// Only the main document can request these actions. No periodic scans or credentials.
namespace gameMenuTools {
using namespace winrt::Windows::Devices::Radios;
using namespace winrt::Windows::Devices::Enumeration;
using namespace winrt::Windows::Devices::WiFi;
using namespace winrt::Windows::Networking::Connectivity;
static std::timed_mutex wirelessLock, wifiLock;
static json fail(const char* error){return {{"ok",false},{"error",error}};}
static json launch(const wchar_t* uri){
    const auto code=reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr,L"open",uri,nullptr,nullptr,SW_SHOWNORMAL));
    return code>32?json{{"ok",true}}:fail("无法打开系统页面");
}
template<class Op> static auto waitFor(Op op,bool* restoreCanceled=nullptr) {
    using winrt::Windows::Foundation::AsyncStatus;
    const auto status=op.wait_for(std::chrono::seconds(8));
    if(status!=AsyncStatus::Completed){
        op.Cancel();
        // Cancellation requested is not cancellation confirmed. Never replay a
        // still-running, denied or failed write. Only sleep restore opts in.
        if(restoreCanceled&&status==AsyncStatus::Started)
            *restoreCanceled=op.Status()==AsyncStatus::Canceled;
        throw std::runtime_error("device operation unavailable");
    }
    return op.GetResults();
}
static bool foreground(const json& a){
    DWORD pid=0;GetWindowThreadProcessId(GetForegroundWindow(),&pid);
    if(!pid||pid==GetCurrentProcessId()||pid!=a.value("pid",0u))return false;
    const auto birth=ymcc::lightforeground::processCreated(pid);
    return birth && std::to_string(birth)==a.value("processCreated",std::string{});
}
static json sendCapture(const json& a,bool screenshot){
    const WORD key=screenshot?VK_SNAPSHOT:'R';
    for(int vk:{VK_LWIN,VK_RWIN,VK_CONTROL,VK_SHIFT,VK_MENU,int(key)})
        if(GetAsyncKeyState(vk)&0x8000)return fail("请先松开快捷键");
    INPUT keys[6]{};
    const WORD codes[]={VK_LWIN,VK_LMENU,key,key,VK_LMENU,VK_LWIN};
    for(int i=0;i<6;++i){
        keys[i].type=INPUT_KEYBOARD;keys[i].ki.wVk=codes[i];
        keys[i].ki.wScan=static_cast<WORD>(MapVirtualKeyW(codes[i],MAPVK_VK_TO_VSC));
        keys[i].ki.dwFlags=(i>=3?KEYEVENTF_KEYUP:0)|((codes[i]==VK_LWIN||codes[i]==VK_SNAPSHOT)?KEYEVENTF_EXTENDEDKEY:0);
    }
    if(!foreground(a))return fail("前台游戏已变化，已取消");
    const UINT sent=SendInput(6,keys,sizeof(INPUT));
    if(sent==6)return {{"ok",true}};
    if(sent>0){const UINT left=sent<3?sent:6-sent;SendInput(left,keys+6-left,sizeof(INPUT));}
    return fail("Game Bar 快捷键发送失败");
}
// Both entry points run on the HWND thread. The timer exists only for this
// request. It never retries SendInput, which would toggle recording twice.
static constexpr UINT_PTR captureTimerId=0x59434D31;
// Game Bar has no per-request acknowledgement here. Snapshot a writer before
// toggling and confirm only that same file, never the newest MP4 by mtime.
struct Clip {
    std::wstring path;
    FILETIME created{};
    bool known=false;
};
static std::wstring captureFolder(){
    PWSTR raw=nullptr;
    const auto hr=SHGetKnownFolderPath(FOLDERID_AppCaptures,KF_FLAG_DONT_VERIFY,nullptr,&raw);
    std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)> owned(raw,&CoTaskMemFree);
    return SUCCEEDED(hr)&&raw?raw:L"";
}
struct ClipHandle {
    HANDLE h;
    ~ClipHandle(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
};
static HANDLE openClip(const std::wstring& path,DWORD share){
    return CreateFileW(path.c_str(),GENERIC_READ,share|FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,
        OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
}
static Clip recordingWriter(const FILETIME* since=nullptr){
    const auto folder=captureFolder();
    if(folder.empty())return {};
    WIN32_FIND_DATAW info{};
    HANDLE search=FindFirstFileExW((folder+L"\\*.mp4").c_str(),FindExInfoBasic,&info,FindExSearchNameMatch,nullptr,0);
    if(search==INVALID_HANDLE_VALUE)return {L"",{},GetLastError()==ERROR_FILE_NOT_FOUND};
    struct End {HANDLE h;~End(){FindClose(h);}} end{search};
    Clip found{L"",{},true};
    FILETIME now{};GetSystemTimeAsFileTime(&now);
    const auto ticks=[](FILETIME t){return (uint64_t(t.dwHighDateTime)<<32)|t.dwLowDateTime;};
    do{
        if(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_OFFLINE))continue;
        if(since&&CompareFileTime(&info.ftCreationTime,since)<0)continue;
        if(ticks(info.ftCreationTime)+24ull*3600*10000000<ticks(now))continue;
        const auto path=folder+L"\\"+info.cFileName;
        ClipHandle closed{openClip(path,0)};
        if(closed.h!=INVALID_HANDLE_VALUE)continue;
        if(GetLastError()!=ERROR_SHARING_VIOLATION)return {};
        ClipHandle live{openClip(path,FILE_SHARE_WRITE)};
        unsigned char header[12]{};DWORD n=0;
        if(live.h==INVALID_HANDLE_VALUE||!ReadFile(live.h,header,sizeof(header),&n,nullptr)||
           n!=sizeof(header)||memcmp(header+4,"ftyp",4)!=0||!found.path.empty())return {};
        found={path,info.ftCreationTime,true};
    }while(FindNextFileW(search,&info));
    return GetLastError()==ERROR_NO_MORE_FILES?found:Clip{};
}
static bool finalizedClip(const Clip& clip){
    ClipHandle file{openClip(clip.path,0)};
    FILETIME created{};LARGE_INTEGER size{};
    if(file.h==INVALID_HANDLE_VALUE||!GetFileTime(file.h,&created,nullptr,nullptr)||
        CompareFileTime(&clip.created,&created)!=0||!GetFileSizeEx(file.h,&size))return false;
    // Skip payloads. An ftyp header alone is present even during recording.
    bool media=false,index=false;
    LARGE_INTEGER offset{};
    for(int box=0;box<128&&offset.QuadPart<size.QuadPart;++box){
        unsigned char b[8];DWORD n=0;
        if(!SetFilePointerEx(file.h,offset,nullptr,FILE_BEGIN)||!ReadFile(file.h,b,8,&n,nullptr)||n!=8)return false;
        if(!box&&memcmp(b+4,"ftyp",4))return false;
        uint64_t len=0;
        for(int i=0;i<4;++i)len=(len<<8)|b[i];
        const bool data=!memcmp(b+4,"mdat",4),moov=!memcmp(b+4,"moov",4);
        const unsigned header=len==1?16:8;
        if(len==1){
            if(!ReadFile(file.h,b,8,&n,nullptr)||n!=8)return false;
            len=0;for(auto byte:b)len=(len<<8)|byte;
        }
        if(len<header||len>uint64_t(size.QuadPart-offset.QuadPart))return false;
        media|=data&&len>header;
        index|=moov&&len>header;
        offset.QuadPart+=len;
    }
    return media&&index&&offset.QuadPart==size.QuadPart;
}
struct Capture {
    Clip before;
    std::atomic<bool> probed=false;
    bool probing=false;
    NativeGameSelectionReceipt game;
    json identity;
    std::shared_ptr<GameProcessControl::ActionPower> admission;
    uint64_t revision=0,document=0,started=0,next=0;
    bool screenshot=false;
    unsigned attempts=0,stable=0;
    bool current() const {
        return admission->current() && document==g_webviewGeneration.load() &&
            GamepadSerialEvent::currentRevision(revision) && nativeValveSelectionCurrent(game);
    }
    void notice(const char* state,const std::string& message) const {
        if(!admission->current()||document!=g_webviewGeneration.load())return;
        nativeShortcutFeedback(screenshot?"os.gameScreenshot":"os.gameRecord",state,
            screenshot?"截图":"录制",message,json::object(),admission->power.generation,revision,
            &identity.at("powerScope"),&identity.at("powerPublicationRevision"),document);
    }
};
static std::shared_ptr<Capture> pendingCapture;
static std::atomic<uint64_t> captureReceipt[2]{};

static bool screenshotSaved(const std::wstring& folder,const FILETIME& since){
    WIN32_FIND_DATAW info{};
    HANDLE search=FindFirstFileExW((folder+L"\\*.png").c_str(),FindExInfoBasic,&info,FindExSearchNameMatch,nullptr,0);
    if(search==INVALID_HANDLE_VALUE)return false;
    struct End {HANDLE h;~End(){FindClose(h);}} end{search};
    do{
        if(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_OFFLINE))continue;
        if(CompareFileTime(&info.ftCreationTime,&since)<0)continue;
        ClipHandle file{openClip(folder+L"\\"+info.cFileName,0)};
        unsigned char b[12];DWORD n=0;
        if(file.h!=INVALID_HANDLE_VALUE&&ReadFile(file.h,b,sizeof(b),&n,nullptr)&&n==sizeof(b)&&
           !memcmp(b,"\x89PNG\r\n\x1a\n",8))return true;
    }while(FindNextFileW(search,&info));
    return false;
}
static void confirmCapture(const std::shared_ptr<Capture>& task,FILETIME since){
    const auto ticket=++captureReceipt[task->screenshot];
    const auto started=GetTickCount64();
    auto verify=[task,since,ticket,started]{
        const auto current=[&]{return ticket==captureReceipt[task->screenshot].load() &&
            task->admission->current() && task->document==g_webviewGeneration.load() && !g_poolCancel.load();};
        const bool stop=!task->before.path.empty();
        try{
            const auto folder=captureFolder();
            for(int i=0;i<24&&current()&&GetTickCount64()-started<6000;++i){
                if(task->screenshot?screenshotSaved(folder,since):stop?finalizedClip(task->before):false){
                    if(current())task->notice("saved",task->screenshot?"截图已保存":"录制视频已保存");
                    return;
                }
                if(!task->screenshot&&!stop&&!recordingWriter(&since).path.empty())return;
                if(i<23)Sleep(250);
            }
        }catch(...){}
        if(current())task->notice("pending",task->screenshot?"截图未确认，请检查 Game Bar":
            stop?"未确认停止录制，请按 Win + G 检查":"未检测到新录像，请按 Win + G 检查");
    };
    if(!poolSubmit(std::move(verify)))task->notice("pending","已发送快捷键，未确认捕获结果");
}
static void captureTick(HWND window) noexcept {
    auto task=pendingCapture;
    const auto retire=[&]{KillTimer(window,captureTimerId);pendingCapture.reset();};
    try{
        if(!task){retire();return;}
        const auto now=GetTickCount64();
        if(!task->current()||g_shortcutRecordingActive.load()){retire();return;}
        if(now<task->next)return;
        if(now-task->started>(task->screenshot?6200ull:3300ull)){
            retire();task->notice("failed","等待游戏返回前台超时");return;
        }
        // Game Bar can still target the overlay immediately after foreground
        // changes. Require a full second of uninterrupted game samples.
        const unsigned required=task->screenshot?2u:11u;
        if(task->stable<required){
            ++task->attempts;
            task->stable=foreground(task->identity)?task->stable+1:0;
            // Game Bar can still target the overlay immediately after foreground
        // changes. Require a full second of uninterrupted game samples.
        const unsigned required=task->screenshot?2u:11u;
        if(task->stable<required){
                if(task->attempts>=30){retire();task->notice("failed","游戏未回到前台，已取消");}
                else task->next=now+100;
                return;
            }
        }
        if(!task->screenshot){
            if(!task->probing){
                task->probing=true;
                if(!poolSubmit([task]{
                    try{task->before=recordingWriter();}catch(...){}
                    task->probed.store(true);
                })){retire();task->notice("failed","无法检查录像状态");}
                return;
            }
            if(!task->probed.load())return;
            const bool stop=!task->before.path.empty();
            if(!task->before.known||(task->identity.contains("expectedRecording")&&
                task->identity.value("expectedRecording",false)!=stop)){
                retire();task->notice("failed","录像状态已变化或无法确认，请按 Win + G 检查");return;
            }
        }
        if(task->screenshot&&now-task->started<5000){
            task->next=task->started+5000;
            if(!SetTimer(window,captureTimerId,static_cast<UINT>(task->next-now),nullptr)){
                retire();task->notice("failed","无法安排截图");
            }
            return;
        }
        retire();
        if(!task->current())return;
        FILETIME since{};GetSystemTimeAsFileTime(&since);
        const auto result=sendCapture(task->identity,task->screenshot);
        if(!task->screenshot)appendNativeLifecycleLog("game-record-dispatch",{
            {"stopping",!task->before.path.empty()},{"sent",result.value("ok",false)},{"attempts",task->attempts}});
        if(result.value("ok",false))confirmCapture(task,since);
        else task->notice("failed",result.value("error",std::string("捕获失败")));
    }catch(...){retire();}
}
static json beginCapture(bool screenshot,const json* menu){
    if(!g_hwnd||GetCurrentThreadId()!=GetWindowThreadProcessId(g_hwnd,nullptr)||g_shortcutRecordingActive.load())
        return fail("操作未确认");
    if(pendingCapture&&pendingCapture->current())return fail("已有捕获任务，请稍候");
    auto task=std::make_shared<Capture>();
    if(!nativeValveReadCachedSelection(&task->game))return fail("当前游戏待确认");
    const auto& game=task->game.target.game;
    const auto created=std::to_string(game.processCreated);
    if(menu&&(menu->value("pid",0u)!=game.pid||menu->value("processCreated",std::string{})!=created))
        return fail("前台游戏已变化，已取消");
    task->identity=menu?*menu:nativeCaptureGameCloseTarget();
    if(task->identity.value("pid",0u)!=game.pid||task->identity.value("processCreated",std::string{})!=created)
        return fail("当前游戏待确认");
    task->admission=std::make_shared<GameProcessControl::ActionPower>(task->identity);
    task->revision=GamepadSerialEvent::captureRevision();
    task->document=g_webviewGeneration.load();
    task->screenshot=screenshot;
    if(!task->current()||focusGameControlBlocked()||focusPidIsManuallyPaused(game.pid))
        return fail("当前游戏待确认");
    const bool returning=focusMainWindowIsForeground()||g_gameOverlay.active();
    if(!returning&&!foreground(task->identity))return fail("前台游戏已变化，已取消");
    task->started=GetTickCount64();task->next=task->started+100;
    if(!SetTimer(g_hwnd,captureTimerId,100,nullptr))return fail("操作未确认");
    pendingCapture=task;
    if(returning)focusBeginReturnToPreviousWindow(task->started,true);
    return {{"ok",true},{"queued",true}};
}
// Each radio has its own MTA operation lock. Sleep and Bluetooth share wirelessLock.
// A manual power command supersedes any outstanding temporary sleep change.
enum class RadioAction { Menu, Suspend, Restore };
static std::optional<winrt::hstring> sleepDisabledRadio;
struct RadioWriteEvidence {
    ULONGLONG accessTick=0,accessReturnTick=0,requestTick=0,submittedTick=0,returnedTick=0;
    ULONGLONG initialTick=0,readbackTick=0;
    RadioState initialState=RadioState::Unknown,readbackState=RadioState::Unknown;
    bool allowed=false,restoreCanceled=false;
};
static json selectRadio(bool wifi,bool unique,Radio& device){
    for(auto radio:waitFor(Radio::GetRadiosAsync())){
        if(radio.Kind()!=(wifi?RadioKind::WiFi:RadioKind::Bluetooth))continue;
        if(device&&unique)return fail("有多个适配器，请使用系统设置");
        device=radio;
    }
    return device?json{{"ok",true}}:fail("未检测到适配器");
}
template<class Current,class Submitted=std::nullptr_t>
static json setRadioPower(const Radio& device,RadioState desired,RadioAction action,
                          const Current& current,bool temporary=false,RadioWriteEvidence* evidence=nullptr,
                          Submitted afterSubmit=nullptr){
    if(!current())return nullptr;
    const bool suspend=action==RadioAction::Suspend;
    const bool bluetooth=device.Kind()==RadioKind::Bluetooth;
    if(action!=RadioAction::Menu && (!bluetooth||desired!=(suspend?RadioState::Off:RadioState::On)))return nullptr;
    const auto state=device.State();
    if(evidence){evidence->initialState=state;evidence->initialTick=GetTickCount64();}
    if(action==RadioAction::Restore && (!sleepDisabledRadio||*sleepDisabledRadio!=device.Name()))return nullptr;
    if(bluetooth&&(action==RadioAction::Menu||(suspend&&!temporary)))sleepDisabledRadio.reset();
    if(state==desired){
        if(action==RadioAction::Restore)sleepDisabledRadio.reset();
        return {{"ok",true},{"changed",false}};
    }
    if(state!=RadioState::On&&state!=RadioState::Off)return fail("开关状态待确认");
    if(evidence)evidence->accessTick=GetTickCount64();
    const auto access=waitFor(Radio::RequestAccessAsync());
    if(evidence)evidence->accessReturnTick=GetTickCount64();
    if(access!=RadioAccessStatus::Allowed)return fail("请在系统设置中允许无线控制");
    if(!current())return nullptr;
    // Normal writes still require Ready. Only the coordinator's expiring suspend
    // permit authorizes a one-way Bluetooth shutdown while the gate is closed.
    std::optional<HardwareWriteLease> lease;
    if(!suspend)lease.emplace(action==RadioAction::Menu?"game.menuTools":"sleep.bluetooth.restore");
    const auto name=suspend&&temporary?device.Name():winrt::hstring{};
    if(device.State()!=state||!current())return nullptr;
    if(evidence)evidence->requestTick=GetTickCount64();
    auto pending=device.SetStateAsync(desired);
    if(evidence)evidence->submittedTick=GetTickCount64();
    // Only the sleep consumer observes the pending write. Keep diagnostics
    // after submission, outside the final permit check and off the menu path.
    if constexpr(!std::is_same_v<Submitted,std::nullptr_t>){
        static_assert(noexcept(afterSubmit()));
        afterSubmit();
    }
    const auto result=waitFor(std::move(pending),
        action==RadioAction::Restore&&evidence?&evidence->restoreCanceled:nullptr);
    if(evidence){
        evidence->returnedTick=GetTickCount64();
        evidence->allowed=result==RadioAccessStatus::Allowed;
    }
    if(result!=RadioAccessStatus::Allowed)return fail("系统未允许切换");
    const auto readback=device.State();
    if(evidence){evidence->readbackState=readback;evidence->readbackTick=GetTickCount64();}
    if(readback!=desired)return fail("开关状态待确认");
    if(suspend&&temporary)sleepDisabledRadio=name;
    else if(bluetooth)sleepDisabledRadio.reset();
    return {{"ok",true},{"changed",true}};
}
// AEP enumeration may take much longer than a menu request. Keep the
// additions received during this one scan, including late name updates.
static std::map<winrt::hstring,DeviceInformation> bluetoothSnapshot(){
    struct Scan {
        std::mutex lock;
        std::condition_variable ready;
        std::map<winrt::hstring,DeviceInformation> devices;
        bool complete=false,closed=false,aborted=false;
    };
    auto scan=std::make_shared<Scan>();
    auto query=L"System.Devices.Aep.ProtocolId:=\"{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}\" OR System.Devices.Aep.ProtocolId:=\"{bb7bb05e-5972-42b5-94fc-76eaa7084d49}\"";
    auto values=winrt::single_threaded_vector<winrt::hstring>({L"System.Devices.Aep.IsConnected"});
    auto watcher=DeviceInformation::CreateWatcher(query,values,DeviceInformationKind::AssociationEndpoint);
    auto added=watcher.Added(winrt::auto_revoke,[scan](auto const&,DeviceInformation const& item) noexcept {
        try{
            std::lock_guard guard(scan->lock);
            if(!scan->closed)scan->devices.insert_or_assign(item.Id(),item);
        }catch(...){}
    });
    auto updated=watcher.Updated(winrt::auto_revoke,[scan](auto const&,DeviceInformationUpdate const& update) noexcept {
        try{
            std::lock_guard guard(scan->lock);
            if(scan->closed)return;
            auto it=scan->devices.find(update.Id());
            if(it!=scan->devices.end())it->second.Update(update);
        }catch(...){}
    });
    auto removed=watcher.Removed(winrt::auto_revoke,[scan](auto const&,DeviceInformationUpdate const& update) noexcept {
        try{
            std::lock_guard guard(scan->lock);
            if(!scan->closed)scan->devices.erase(update.Id());
        }catch(...){}
    });
    auto finish=[scan](bool aborted){
        std::lock_guard guard(scan->lock);
        scan->complete=true;scan->aborted=aborted;
        scan->ready.notify_one();
    };
    auto done=watcher.EnumerationCompleted(winrt::auto_revoke,[finish](auto const&,auto const&){finish(false);});
    auto stopped=watcher.Stopped(winrt::auto_revoke,[finish](auto const&,auto const&){finish(true);});
    watcher.Start();
    std::unique_lock guard(scan->lock);
    scan->ready.wait_for(guard,std::chrono::seconds(3),[&]{return scan->complete;});
    scan->closed=true;
    auto devices=std::move(scan->devices);
    const bool failed=scan->aborted&&devices.empty();
    guard.unlock();
    try{watcher.Stop();}catch(winrt::hresult_error const&){}
    if(failed)throw std::runtime_error("Bluetooth discovery stopped");
    return devices;
}
static json request(const json& a){
    if(!a.contains("powerScope")||!a.contains("powerPublicationRevision"))return nullptr;
    const PowerPolicyWriteScope permit(a);
    auto doc=a.value("menuDocument",0ull),expires=a.value("expiresAt",0ull);
    const auto current=[&]{
        const auto now=ymcc::desktophud::wallNow();
        return doc && doc==g_webviewGeneration.load() && !g_exitRequested.load() &&
          expires>now && expires<=now+30000 && permit.publicationCurrent() &&
          (!a.contains("peer")||g_deckyMirrorBroker.acceptsRequest(a["peer"].value("connection",std::string{}),
            a["peer"].value("runId",std::string{}),a["peer"].value("connectionRevision",0ull)));
    };
    if(!current())return nullptr;
    const auto op=a.value("op",std::string{}),kind=a.value("kind",std::string{});
    if(kind=="capture"){
        // A mirror handoff uses the same current() broker/document/power checks
        // above. Unlike a local toggle it must carry the observed direction.
        if(a.contains("peer")&&op=="record"&&
           (!a.contains("expectedRecording")||!a["expectedRecording"].is_boolean()))
            return fail("录像状态待确认");
        if(op=="settings")return launch(L"ms-settings:gaming-gamedvr");
        if(op=="folder"){
            PWSTR path=nullptr;
            if(FAILED(SHGetKnownFolderPath(FOLDERID_AppCaptures,0,nullptr,&path)))return fail("未找到捕获文件夹");
            std::wstring folder(path);CoTaskMemFree(path);
            return current()?launch(folder.c_str()):json(nullptr);
        }
        if(op=="recordState"){
            const auto clip=recordingWriter();
            if(!current())return nullptr;
            return {{"ok",true},{"recording",clip.known?json(!clip.path.empty()):json(nullptr)}};
        }
        if(op=="record"||op=="shot")return beginCapture(op=="shot",&a);
        return nullptr;
    }
    if(kind!="wifi"&&kind!="bt")return nullptr;
    const bool wifi=kind=="wifi";
    if(op=="settings")return launch(wifi?L"ms-availablenetworks:":L"ms-settings:bluetooth");
    std::unique_lock guard(wifi?wifiLock:wirelessLock,std::try_to_lock);
    if(!guard.owns_lock())return fail("无线设备正忙，请重试");
    const auto init=RoInitialize(RO_INIT_MULTITHREADED);
    if(FAILED(init))return fail("无线设备不可用");
    struct End{~End(){RoUninitialize();}} end;
    try{
        Radio device{nullptr};
        auto selected=selectRadio(wifi,op=="power",device);
        if(!selected.value("ok",false))return selected;
        if(op=="power"){
            const auto desired=a.at("enabled").get<bool>()?RadioState::On:RadioState::Off;
            auto result=setRadioPower(device,desired,RadioAction::Menu,current);
            if(result.is_null()||!result.value("ok",false))return result;
        }
        auto state=device.State();
        if(state==RadioState::Unknown)return fail("开关状态待确认");
        json result={{"ok",true},{"enabled",state==RadioState::On},{"items",json::array()}};
        if(!current())return nullptr;
        if(state!=RadioState::On)return result;
        if(wifi){
            // A VPN or unavailable connection profile must not block a fresh scan.
            try{
                if(auto profile=NetworkInformation::GetInternetConnectionProfile();profile&&profile.IsWlanConnectionProfile())
                    result["label"]=winrt::to_string(profile.WlanConnectionProfileDetails().GetConnectedSsid());
            }catch(winrt::hresult_error const&){}
            if(op=="list"||op=="connect"||op=="disconnect"){
                if(waitFor(WiFiAdapter::RequestAccessAsync())!=WiFiAccessStatus::Allowed)return fail("请允许定位和 Wi-Fi 访问，或打开系统网络列表");
                auto adapters=waitFor(WiFiAdapter::FindAllAdaptersAsync());
                if(adapters.Size()!=1)return fail("请使用系统网络列表选择适配器");
                auto adapter=adapters.GetAt(0);
                if(op=="disconnect"){
                    if(!current()||result.value("label",std::string{})!=a.value("id",std::string{})||!result.contains("label"))return nullptr;
                    adapter.Disconnect();return {{"ok",true}};
                }
                if(!current())return nullptr;
                // A slow driver may still have a usable report. Never use a
                // cached report to authorize connecting or disconnecting.
                bool cached=false;
                try{waitFor(adapter.ScanAsync());}
                catch(winrt::hresult_access_denied const&){throw;}
                catch(...){
                    if(op!="list")throw;
                    cached=true;
                }
                if(!current())return nullptr;
                auto networks=adapter.NetworkReport().AvailableNetworks();
                std::set<std::string> seen;
                for(auto network:networks){
                    auto ssid=winrt::to_string(network.Ssid());
                    if(ssid.empty()||!seen.insert(ssid).second)continue;
                    if(op=="connect"&&ssid==a.value("id",std::string{})){
                        if(!current())return nullptr;
                        if(network.SecuritySettings().NetworkAuthenticationType()==NetworkAuthenticationType::Open80211)
                            return launch(L"ms-availablenetworks:");
                        auto receipt=waitFor(adapter.ConnectAsync(network,WiFiReconnectionKind::Manual));
                        if(receipt.ConnectionStatus()!=WiFiConnectionStatus::Success)
                            return current()?launch(L"ms-availablenetworks:"):json(nullptr);
                        return {{"ok",true}};
                    }
                    if(result["items"].size()<32)result["items"].push_back({{"id",ssid},{"name",ssid},{"connected",result.value("label",std::string{})==ssid}});
                }
                if(op=="connect")return fail("网络已变化，请刷新");
                if(cached){
                    if(result["items"].empty())return fail("Wi-Fi 扫描未完成，请重试");
                    result["cached"]=true;
                }
            }
        }else if(op=="list"||op=="pair"){
            // Bluetooth Association Endpoints, classic and low energy. Windows owns pairing UI.
            auto devices=bluetoothSnapshot();
            if(!current())return nullptr;
            const auto target=a.value("id",std::string{});
            std::vector<json> rows;
            for(auto& [key,item]:devices){
                auto id=winrt::to_string(key);
                if(id.empty())continue;
                if(op=="pair"){
                    if(id!=target)continue;
                    auto pairing=item.Pairing();
                    if(!current())return nullptr;
                    if(pairing.IsPaired()||!pairing.CanPair())return launch(L"ms-settings:bluetooth");
                    auto r=waitFor(pairing.PairAsync());
                    if(r.Status()!=DevicePairingResultStatus::Paired&&r.Status()!=DevicePairingResultStatus::AlreadyPaired)
                        return fail("未完成配对，请使用系统蓝牙设置");
                    return {{"ok",true}};
                }
                try{
                    auto name=winrt::to_string(item.Name());
                    if(name.empty())continue;
                    bool connected=winrt::unbox_value_or<bool>(item.Properties().TryLookup(L"System.Devices.Aep.IsConnected"),false);
                    rows.push_back({{"id",id},{"name",name},{"paired",item.Pairing().IsPaired()},{"connected",connected}});
                }catch(winrt::hresult_error const&){} // One vanished endpoint cannot discard the others.
            }
            if(op=="pair")return fail("设备已变化，请刷新");
            const auto rank=[](const json& row){return row.at("connected")==true?0:row.at("paired")==true?1:2;};
            std::stable_sort(rows.begin(),rows.end(),[&](const auto& l,const auto& r){return rank(l)<rank(r);});
            if(rows.size()>32)rows.resize(32);
            result["items"]=std::move(rows);
        }
        return current()?result:json(nullptr);
    }catch(winrt::hresult_access_denied const&){
        return fail(wifi?"请允许定位和 Wi-Fi 访问，或打开系统网络列表":"请在系统设置中允许无线控制");
    }catch(...){return fail("操作未确认，请使用系统设置");}
}
}
