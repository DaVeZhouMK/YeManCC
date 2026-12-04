#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <iostream>

static HWND fixtureForeground{};
// Only admission sees the synthetic foreground. Both real windows stay hidden.
static HWND WINAPI feedbackFixtureForeground() { return fixtureForeground; }
static BOOL WINAPI feedbackFixtureVisible(HWND window) { return window==fixtureForeground||IsWindowVisible(window); }
#define GetForegroundWindow feedbackFixtureForeground
#define IsWindowVisible feedbackFixtureVisible
#define wWinMain workspaceProductEntry
#include "../native/custom-steam-library/workspace_host.cpp"
#undef wWinMain
#undef IsWindowVisible
#undef GetForegroundWindow

namespace {
using namespace ymcc::libraryfeedback;

void check(bool ok,const char* text) { if(!ok)throw std::runtime_error(text); }
void pump() {
    MSG msg{};
    while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
}
template<class Test> void until(Test ready,const char* text,DWORD timeout=10000) {
    const auto start=GetTickCount64();
    while(!ready()) {
        check(GetTickCount64()-start<timeout,text);
        MsgWaitForMultipleObjects(0,nullptr,FALSE,20,QS_ALLINPUT);
        pump();
    }
}
HWND createHiddenWindow(const wchar_t* name,WNDPROC procedure) {
    WNDCLASSW wc{};
    wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=name;wc.lpfnWndProc=procedure;
    check(RegisterClassW(&wc)!=0,"register hidden window");
    const auto result=CreateWindowExW(WS_EX_TOOLWINDOW,name,L"Library feedback fixture",WS_OVERLAPPEDWINDOW,
        0,0,640,480,nullptr,nullptr,wc.hInstance,nullptr);
    check(result!=nullptr,"create hidden window");
    return result;
}
void execute(std::wstring script) {
    bool done=false;
    HRESULT result=E_FAIL;
    check(SUCCEEDED(g_webview->ExecuteScript(script.c_str(),Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
        [&](HRESULT hr,LPCWSTR value)->HRESULT {result=SUCCEEDED(hr)&&value&&wcscmp(value,L"true")==0?S_OK:E_FAIL;done=true;return S_OK;}).Get())),"ExecuteScript");
    until([&]{return done;},"script timeout");
    check(SUCCEEDED(result),"script failed or missed capability event");
}
void post(uint64_t sequence,bool committed,Action action=Action::Playback) {
    const std::wstring command=action==Action::LaunchFile?L"libraryLaunchFileFeedback":
        action==Action::EditorSave?L"libraryEditorSaveFeedback":L"libraryPlaybackFeedback";
    execute(L"window.fixtureReady === true && (chrome.webview.postMessage({id:0,command:'"+command+L"',arguments:{sequence:"+
        std::to_wstring(sequence)+L",committed:"+(committed?L"true":L"false")+L"}}),true)");
}
void begin(uint64_t sequence,Action action=Action::Playback) {
    post(sequence,false,action);
    until([&]{return g_libraryPlaybackFeedbackTicket.sequence==sequence;},"start receipt missing");
    check(g_libraryPlaybackFeedbackTicket.action==action,"wrong receipt family");
}
void finish(uint64_t sequence,Action action=Action::Playback) {
    post(sequence,true,action);
    until([]{return !g_libraryPlaybackFeedbackTicket.sequence;},"finish did not consume child receipt");
}
void checkEditorWrites(const fs::path& root) {
    std::ofstream(g_dataRoot/L"data-root.json")<<json{{"schemaVersion",1},{"dataRoot",toUtf8(g_dataRoot.wstring())}}.dump();
    const auto game=root/L"game.exe";
    std::ofstream(game)<<"not an executable; file identity only";
    const auto exe=toUtf8(game.wstring()),directory=toUtf8(root.wstring());
    writeJsonWithLocalBackup(g_dataRoot/L"state"/L"library-scan.json",{{"schemaVersion",1},{"games",json::array({
        {{"gameDirectory",directory},{"primaryExecutable",exe},{"status","ready"}}
    })}},false);
    const auto file=g_dataRoot/L"config"/L"manual-overrides.json";
    const auto key=toUtf8(normalizedPathKey(game));
    const json currentLaunch={{"mode","manual"},{"source",""},{"workingDirectory",""},{"command","game.exe"}};
    const json nextLaunch={{"mode","direct"},{"source",""},{"workingDirectory",""},{"command",""}};
    writeJsonWithLocalBackup(file,{{"schemaVersion",1},{"items",{{key,{{"name","Original"},{"launchConfiguration",currentLaunch}}}}}},false);
    const auto title=[&](const char* baseline,const char* next){return json{{"command","saveManualName"},
        {"arguments",{{"executable",exe},{"editorExpectedName",baseline},{"name",next}}}};};
    const auto launch=[&](const json& baseline){return json{{"command","saveLaunchConfiguration"},
        {"arguments",{{"gameDirectory",directory},{"executable",exe},{"editorExpectedLaunch",baseline},{"configuration",nextLaunch}}}};};
    const auto save=[](const json& operations){return executeWorkspaceCommand("saveEditor",{{"operations",operations}});};
    const auto committed=save(json::array({title("Original","Updated"),launch(currentLaunch)}));
    check(committed.at("editorSaveFeedback")==json{{"operations",2},{"changed",2}},"actual name/launch save did not report both writes");
    check(committed.at("launchConfigurations").at(exe)==nextLaunch,"launch projection did not match saved selection");
    check(readJson(file,json::object()).at("items").at(key).at("name")=="Updated","name not persisted");
    check(!save(json::array({title("Updated","Updated"),launch(nextLaunch)})).contains("editorSaveFeedback"),"unchanged save reported a change");
    const auto before=readText(file,64*1024,true);
    for(const auto& operation:{title("Original","Stale"),launch(currentLaunch)}){
        bool rejected=false;try{(void)save(json::array({operation}));}catch(const std::runtime_error& e){rejected=std::string_view(e.what()).find("已变化")!=std::string_view::npos;}
        check(rejected&&readText(file,64*1024,true)==before,"stale draft was not rejected without a write");
    }
    bool partial=false;
    try{(void)save(json::array({title("Updated","Partial name"),launch(currentLaunch)}));}
    catch(const std::runtime_error&){partial=true;}
    check(partial&&readJson(file,json::object()).at("items").at(key).at("name")=="Partial name","partial failure claimed success or changed retained-write semantics");
    std::cout<<"EDITOR_SAVE_NATIVE_WRITES_OK\n";
}
void checkLaunchFileWrites(const fs::path& root) {
    const auto game=root/L"game.exe", script=root/L"StartGame.vbs";
    const auto file=g_dataRoot/L"config"/L"manual-overrides.json";
    const auto key=toUtf8(normalizedPathKey(game));
    auto document=readJson(file,json::object());
    const json config={{"mode","auto"},{"source",""},{"workingDirectory",""},{"command",""}};
    document["items"][key]["launchConfiguration"]=config;
    writeJsonWithLocalBackup(file,document,false);
    json args={{"gameDirectory",toUtf8(root.wstring())},{"executable",toUtf8(game.wstring())},
        {"expectedScript",toUtf8(script.wstring())},{"editorExpectedLaunch",config},{"configuration",config}};
    const json accounts={{"steamStatus","not-installed"},{"installed",false},{"accounts",json::array()}};
    const auto run=[&](const char* verb,const json& input){return workspaceLaunchFileActionWithAccounts(verb,input,accounts);};
    const auto created=run("createLaunchFile",args);
    const auto bytes=readText(script,256*1024,true);
    check(created.value("created",false)&&created.value("fileState","")=="present"&&!bytes.empty(),"VBS creation did not report actual bytes");
    check(!run("createLaunchFile",args).contains("created"),"existing VBS was reported created");
    const auto unchanged=run("updateLaunchFile",args);
    check(unchanged.value("unchanged",false)&&!unchanged.contains("updated")&&!unchanged.contains("backup"),"same VBS reported an update");
    const std::string edited="' original user VBS\r\n";
    std::ofstream(script,std::ios::binary)<<edited;
    const auto updated=run("updateLaunchFile",args);
    check(updated.value("updated",false)&&readText(script,256*1024,true)==bytes&&
        readText(fs::path(toWide(updated.at("backup").get<std::string>())),256*1024,true)==edited,"VBS exact update or backup not confirmed");
    for(const auto* field:{"editorExpectedLaunch","expectedScript"}){
        auto stale=args;
        stale[field]=field==std::string_view("expectedScript")?json(toUtf8((root/L"other.vbs").wstring())):json(nullptr);
        bool rejected=false;try{(void)run("updateLaunchFile",stale);}
        catch(const std::runtime_error& error){rejected=std::string_view(error.what()).find("已变化")!=std::string_view::npos;}
        check(rejected&&readText(script,256*1024,true)==bytes,"stale VBS config or script path escaped rejection");
    }
    std::cout<<"LAUNCH_FILE_NATIVE_WRITES_OK\n";
}
int child(const fs::path& root,DWORD parent) {
    check(SUCCEEDED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)),"CoInitializeEx");
    g_launchOptions.inputOwner=L"parent";g_launchOptions.integration=L"YeManCC";
    g_launchOptions.protocol=L"1";g_launchOptions.parentPid=parent;
    g_labRoot=root;g_dataRoot=root/L"data";
    fs::create_directories(g_dataRoot);
    const auto window=createHiddenWindow(L"LibraryFeedbackFixture",DefWindowProcW);
    g_window=window;
    bool initialized=false;
    HRESULT initResult=E_FAIL;
    const auto profile=root/L"wv";
    check(SUCCEEDED(CreateCoreWebView2EnvironmentWithOptions(nullptr,profile.c_str(),nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([&](HRESULT hr,ICoreWebView2Environment* env)->HRESULT{
            if(FAILED(hr)||!env){initResult=hr;initialized=true;return S_OK;}
            g_webviewEnvironment=env;
            initResult=env->CreateCoreWebView2Controller(window,
                Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([&](HRESULT status,ICoreWebView2Controller* control)->HRESULT{
                    initResult=status;
                    if(SUCCEEDED(status)&&!bindWorkspaceWebView(control))initResult=E_FAIL;
                    initialized=true;
                    return S_OK;
                }).Get());
            if(FAILED(initResult))initialized=true;
            return S_OK;
        }).Get())),"request WebView environment");
    until([&]{return initialized;},"WebView controller timeout",20000);
    if(FAILED(initResult))throw std::runtime_error("WebView controller HRESULT "+std::to_string(initResult));
    const auto load=[&]{
        const auto previous=g_libraryFeedbackDocument;
        fixtureForeground=nullptr;
        navigateWorkspaceDocument();
        until([&]{return g_libraryFeedbackDocument&&g_libraryFeedbackDocument!=previous;},"navigation timeout");
        fixtureForeground=window;
        execute(L"window.fixtureReady === true && window.fixtureEditorReady === true && window.fixtureInteractionReady === true");
    };
    load();
    begin(1);finish(1);post(1,true);              // replay
    begin(2);
    fixtureForeground=nullptr;windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,0);
    windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,0);fixtureForeground=window;
    finish(2);                                 // reactivated same HWND
    begin(3);finish(3);                         // parent retires power
    begin(4);finish(4);                         // parent retires sound policy
    begin(5);load();post(5,true);                // replaced document
    begin(6);finish(6);
    fixtureForeground=nullptr;post(7,false);post(7,true);
    check(!g_libraryPlaybackFeedbackTicket.sequence,"background began a receipt");
    fixtureForeground=window;
    begin(8,Action::EditorSave);post(8,true);finish(8,Action::EditorSave);post(8,true); // wrong family, then replay
    begin(9,Action::EditorSave);begin(10,Action::EditorSave);post(9,true,Action::EditorSave);finish(10,Action::EditorSave);
    begin(11,Action::EditorSave);finish(11,Action::EditorSave); // policy retired in the parent
    const auto local=L"(chrome.webview.postMessage({id:0,command:'libraryManagementFeedback'}),true)";
    execute(local);
    begin(12,Action::LaunchFile);post(12,true,Action::EditorSave);finish(12,Action::LaunchFile);
    begin(13,Action::LaunchFile);finish(13,Action::LaunchFile); // power retired in the parent
    fixtureForeground=nullptr;execute(local);post(14,false,Action::LaunchFile);
    check(!g_libraryPlaybackFeedbackTicket.sequence,"background began a launch receipt");
    checkEditorWrites(root);
    checkLaunchFileWrites(root);
    fixtureForeground=nullptr;
    check(!IsWindowVisible(window),"fixture stole focus or showed a window");
    g_controller->Close();g_webview.Reset();g_controller.Reset();g_webviewEnvironment.Reset();
    DestroyWindow(window);g_window=nullptr;
    CoUninitialize();
    return 0;
}

Pending grants(true);
Pending editorGrants(Action::EditorSave);
Pending launchGrants(Action::LaunchFile);
std::vector<uint64_t> reached,accepted;
std::vector<uint64_t> editorReached,editorAccepted;
std::vector<uint64_t> launchReached,launchAccepted;
DWORD childPid{};
uint64_t starts{};
uint64_t editorStarts{};
uint64_t launchStarts{}, managementResults{};
Scope parentScope{};

LRESULT CALLBACK receive(HWND window,UINT msg,WPARAM w,LPARAM l) {
    if(msg!=WM_COPYDATA)return DefWindowProcW(window,msg,w,l);
    const auto* data=reinterpret_cast<const COPYDATASTRUCT*>(l);
    const auto source=reinterpret_cast<HWND>(w);
    DWORD pid=0;GetWindowThreadProcessId(source,&pid);
    if(pid!=childPid||!data||!data->lpData)return FALSE;
    const bool editor=data->dwData==editorSaveBeginTag||data->dwData==editorSaveResultTag;
    const bool launch=data->dwData==launchFileBeginTag||data->dwData==launchFileResultTag;
    if(data->dwData==localActionTag&&data->cbData==sizeof(Request)){
        Request request{};
        std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=Action::ManagementPage||cue(request.action,Result::Section)!=L"InnerTabs")return FALSE;
        ++managementResults;return TRUE;
    }
    if((data->dwData==playbackBeginTag||data->dwData==editorSaveBeginTag||data->dwData==launchFileBeginTag)&&data->cbData==sizeof(Request)) {
        Request request{};
        std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=(launch?Action::LaunchFile:editor?Action::EditorSave:Action::Playback))return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=(launch?launchGrants:editor?editorGrants:grants).issue(request.action,parentScope,GetTickCount64());
        if(launch){if(++launchStarts==2)++parentScope.power.suspendSerial;return static_cast<LRESULT>(grant.id);}
        if(editor){if(++editorStarts==4)++parentScope.policy;return static_cast<LRESULT>(grant.id);}
        if(++starts==3)++parentScope.power.suspendSerial;
        if(starts==4)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if((data->dwData==playbackResultTag||data->dwData==editorSaveResultTag||data->dwData==launchFileResultTag)&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child) {
        Receipt receipt{};
        std::memcpy(&receipt,data->lpData,sizeof(receipt));
        (launch?launchReached:editor?editorReached:reached).push_back(receipt.id);
        if((launch?launchGrants:editor?editorGrants:grants).take(receipt,parentScope,GetTickCount64()).cue==L"DefaultOk"){
            (launch?launchAccepted:editor?editorAccepted:accepted).push_back(receipt.id);return TRUE;
        }
    }
    return FALSE;
}

struct OwnedHandle {
    HANDLE value{};
    ~OwnedHandle(){if(value)CloseHandle(value);}
};
int parent(const fs::path& root) {
    check(fs::create_directory(root),"use a fresh rooted directory");
    fs::create_directory(custom_steam_library::workspaceUiPath(root));
    std::ofstream(custom_steam_library::workspaceUiPath(root)/L"index.html")<<
        "<!doctype html><meta charset=utf-8><script>chrome.webview.addEventListener('message',e=>{"
        "if(e.data.event==='library-playback-feedback')window.fixtureReady=true;"
        "if(e.data.event==='library-editor-save-feedback')window.fixtureEditorReady=true;"
        "if(e.data.event==='library-interaction-feedback')window.fixtureInteractionReady=true;});</script>";
    const auto window=createHiddenWindow(L"QQ",receive);
    check(SetPropW(window,playbackCapability,reinterpret_cast<HANDLE>(1))!=FALSE,"advertise parent capability");
    check(SetPropW(window,editorSaveCapability,reinterpret_cast<HANDLE>(1))!=FALSE,"advertise editor capability");
    check(SetPropW(window,interactionCapability,reinterpret_cast<HANDLE>(1))!=FALSE,"advertise interaction capability");
    parentScope.policy=1;parentScope.power.generation=1;
    parentScope.power.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    wchar_t binary[MAX_PATH]{};
    check(GetModuleFileNameW(nullptr,binary,MAX_PATH)!=0,"fixture path");
    std::wstring command=L"\""+std::wstring(binary)+L"\" --wire-child \""+root.wstring()+L"\" "+std::to_wstring(GetCurrentProcessId());
    OwnedHandle job{CreateJobObjectW(nullptr,nullptr)};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    check(job.value&&SetInformationJobObject(job.value,JobObjectExtendedLimitInformation,&limits,sizeof(limits)),"own fixture job");
    STARTUPINFOW startup{};startup.cb=sizeof(startup);
    PROCESS_INFORMATION process{};
    check(CreateProcessW(binary,command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW|CREATE_SUSPENDED,nullptr,nullptr,&startup,&process)!=FALSE,"start fixture process");
    OwnedHandle childProcess{process.hProcess},thread{process.hThread};
    if(!AssignProcessToJobObject(job.value,childProcess.value)){
        TerminateProcess(childProcess.value,1);throw std::runtime_error("assign fixture child job");
    }
    childPid=process.dwProcessId;
    check(ResumeThread(thread.value)!=DWORD(-1),"resume fixture child");
    until([&]{return WaitForSingleObject(childProcess.value,0)==WAIT_OBJECT_0;},"child did not exit",35000);
    DWORD exit=1;GetExitCodeProcess(childProcess.value,&exit);
    std::cout<<json{{"childExit",exit},{"starts",starts},{"reached",reached},{"accepted",accepted},
        {"editorStarts",editorStarts},{"editorReached",editorReached},{"editorAccepted",editorAccepted},
        {"launchStarts",launchStarts},{"launchReached",launchReached},{"launchAccepted",launchAccepted},{"managementResults",managementResults}}.dump()<<'\n';
    check(exit==0,"child failed; see child-failure.txt");
    check(starts==6&&reached==std::vector<uint64_t>{1,3,4,6}&&accepted==std::vector<uint64_t>{1,6},"unexpected wire receipt sequence");
    check(editorStarts==4&&editorReached==std::vector<uint64_t>{1,3,4}&&editorAccepted==std::vector<uint64_t>{1,3},"invalid editor receipt sequence");
    check(launchStarts==2&&launchReached==std::vector<uint64_t>{1,2}&&launchAccepted==std::vector<uint64_t>{1}&&managementResults==1,
        "invalid launch or local feedback sequence");
    DestroyWindow(window);
    until([&]{JOBOBJECT_BASIC_ACCOUNTING_INFORMATION stats{};return QueryInformationJobObject(job.value,JobObjectBasicAccountingInformation,&stats,sizeof(stats),nullptr)&&!stats.ActiveProcesses;},"fixture left a WebView process",10000);
    std::cout<<"PLAYBACK_FEEDBACK_NATIVE_WIRE_OK\n";
    return 0;
}
}

int wmain(int argc,wchar_t** argv) {
    const bool childMode=argc==4&&std::wstring_view(argv[1])==L"--wire-child";
    try {
        if(childMode)return child(fs::absolute(argv[2]),std::stoul(argv[3]));
        if(argc==2)return parent(fs::absolute(argv[1]));
        return 2;
    } catch(const std::exception& error) {
        if(childMode)std::ofstream(fs::path(argv[2])/L"child-failure.txt")<<error.what()<<'\n';
        std::cerr<<error.what()<<'\n';
        return 1;
    }
}
