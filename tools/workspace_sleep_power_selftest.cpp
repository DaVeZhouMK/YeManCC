#define NOMINMAX
#include "../native/custom-steam-library/workspace_sleep_power.h"
#include "../native/library_key_feedback.h"
#include <cstdio>

using namespace custom_steam_library::workspacePower;
int wmain(int argc,wchar_t** argv){
    unsigned failures=0;
    const auto check=[&](const char* name,bool value){std::printf("%s %s\n",value?"PASS":"FAIL",name);failures+=!value;};
    const auto pid=GetCurrentProcessId();
    const auto root=std::filesystem::current_path();
    WNDCLASSW wc{};wc.lpszClassName=L"QQ";wc.lpfnWndProc=DefWindowProcW;wc.hInstance=GetModuleHandleW(nullptr);
    const auto registered=RegisterClassW(&wc);
    const auto window=registered?CreateWindowW(wc.lpszClassName,L"private power fixture",WS_OVERLAPPED,0,0,1,1,nullptr,nullptr,wc.hInstance,nullptr):nullptr;
    check("discovery window",window!=nullptr);
    const auto name=L"Local\\YeManCC.RecoveryState."+std::to_wstring(pid);
    const auto mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(Snapshot),name.c_str());
    if(!mapping||GetLastError()==ERROR_ALREADY_EXISTS)return 2;
    auto* view=static_cast<Snapshot*>(MapViewOfFile(mapping,FILE_MAP_WRITE,0,0,sizeof(Snapshot)));
    if(!view)return 2;
    FILETIME birth{},exit{},kernel{},user{};
    if(!GetProcessTimes(GetCurrentProcess(),&birth,&exit,&kernel,&user))return 2;
    view->magic=snapshotMagic;view->version=1;view->sequence=2;view->pid=pid;
    view->birth=(std::uint64_t{birth.dwHighDateTime}<<32)|birth.dwLowDateTime;
    view->heartbeat=GetTickCount64();
    view->projection={};view->projection.power.generation=7;view->projection.power.flags=kKnown|kHardwareAllowed;
    std::atomic<std::uint64_t> revision{0};
    RecoveryBoundaryMirror owner;
    if(!owner.attach(&view->boundary,&view->publication,&revision))return 2;
    view->boundary.publicationStamp=owner.sample();
    if(argc==4&&std::wstring_view(argv[1])==L"--fixture-peer"){
        const HANDLE ready=OpenEventW(EVENT_MODIFY_STATE,FALSE,argv[2]);
        const HANDLE stop=OpenEventW(SYNCHRONIZE,FALSE,argv[3]);
        const bool ok=ready&&stop&&window&&SetEvent(ready)&&WaitForSingleObject(stop,15000)==WAIT_OBJECT_0;
        if(stop)CloseHandle(stop);
        if(ready)CloseHandle(ready);
        // Leave the publication unchanged so the retained view tests process exit alone.
        UnmapViewOfFile(view);CloseHandle(mapping);
        if(window)DestroyWindow(window);
        if(registered)UnregisterClassW(wc.lpszClassName,wc.hInstance);
        return ok?0:2;
    }
    auto parent=capture(pid,root),standalone=capture(0,root);
    check("parent binding exact mapped permit",parent&&parent->current());
    using namespace ymcc::libraryfeedback;
    const auto originalPower=view->projection.power;
    const SemanticRequest silent{{0,Action::Accept},originalPower,owner.sample()}, feedback{{42,Action::Next},originalPower,owner.sample()};
    const auto admits=[](const auto& permit,const SemanticRequest& wire){
        return validSemanticRequest(wire)&&permit&&permit->matches(wire.power,wire.boundary);
    };
    check("muted and tracked actions use the same admission",admits(parent,silent)&&admits(parent,feedback));
    auto malformed=silent;malformed.input.reserved=1;
    check("reserved wire field fails closed",!admits(parent,malformed));
    malformed=silent;malformed.input.action=Action::GameRemoval;
    check("wire rejects non-navigation action",!admits(parent,malformed));
    malformed=silent;malformed.power.flags|=kNotificationPending;
    check("wire rejects pending notification",!admits(parent,malformed));
    check("standalone resolves same package native",standalone&&standalone->current());
    const auto installedChild=root/L"CustomSteamLibrary";
    std::filesystem::create_directory(installedChild);
    check("installed child folder finds its owning Native",capture(pid,installedChild)&&capture(0,installedChild));
    std::filesystem::remove(installedChild);
    check("wrong root and wrong PID denied",!capture(pid,root.parent_path())&&!capture(4,root));
    {
        const auto prefix=L"Local\\YMCC-WorkspacePowerFixture-"+std::to_wstring(pid)+L"-"+std::to_wstring(GetTickCount64());
        const auto readyName=prefix+L"-ready",stopName=prefix+L"-stop";
        const HANDLE ready=CreateEventW(nullptr,TRUE,FALSE,readyName.c_str());
        const HANDLE stop=CreateEventW(nullptr,TRUE,FALSE,stopName.c_str());
        const auto image=(root/L"YeManCC.exe").wstring();
        auto args=L"\""+image+L"\" --fixture-peer "+readyName+L" "+stopName;
        STARTUPINFOW startup{};startup.cb=sizeof(startup);
        PROCESS_INFORMATION peer{};
        const bool started=ready&&stop&&CreateProcessW(image.c_str(),args.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,root.c_str(),&startup,&peer);
        check("owned peer publishes a second same-package authority",started&&WaitForSingleObject(ready,5000)==WAIT_OBJECT_0);
        const auto peerPermit=started?capture(peer.dwProcessId,root):nullptr;
        check("standalone rejects two owners while explicit owner remains usable",peerPermit&&peerPermit->current()&&!capture(0,root)&&parent&&parent->current());
        if(stop)SetEvent(stop);
        DWORD code=STILL_ACTIVE;
        const bool returned=started&&WaitForSingleObject(peer.hProcess,17000)==WAIT_OBJECT_0&&GetExitCodeProcess(peer.hProcess,&code)&&code==0;
        check("held permit dies with its process and standalone recovers",returned&&peerPermit&&!peerPermit->current()&&capture(0,root));
        if(started){CloseHandle(peer.hThread);CloseHandle(peer.hProcess);}
        if(stop)CloseHandle(stop);
        if(ready)CloseHandle(ready);
    }
    ++view->birth;
    check("PID reuse or mismatched creation rejected",!capture(pid,root));
    --view->birth;
    ++view->sequence;
    check("unfinished snapshot cannot issue permission",!capture(pid,root)&&parent&&!parent->current());
    ++view->sequence;
    owner.advancePublication(revision);
    check("old queued command and new ingress reject unpublished revision",parent&&!parent->current()&&!capture(pid,root)&&standalone&&!standalone->current());
    view->projection.power.publicationRevision=revision.load();
    auto next=capture(pid,root);
    check("new command uses new Ready without reviving queued command",next&&next->current()&&parent&&!parent->current());
    check("cached and freshly bound readers both reject old semantic delivery",!admits(parent,silent)&&!admits(next,silent)&&!admits(next,feedback));
    check("old renderer request cannot substitute the new publication key",parent&&next&&parent->publicationKey()!=next->publicationKey());
    const SemanticRequest renewed{{0,Action::Left},view->projection.power,owner.sample()};
    check("fresh semantic action admitted after publication advances",admits(next,renewed));
    owner.revoke();
    check("sleep withdrawal before heartbeat rejects final callback",next&&!next->current()&&!capture(pid,root));
    view->boundary.publicationStamp=owner.sample();
    auto resumed=capture(pid,root);
    check("renewed Ready never restores old boundary",resumed&&resumed->current()&&next&&!next->current());
    check("old semantic delivery denied even with identical projected power",!admits(resumed,renewed));
    const SemanticRequest afterResume{{42,Action::Left},view->projection.power,owner.sample()};
    check("fresh action uses renewed boundary",admits(resumed,afterResume));
    view->exiting=1;
    check("exit intent rejects held and new scopes",resumed&&!resumed->current()&&!capture(pid,root));
    view->exiting=0;
    owner.detach(&view->boundary);
    check("detached mapping rejects while clients still hold views",resumed&&!resumed->current()&&!capture(pid,root));
    UnmapViewOfFile(view);CloseHandle(mapping);
    if(window)DestroyWindow(window);
    if(registered)UnregisterClassW(wc.lpszClassName,wc.hInstance);
    return failures?1:0;
}
