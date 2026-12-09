#define wWinMain hostMainUnusedInSelftest
#include "../native/custom-steam-library/workspace_host.cpp"
#undef wWinMain
#include <iostream>

int wmain(int argc,wchar_t** argv) {
    if(argc==5&&std::wstring_view(argv[1])==L"--search-artwork"&&std::wstring_view(argv[3])==L"--type"){
        std::cout<<"ARTWORK_SEARCH_JSON: "<<json{{"candidates",json::array({{{"label",toUtf8(argv[2])},{"type",toUtf8(argv[4])}}})}}.dump()<<'\n';
        return 0;
    }
    if(argc==9&&std::wstring_view(argv[8])==L"--workspace-identity-search"){
        if(std::wstring_view(argv[7])!=L"--metadata-only")return 94;
        const auto dir=fs::path(argv[2])/L"fixture";
        fs::create_directory(dir);
        std::ofstream(dir/L"manifest.json")<<json{{"exe",toUtf8(argv[1])}}.dump();
        if(std::wstring_view(argv[6])==L"slow")Sleep(5000);
        return 0;
    }
    if(argc!=2)return 2;
    const auto root=fs::absolute(argv[1]).lexically_normal();
    const auto build=fs::absolute(fs::path(__FILE__).parent_path()/L".."/L".."/L".."/L"Build").lexically_normal();
    if(!normalizedPathKey(root).starts_with(normalizedPathKey(build)+L"\\")||!fs::create_directory(root))return 2;
    g_labRoot=root;g_dataRoot=root/L"data";g_worker=root/L"SteamArtworkLab.exe";
    fs::copy_file(fs::absolute(argv[0]),g_worker);
    fs::create_directory(g_dataRoot);
    std::ofstream(g_dataRoot/L"data-root.json")<<json{{"schemaVersion",2},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"createdAt",1}}.dump();
    const auto executable=root/L"Game.exe";
    std::ofstream(executable).put('x');
    const auto pending=workspaceJobsRoot()/L"workspace-identity-search-pending";
    const auto published=workspaceJobsRoot()/L"workspace-identity-search";
    const auto empty=[](const fs::path& path){return !fs::exists(path)||fs::is_empty(path);};
    const auto staged=[&]{
        if(fs::exists(pending))for(const auto& dir:fs::directory_iterator(pending))
            if(fs::exists(dir.path()/L"fixture"/L"manifest.json"))return true;
        return false;
    };
    const auto search=[&](const char* query,const std::function<bool()>& current,const std::function<bool()>& worker){
        const auto reply=executeWorkspaceCommand("searchIdentity",{{"executable",toUtf8(executable.wstring())},{"query",query}},
            nullptr,nullptr,{},current,{},worker);
        joinHostBackgroundTasks();
        return reply.at("pending")==true;
    };
    const auto ready=[]{return true;};
    json cases=json::array();
    bool passed=true;
    const auto check=[&](const char* name,auto&& action){
        try {const bool ok=action();cases.push_back({{"name",name},{"passed",ok}});passed=passed&&ok;}
        catch(const std::exception& e){cases.push_back({{"name",name},{"passed",false},{"error",e.what()}});passed=false;}
    };
    check("search requires original permit",[&]{
        try{search("initial",{},ready);}catch(const std::runtime_error& e){
            return std::string_view(e.what())=="media-power-superseded"&&workspaceMediaCapturesPower("searchIdentity")&&empty(published)&&empty(pending);
        }
        return false;
    });
    check("in-flight revocation never publishes worker output",[&]{
        bool observed=false;
        return search("slow",ready,[&]{observed=observed||staged();return !observed;})&&observed&&empty(published)&&empty(pending);
    });
    check("late result stays out of history",[&]{
        bool observed=false;
        return search("complete",[&]{observed=observed||staged();return !observed;},ready)&&observed&&empty(published)&&empty(pending);
    });
    check("fresh search publishes once and removes staging",[&]{
        return search("complete",ready,ready)&&!empty(published)&&empty(pending)&&
            std::distance(fs::directory_iterator(published),fs::directory_iterator{})==1&&
            fs::exists(fs::directory_iterator(published)->path()/L"fixture"/L"manifest.json");
    });
    check("queued identity results keep their original permit through window delivery",[&]{
        const auto window=CreateWindowExW(0,L"STATIC",L"",0,0,0,0,0,HWND_MESSAGE,nullptr,nullptr,nullptr);
        if(!window)return false;
        g_window=window;
        struct WindowCleanup {
            HWND window;
            ~WindowCleanup(){stopWorkspaceResultPosting(window);g_window=nullptr;DestroyWindow(window);}
        } cleanup{window};
        const auto take=[&]{
            MSG message{};
            if(!PeekMessageW(&message,window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_REMOVE))
                throw std::runtime_error("identity result not queued");
            return std::unique_ptr<AsyncResult>(reinterpret_cast<AsyncResult*>(message.lParam));
        };
        const auto launch=[&](const char* query,const std::function<bool()>& current){
            return executeWorkspaceCommand("searchIdentity",{{"executable",toUtf8(executable.wstring())},{"query",query}},
                nullptr,nullptr,{},current,{},ready);
        };
        const auto oldPermit=std::make_shared<std::atomic<bool>>(true);
        const auto old=launch("old publication",[oldPermit]{return oldPermit->load();});
        joinHostBackgroundTasks();
        auto oldStarted=take(),oldDone=take();
        if(oldStarted->message.value("event","")!="identity-search-started"||
            oldDone->message.value("event","")!="identity-search-complete"||!oldDone->message.contains("candidates"))return false;
        oldPermit->store(false);
        const auto next=launch("new publication",ready);
        joinHostBackgroundTasks();
        auto started=take(),done=take();
        const auto freshMessage=done->message;
        settleIdentitySearchDelivery(*oldStarted);
        settleIdentitySearchDelivery(*oldDone);
        settleIdentitySearchDelivery(*started);
        settleIdentitySearchDelivery(*done);
        return oldStarted->message.is_null()&&oldDone->message.value("event","")=="identity-search-failed"&&
            oldDone->message.value("error","")=="media-power-superseded"&&oldDone->message.value("cancelled",false)&&
            oldDone->message.at("jobId")==old.at("jobId")&&oldDone->message.at("generation")==old.at("generation")&&
            !oldDone->message.contains("candidates")&&!oldDone->message.contains("outputDirectory")&&
            started->message.value("event","")=="identity-search-started"&&
            done->message==freshMessage&&done->message.value("event","")=="identity-search-complete"&&
            done->message.at("jobId")==next.at("jobId")&&done->message.at("generation")==next.at("generation");
    });
    check("queued artwork search checks the original shared publication",[&]{
        namespace power=custom_steam_library::workspacePower;
        g_shuttingDown=false;
        const DWORD pid=GetCurrentProcessId();
        const auto name=L"Local\\YeManCC.RecoveryState."+std::to_wstring(pid);
        const HANDLE mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(power::Snapshot),name.c_str());
        if(!mapping)return false;
        auto* view=static_cast<power::Snapshot*>(MapViewOfFile(mapping,FILE_MAP_WRITE,0,0,sizeof(power::Snapshot)));
        const auto window=CreateWindowExW(0,L"STATIC",L"",0,0,0,0,0,HWND_MESSAGE,nullptr,nullptr,nullptr);
        struct Cleanup {
            HWND window;power::Snapshot* view;HANDLE mapping;
            ~Cleanup(){if(window){stopWorkspaceResultPosting(window);g_window=nullptr;DestroyWindow(window);}if(view)UnmapViewOfFile(view);CloseHandle(mapping);}
        } cleanup{window,view,mapping};
        FILETIME birth{},exit{},kernel{},user{};
        if(!window||!view||!GetProcessTimes(GetCurrentProcess(),&birth,&exit,&kernel,&user))return false;
        g_window=window;
        view->magic=power::snapshotMagic;view->version=1;view->sequence=2;view->pid=pid;
        view->birth=(std::uint64_t{birth.dwHighDateTime}<<32)|birth.dwLowDateTime;
        view->heartbeat=GetTickCount64();
        view->projection={};view->projection.power.generation=7;
        view->projection.power.flags=power::kKnown|power::kHardwareAllowed;
        std::atomic<std::uint64_t> revision{0};
        power::RecoveryBoundaryMirror owner;
        if(!owner.attach(&view->boundary,&view->publication,&revision))return false;
        view->boundary.publicationStamp=owner.sample();
        const auto package=fs::absolute(argv[0]).parent_path();
        const auto request=[&](uint64_t id,const char* slot,const auto& permit){
            startArtworkTask(id,"searchArtwork",{{"query","fixture"},{"type",slot}},permit);
            joinHostBackgroundTasks();
            MSG message{};
            if(!PeekMessageW(&message,window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_REMOVE))
                throw std::runtime_error("artwork result not queued");
            return std::unique_ptr<AsyncResult>(reinterpret_cast<AsyncResult*>(message.lParam));
        };
        const auto old=power::capture(pid,package);
        if(!old)return false;
        const auto searchReply=[](const char* command,const auto& permit){
            AsyncResult reply;
            if(workspaceArtworkSearchReply(command))reply.artworkSearchPower=permit;
            reply.message={{"kind","response"},{"id",84},{"ok",true},{"jobId","video"},{"generation",1},
                {"result",{{"candidates",json::array()},{"searchToken","offer"}}}};
            return reply;
        };
        auto steam=searchReply("mediaSearchVideos",old),console=searchReply("mediaSearchConsoleVideos",old);
        auto download=searchReply("mediaDownloadConsoleVideo",old),selection=searchReply("mediaSelectVideo",old);
        const auto originalSteam=steam.message,originalConsole=console.message,originalDownload=download.message,originalSelection=selection.message;
        auto horizontal=request(81,"long",old),wallpaper=request(82,"wallpaper",old);
        if(!horizontal->message.value("ok",false)||!wallpaper->message.value("ok",false))return false;
        owner.advancePublication(revision);
        if(old->current()||power::capture(pid,package))return false;
        const auto pendingOriginal=horizontal->message;
        settleArtworkSearchDelivery(*horizontal);
        view->projection.power.publicationRevision=revision.load();
        const auto fresh=power::capture(pid,package);
        if(!fresh||old->current())return false;
        auto next=request(83,"wallpaper",fresh);
        auto freshOriginal=next->message;
        freshOriginal.at("result")["artworkSearchPower"]=fresh->publicationKey();
        const auto wallpaperOriginal=wallpaper->message;
        settleArtworkSearchDelivery(*wallpaper);
        settleArtworkSearchDelivery(*next);
        settleArtworkSearchDelivery(steam);settleArtworkSearchDelivery(console);
        settleArtworkSearchDelivery(download);settleArtworkSearchDelivery(selection);
        auto freshVideo=searchReply("mediaSearchVideos",fresh);
        settleArtworkSearchDelivery(freshVideo);
        const auto stale=[](const json& before,const json& after){return !after.value("ok",true)&&after.value("cancelled",false)&&
            after.value("error","")=="media-power-superseded"&&!after.contains("result")&&after.at("id")==before.at("id")&&
            after.at("jobId")==before.at("jobId")&&after.at("generation")==before.at("generation");};
        return stale(pendingOriginal,horizontal->message)&&stale(wallpaperOriginal,wallpaper->message)&&
            stale(originalSteam,steam.message)&&stale(originalConsole,console.message)&&
            download.message==originalDownload&&selection.message==originalSelection&&
            freshVideo.message.at("result").at("artworkSearchPower")==fresh->publicationKey()&&
            next->message==freshOriginal&&next->message.at("result").at("candidates").at(0).at("type")=="wallpaper";
    });
    std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';
    return passed?0:1;
}
