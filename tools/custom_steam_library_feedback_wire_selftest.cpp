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
void post(uint64_t sequence,bool committed) {
    execute(L"window.fixtureReady === true && (chrome.webview.postMessage({id:0,command:'libraryPlaybackFeedback',arguments:{sequence:"+
        std::to_wstring(sequence)+L",committed:"+(committed?L"true":L"false")+L"}}),true)");
}
void begin(uint64_t sequence) {
    post(sequence,false);
    until([&]{return g_libraryPlaybackFeedbackTicket.sequence==sequence;},"start receipt missing");
}
void finish(uint64_t sequence) {
    post(sequence,true);
    until([]{return !g_libraryPlaybackFeedbackTicket.sequence;},"finish did not consume child receipt");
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
        execute(L"window.fixtureReady === true");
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
    check(!IsWindowVisible(window),"fixture stole focus or showed a window");
    g_controller->Close();g_webview.Reset();g_controller.Reset();g_webviewEnvironment.Reset();
    DestroyWindow(window);g_window=nullptr;
    CoUninitialize();
    return 0;
}

Pending grants(true);
std::vector<uint64_t> reached,accepted;
DWORD childPid{};
uint64_t starts{};
Scope parentScope{};

LRESULT CALLBACK receive(HWND window,UINT msg,WPARAM w,LPARAM l) {
    if(msg!=WM_COPYDATA)return DefWindowProcW(window,msg,w,l);
    const auto* data=reinterpret_cast<const COPYDATASTRUCT*>(l);
    const auto source=reinterpret_cast<HWND>(w);
    DWORD pid=0;GetWindowThreadProcessId(source,&pid);
    if(pid!=childPid||!data||!data->lpData)return FALSE;
    if(data->dwData==playbackBeginTag&&data->cbData==sizeof(Request)) {
        Request request{};
        std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=Action::Playback)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=grants.issue(request.action,parentScope,GetTickCount64());
        if(++starts==3)++parentScope.power.suspendSerial;
        if(starts==4)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==playbackResultTag&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child) {
        Receipt receipt{};
        std::memcpy(&receipt,data->lpData,sizeof(receipt));
        reached.push_back(receipt.id);
        if(grants.take(receipt,parentScope,GetTickCount64()).cue==L"DefaultOk"){accepted.push_back(receipt.id);return TRUE;}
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
        "if(e.data.event==='library-playback-feedback')window.fixtureReady=true;});</script>";
    const auto window=createHiddenWindow(L"QQ",receive);
    check(SetPropW(window,playbackCapability,reinterpret_cast<HANDLE>(1))!=FALSE,"advertise parent capability");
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
    std::cout<<json{{"childExit",exit},{"starts",starts},{"reached",reached},{"accepted",accepted}}.dump()<<'\n';
    check(exit==0,"child failed; see child-failure.txt");
    check(starts==6&&reached==std::vector<uint64_t>{1,3,4,6}&&accepted==std::vector<uint64_t>{1,6},"unexpected wire receipt sequence");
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
