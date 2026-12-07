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
constexpr ULONG_PTR testReenteredTag=0x594D46F0;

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
    const std::wstring command=action==Action::ManualScan?L"libraryManualScanFeedback":action==Action::SteamCardCommit?L"librarySteamCardCommitFeedback":action==Action::ScanRootRemoval?L"libraryScanRootRemovalFeedback":action==Action::LaunchFile?L"libraryLaunchFileFeedback":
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
    const auto save=[](const json& operations){return executeWorkspaceCommand("saveEditor",{{"operations",operations}},nullptr,nullptr,{},[]{return true;});};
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
    const auto identity=[](const char* steamId,bool cleared=false){return json{{"steamId",steamId},{"igdbId",""},{"idCleared",cleared}};};
    const auto clear=[&](const json& baseline){return json{{"command","clearManualSteamId"},
        {"arguments",{{"executable",exe},{"editorExpectedIdentity",baseline}}}};};
    const auto setId=[&](const json& baseline,const char* steamId){return json{{"command","identifyOne"},
        {"arguments",{{"executable",exe},{"editorExpectedIdentity",baseline},{"steamId",steamId},{"manualName","stale title"}}}};};
    auto legacy=key;std::replace(legacy.begin(),legacy.end(),'\\','/');
    auto document=readJson(file,json::object());
    auto original=document["items"][key];original["steamId"]=620;original["futureAnnotation"]="keep";
    document["items"].erase(key);document["items"][legacy]=original;
    writeJsonWithLocalBackup(file,document,false);
    const auto originalBytes=readText(file,64*1024,true);
    for(const auto& operation:{clear(identity("621")),setId(identity("621"),"400")}){
        bool rejected=false;try{(void)save(json::array({operation}));}catch(const std::runtime_error& e){rejected=std::string_view(e.what()).find("游戏标识已变化")!=std::string_view::npos;}
        check(rejected&&readText(file,64*1024,true)==originalBytes,"stale identity overwrote another writer");
    }
    check(!save(json::array({setId(identity("620"),"620")})).contains("editorSaveFeedback")&&readText(file,64*1024,true)==originalBytes,"same ID started another write");
    const auto cleared=save(json::array({title("Partial name","Concurrent title"),clear(identity("620"))}));
    check(cleared.at("editorSaveFeedback")==json{{"operations",2},{"changed",2}},"mixed name and clear did not prove both writes");
    const auto tombstone=readJson(file,json::object()).at("items").at(key);
    check(editorManualIdentityState(tombstone)==identity("",true)&&tombstone.at("futureAnnotation")=="keep"&&
        tombstone.at("name")=="Concurrent title","clear lost a retained alias field or failed to persist the tombstone");
    check(!save(json::array({clear(identity("",true))})).contains("editorSaveFeedback"),"repeated clear sounded");
    wchar_t module[MAX_PATH]{};
    const auto moduleLength=GetModuleFileNameW(nullptr,module,MAX_PATH);
    check(moduleLength&&moduleLength<MAX_PATH,"cannot resolve isolated worker fixture");
    const auto oldWorker=g_worker;g_worker=fs::path(module);
    // The fixture has no worker entry for these arguments; no provider or Steam process runs.
    const auto accepted=save(json::array({setId(identity("",true),"400")}));
    joinHostBackgroundTasks();g_worker=oldWorker;
    check(accepted.at("editorSaveFeedback")==json{{"operations",1},{"changed",1}},"durable ID selection lacked receipt");
    const auto result=readJson(file,json::object()).at("items").at(key);
    check(editorManualIdentityState(result)==identity("400")&&result.at("name")=="Concurrent title"&&
        result.at("futureAnnotation")=="keep","ID-only save overwrote independent configuration");
    const auto configFile=g_dataRoot/L"config"/L"library-config.json";
    const auto dirKey=toUtf8(workspaceBucketPathKey(root.wstring()));
    auto dirAlias=dirKey;std::replace(dirAlias.begin(),dirAlias.end(),'\\','/');
    auto buckets=custom_steam_library::config::defaults(true);
    buckets["manualBuckets"]={{dirAlias,{{"gameDirectory",directory},{"bucket","non-game"},{"futureField",7}}},
        {key,{{"gameDirectory",directory},{"bucket","non-game"}}},
        {"G:\\unrelated",{{"bucket","unclassified"}}}};
    writeJsonWithLocalBackup(configFile,buckets,false);
    const auto category=[&](const char* expected,const char* next){return json{{"command","setBucket"},
        {"arguments",{{"gameDirectory",directory},{"expectedPrimary",exe},{"editorExpectedBucket",expected},{"bucket",next}}}};};
    const auto rejectBucket=[&](const json& op){
        const auto before=readText(configFile,64*1024,true);
        bool rejected=false;try{(void)save(json::array({op}));}catch(const std::runtime_error&){rejected=true;}
        check(rejected&&readText(configFile,64*1024,true)==before,"conflicting bucket write touched active configuration");
    };
    rejectBucket(category("auto","not-in-steam"));
    const auto changedBucket=save(json::array({title("Concurrent title","Title and bucket"),category("non-game","auto")}));
    check(changedBucket.at("editorSaveFeedback")==json{{"operations",2},{"changed",2}},"mixed category change lacked receipt");
    auto persisted=readJson(configFile,json::object());
    const auto& rows=persisted.at("manualBuckets");
    check(rows.at(dirKey).at("bucket")=="auto"&&rows.at(dirAlias).at("bucket")=="auto"&&rows.at(dirAlias).at("futureField")==7&&
        rows.at(key).at("bucket")=="auto"&&rows.at("G:\\unrelated")==buckets["manualBuckets"]["G:\\unrelated"],"auto category resurrected an alias or overrode another game");
    const auto sameBytes=readText(configFile,64*1024,true);
    check(!save(json::array({category("auto","auto")})).contains("editorSaveFeedback")&&readText(configFile,64*1024,true)==sameBytes,"no-op bucket rewrote config");
    persisted["manualBuckets"][dirAlias]["bucket"]="unclassified";writeJsonWithLocalBackup(configFile,persisted,false);
    rejectBucket(category("auto","not-in-steam"));
    persisted["manualBuckets"][dirAlias]["bucket"]="auto";
    persisted["manualBuckets"][key].erase("gameDirectory");persisted["manualBuckets"][key]["bucket"]="non-game";
    writeJsonWithLocalBackup(configFile,persisted,false);
    rejectBucket(category("auto","not-in-steam"));
    check(changedBucket.at("config").at("manualBuckets").at(dirKey).at("gameDirectory")==directory,"bucket snapshot did not bind the saved row to its card");
    const auto nextExe=root/L"Alternate.exe";
    const json primary={{"schemaVersion",1},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"gameDirectory",directory},
        {"previousExecutable",exe},{"executable",toUtf8(nextExe.wstring())},{"changed",true}};
    const auto line=[](const json& value){return "LIBRARY_EDITOR_PRIMARY_JSON: "+value.dump()+"\r\n";};
    const auto read=[&](std::string output,DWORD result=0){return readEditorPrimaryChange({result,std::move(output)},root,game,nextExe);};
    check(read("TARGETED_STATE_PUBLISHED: true\r\n"+line(primary))==true,"Valid primary receipt not accepted");
    check(!read("TARGETED_STATE_PUBLISHED: true\n")&&!read(line(primary),2)&&!read(line(primary)+line(primary))&&
        !read(line(primary)+"WORKER_OUTPUT_TRUNCATED")&&!read(line(primary).substr(0,line(primary).size()-2)),"Missing or malformed primary output trusted");
    for(const auto* field:{"dataRoot","gameDirectory","previousExecutable","executable","changed"}){
        auto foreign=primary;foreign[field]="wrong";
        check(!read(line(foreign)),"Primary receipt accepted a foreign operation");
    }
    auto unchanged=primary;unchanged["previousExecutable"]=toUtf8(nextExe.wstring());unchanged["changed"]=false;
    check(readEditorPrimaryChange({0,line(unchanged)},root,nextExe,nextExe)==false,"Same EXE was not identified as unchanged");
    std::cout<<"EDITOR_SAVE_NATIVE_WRITES_OK\n";
}
void writeFixtureArtwork(const fs::path& image) {
    BITMAPFILEHEADER file{};BITMAPINFOHEADER info{};
    info.biSize=sizeof(info);info.biWidth=320;info.biHeight=400;info.biPlanes=1;info.biBitCount=24;info.biSizeImage=320*400*3;
    file.bfType=0x4d42;file.bfOffBits=sizeof(file)+sizeof(info);file.bfSize=file.bfOffBits+info.biSizeImage;
    std::ofstream bmp(image,std::ios::binary);
    bmp.write(reinterpret_cast<const char*>(&file),sizeof(file));bmp.write(reinterpret_cast<const char*>(&info),sizeof(info));
    const std::string pixels(info.biSizeImage,'b');bmp.write(pixels.data(),pixels.size());
}
void checkArtworkWrites(const fs::path& root) {
    g_labRoot=root;g_dataRoot=root/L"data";
    check(fs::create_directories(g_dataRoot),"Artwork fixture requires a fresh root");
    std::ofstream(g_dataRoot/L"data-root.json")<<json{{"schemaVersion",1},{"dataRoot",toUtf8(g_dataRoot.wstring())}}.dump();
    const auto directory=root/L"Game",game=directory/L"Game.exe",image=root/L"cover.bmp";
    fs::create_directories(directory);std::ofstream(game)<<"fixture only";
    writeFixtureArtwork(image);
    const auto dir=toUtf8(directory.wstring()),exe=toUtf8(game.wstring()),key=toUtf8(normalizedPathKey(game));
    writeJsonWithLocalBackup(g_dataRoot/L"state"/L"library-scan.json",{{"schemaVersion",1},{"games",json::array({
        {{"gameDirectory",dir},{"primaryExecutable",exe},{"status","ready"}}
    })}},false);
    const auto path=g_dataRoot/L"config"/L"manual-overrides.json";
    const json original={{"schemaVersion",1},{"items",{{exe,{{"cover",{{"file","old-cover"}}},{"name","Old title"}}}}}};
    writeJsonWithLocalBackup(path,original,false);
    const auto artwork=[&](const json& source,const json& changes){
        json a={{"gameDirectory",dir},{"executable",exe},{"editorArtworkTargetAppId",""}};
        a.update(changes);
        json slots=json::object();
        for(const auto* slot:editorArtworkSlots){
            std::string clear=slot;clear[0]=static_cast<char>(std::toupper(clear[0]));
            if(a.contains(std::string(slot)+"Path")||a.contains("clear"+clear))slots[slot]=true;
        }
        a["editorExpectedArtwork"]=editorArtworkBaseline(source,game,"",slots);
        return json{{"command","saveArtworkOverride"},{"arguments",a}};
    };
    const auto save=[](const json& operations){return executeWorkspaceCommand("saveEditor",{{"operations",operations}},nullptr,nullptr,{},[]{return true;});};
    const auto reject=[&](const json& op){
        const auto before=readText(path,1u<<20,true);bool rejected=false;
        try{(void)save(json::array({op}));}catch(const std::runtime_error&){rejected=true;}
        check(rejected&&readText(path,1u<<20,true)==before,"Stale artwork operation changed active configuration");
    };
    const auto change=artwork(original,{{"coverPath",toUtf8(image.wstring())},{"clearLong",true}});
    auto concurrent=original;concurrent["items"][exe]["cover"]["file"]="newer-cover";
    writeJsonWithLocalBackup(path,concurrent,false);reject(change);
    concurrent=original;concurrent["items"][exe]["wallpaperSourceRevision"]="keep-other-slot";
    writeJsonWithLocalBackup(path,concurrent,false);
    const json title={{"command","saveManualName"},{"arguments",{{"executable",exe},{"name","New title"},{"editorExpectedName","Old title"}}}};
    const auto saved=save(json::array({title,change}));
    check(saved.at("editorSaveFeedback")==json{{"operations",2},{"changed",2}},"Verified artwork batch did not reach the Host receipt");
    const auto& receipt=saved.at("artworkSave");
    const auto& slots=receipt.at("slots");
    const auto active=readJson(path,json::object()),row=active.at("items").at(key);
    const fs::path isolated(toWide(jsonStringOr(row.at("cover"),"portableFile")));
    check(receipt.at("key")==key&&slots.at("cover")==editorArtworkSlot(row,"cover")&&slots.at("long").at("policy")=="deleted"&&
        row.at("wallpaperSourceRevision")=="keep-other-slot"&&row.at("name")=="New title"&&
        readText(isolated,1u<<20,true)==readText(image,1u<<20,true),"Artwork receipt did not match the saved file and slots");
    const auto sameBytes=readText(path,1u<<20,true);
    check(!save(json::array({artwork(active,{{"clearLong",true}})})).contains("editorSaveFeedback")&&
        readText(path,1u<<20,true)==sameBytes,"Repeated deletion rewrote or sounded");
    reject(change);
    auto foreign=artwork(active,{{"clearCover",true}});foreign["arguments"]["gameDirectory"]=toUtf8(root.wstring());reject(foreign);
    const auto wallpaper=save(json::array({artwork(active,{{"clearWallpaper",true}})}));
    check(wallpaper.at("artworkSave").at("slots").at("wallpaper").at("policy")=="deleted"&&
        wallpaper.at("artworkSave").at("slots").at("wallpaper").at("revision")!="keep-other-slot","Wallpaper deletion lost its revision");
    std::cout<<"EDITOR_ARTWORK_NATIVE_WRITES_OK\n";
}
void checkPrimaryWrites(const fs::path& root,const fs::path& worker) {
    g_labRoot=root;g_worker=worker;g_dataRoot=root/L"data";
    check(fs::is_regular_file(g_worker)&&fs::create_directories(g_dataRoot),"Primary fixture requires a worker and fresh root");
    namespace power=custom_steam_library::workspacePower;
    const auto pid=GetCurrentProcessId();
    const auto mappingName=L"Local\\YeManCC.RecoveryState."+std::to_wstring(pid);
    struct Publisher {
        std::atomic<uint64_t> revision{1};
        power::RecoveryBoundaryMirror owner;
        HANDLE mapping=nullptr;
        power::Snapshot* view=nullptr;
        ~Publisher(){if(view){owner.detach(&view->boundary);UnmapViewOfFile(view);}if(mapping)CloseHandle(mapping);}
    } publisher;
    publisher.mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(power::Snapshot),mappingName.c_str());
    check(publisher.mapping&&GetLastError()!=ERROR_ALREADY_EXISTS,"Owned primary publisher unavailable");
    publisher.view=static_cast<power::Snapshot*>(MapViewOfFile(publisher.mapping,FILE_MAP_WRITE,0,0,sizeof(power::Snapshot)));
    auto* view=publisher.view;
    FILETIME birth{},exit{},kernel{},user{};
    check(view&&GetProcessTimes(GetCurrentProcess(),&birth,&exit,&kernel,&user),"Cannot bind primary fixture process");
    view->magic=power::snapshotMagic;view->version=1;view->pid=pid;
    view->birth=(uint64_t{birth.dwHighDateTime}<<32)|birth.dwLowDateTime;
    check(publisher.owner.attach(&view->boundary,&view->publication,&publisher.revision),"Cannot attach primary fixture publication");
    const auto workerRoot=custom_steam_library::applicationRootFromExecutable(worker);
    const auto saveWithPower=[&](const json& operations){
        auto* sequence=reinterpret_cast<volatile LONG*>(&view->sequence);
        InterlockedIncrement(sequence);
        view->heartbeat=GetTickCount64();view->projection={};view->projection.power.generation=1;
        view->projection.power.flags=power::kKnown|power::kHardwareAllowed;
        view->projection.power.publicationRevision=publisher.revision.load();view->boundary.publicationStamp=publisher.owner.sample();
        InterlockedIncrement(sequence);
        const auto permit=power::capture(pid,workerRoot);
        check(permit&&permit->current(),"Run the primary fixture as YeManCC.exe with the Worker in the same private package");
        return executeWorkspaceCommand("saveEditor",{{"operations",operations}},nullptr,nullptr,{},
            [permit]{return permit->current();},permit->publicationKey(),[permit]{return permit->workerCurrent();});
    };
    check(SetEnvironmentVariableW(L"YEMAN_STEAM_BIG_PICTURE_DATA_ROOT",g_dataRoot.c_str())!=FALSE,"Cannot isolate primary worker data");
    std::ofstream(g_dataRoot/L"data-root.json")<<json{{"schemaVersion",1},{"dataRoot",toUtf8(g_dataRoot.wstring())}}.dump();
    const auto directory=root/L"Game",old=directory/L"Game.exe",next=directory/L"Alternate.exe";
    fs::create_directories(directory);
    std::ofstream(old)<<"fixture only";std::ofstream(next)<<"fixture only";
    const auto dir=toUtf8(directory.wstring()),oldExe=toUtf8(old.wstring()),newExe=toUtf8(next.wstring());
    const auto inventory=g_dataRoot/L"state"/L"library-scan.json";
    writeJsonWithLocalBackup(inventory,{{"schemaVersion",1},{"games",json::array({
        {{"gameDirectory",dir},{"primaryExecutable",oldExe},{"status","ready"}}
    })}},false);
    const auto save=[&](const std::string& previous,const std::string& executable,const json& name=json(nullptr)){
        auto operations=json::array({{{"command","setPrimary"},{"arguments",{{"gameDirectory",dir},{"executable",executable},{"previousExecutable",previous}}}}});
        if(name.is_object())operations.push_back({{"command","saveManualName"},{"arguments",name}});
        return saveWithPower(operations);
    };
    const auto saved=save(oldExe,newExe);
    check(saved.at("editorSaveFeedback")==json{{"operations",1},{"changed",1}},"Real Worker change was not accepted by Host");
    const auto key=toUtf8(normalizedPathKey(directory));
    const auto& lock=saved.at("config").at("manualPrimary").at(key);
    const auto& row=saved.at("library").at("games").at(0);
    check(lock.at("exe")==newExe&&lock.at("locked")==true&&lock.at("protectedFromAutomaticOverwrite")==true&&
        row.at("primaryExecutable")==newExe&&row.at("selectionSource")=="manual"&&row.at("selectionLocked")==true,"Primary readback not locked on both sides");
    check(!save(newExe,newExe).contains("editorSaveFeedback"),"Same primary sounded");
    const auto original=readText(inventory,64*1024,true);
    bool refused=false;try{(void)save(oldExe,oldExe);}catch(const std::runtime_error&){refused=true;}
    check(refused&&readText(inventory,64*1024,true)==original,"Stale primary save changed the inventory");
    const auto overridesPath=g_dataRoot/L"config"/L"manual-overrides.json";
    auto alias=oldExe;std::replace(alias.begin(),alias.end(),'\\','/');
    auto overrides=json{{"schemaVersion",1},{"items",{{alias,{{"name","Independent"},{"steamId",620},{"unknown","preserve"}}}}}};
    writeJsonWithLocalBackup(overridesPath,overrides,false);
    json name={{"gameDirectory",dir},{"executable",oldExe},{"name","Explicit change"},{"editorExpectedName","Independent"}};
    auto foreign=name;foreign["executable"]=newExe;
    refused=false;try{(void)save(newExe,oldExe,foreign);}catch(const std::runtime_error&){refused=true;}
    check(refused&&readText(inventory,64*1024,true)==original,"Mismatched name target changed the primary");
    auto unguarded=name;unguarded.erase("editorExpectedName");
    refused=false;try{(void)save(newExe,oldExe,unguarded);}catch(const std::runtime_error&){refused=true;}
    check(refused&&readText(inventory,64*1024,true)==original,"An unguarded mixed name changed the primary");
    overrides["items"][alias]["name"]="External edit";
    writeJsonWithLocalBackup(overridesPath,overrides,false);
    const auto changedBytes=readText(overridesPath,64*1024,true);
    std::string reason;
    try{(void)save(newExe,oldExe,name);}catch(const std::runtime_error& error){reason=error.what();}
    check(reason.find("主程序已保存")!=std::string::npos&&readText(overridesPath,64*1024,true)==changedBytes&&
        readJson(inventory,json::object()).at("games").at(0).at("primaryExecutable")==oldExe,"Name conflict lost the concurrent alias or hid a partial commit");
    // A reopened editor sees the current primary and the external name.
    name["editorExpectedName"]="External edit";
    const auto retry=executeWorkspaceCommand("saveEditor",{{"operations",json::array({{{"command","saveManualName"},{"arguments",name}}})}},nullptr,nullptr,{},[]{return true;});
    check(retry.at("editorSaveFeedback")==json{{"operations",1},{"changed",1}}&&
        readJson(overridesPath,json::object()).at("items").at(toUtf8(normalizedPathKey(old)))==json{
            {"name","Explicit change"},{"steamId",620},{"unknown","preserve"},{"source","manual"},
            {"updatedAt",retry.at("manualOverrides").at("items").at(toUtf8(normalizedPathKey(old))).at("updatedAt")}},"Explicit retry did not retain independent alias fields");
    name["executable"]=newExe;name["editorExpectedName"]="";
    const auto mixed=save(oldExe,newExe,name);
    check(mixed.at("editorSaveFeedback")==json{{"operations",2},{"changed",2}}&&
        mixed.at("manualOverrides").at("items").at(toUtf8(normalizedPathKey(next))).at("name")=="Explicit change","Mixed primary and name save did not produce a complete readback");

    const auto commit=[&](const json& operations){return saveWithPower(operations);};
    const auto primary=[&](const std::string& previous,const std::string& executable){return json{{"command","setPrimary"},
        {"arguments",{{"gameDirectory",dir},{"executable",executable},{"previousExecutable",previous}}}};};
    const auto emptyIdentity=editorManualIdentityState(json::object());
    const auto clear=[&](const std::string& executable,const json& baseline){return json{{"command","clearManualSteamId"},
        {"arguments",{{"gameDirectory",dir},{"executable",executable},{"editorExpectedIdentity",baseline}}}};};
    const auto reject=[&](const json& operations,std::string_view expected){
        std::string reason;
        try{(void)commit(operations);}catch(const std::runtime_error& error){reason=error.what();}
        check(reason.find(expected)!=std::string::npos,"Unexpected result for rejected mixed save");
    };
    const auto beforeIdentity=readText(overridesPath,64*1024,true),beforeInventory=readText(inventory,64*1024,true);
    auto unbound=clear(oldExe,emptyIdentity);unbound["arguments"].erase("editorExpectedIdentity");
    const auto opening=primary(newExe,oldExe),pending=clear(oldExe,emptyIdentity);
    reject(json::array({opening,clear(newExe,emptyIdentity)}),"目标与所选主程序不一致");
    reject(json::array({opening,unbound}),"缺少唯一的候选主程序 AppID 基线");
    reject(json::array({opening,pending,pending}),"缺少唯一的候选主程序 AppID 基线");
    check(readText(inventory,64*1024,true)==beforeInventory&&readText(overridesPath,64*1024,true)==beforeIdentity,
        "Invalid identity batch changed the inventory or configuration");
    reject(json::array({opening,pending}),"主程序已保存");
    const auto oldKey=toUtf8(normalizedPathKey(old)),newKey=toUtf8(normalizedPathKey(next));
    check(readJson(inventory,json::object()).at("games").at(0).at("primaryExecutable")==oldExe&&
        readText(overridesPath,64*1024,true)==beforeIdentity,"A stale ID transfer changed the target ID or omitted the primary write");
    name["executable"]=newExe;name["editorExpectedName"]="Explicit change";name["name"]="Foreign title";
    reject(json::array({{{"command","saveManualName"},{"arguments",name}}}),"游戏编辑目标已变化");
    reject(json::array({clear(newExe,emptyIdentity)}),"游戏编辑目标已变化");
    check(readText(overridesPath,64*1024,true)==beforeIdentity,"An out-of-inventory name or AppID target was modified");

    // The target has a legacy alias containing an IGDB ID and unrelated fields.
    auto identityDocument=readJson(overridesPath,json::object());
    auto newAlias=newExe;std::replace(newAlias.begin(),newAlias.end(),'\\','/');
    identityDocument["items"][newAlias]=identityDocument.at("items").at(newKey);
    identityDocument["items"].erase(newKey);
    identityDocument["items"][newAlias]["igdbId"]=83;
    identityDocument["items"][newAlias]["keep"]="independent field";
    writeJsonWithLocalBackup(overridesPath,identityDocument,false);
    const auto baseline=editorManualIdentityState(identityDocument.at("items").at(newAlias));
    name["name"]="Current title";
    const auto cleared=commit(json::array({primary(oldExe,newExe),{{"command","saveManualName"},{"arguments",name}},clear(newExe,baseline)}));
    const auto stored=readJson(overridesPath,json::object()).at("items");
    const auto after=stored.at(newKey);
    const auto tombstone=editorManualIdentityState(json{{"idCleared",true}});
    check(cleared.at("editorSaveFeedback")==json{{"operations",3},{"changed",3}}&&
        editorManualIdentityState(after)==tombstone&&after.at("name")=="Current title"&&after.at("keep")=="independent field"&&
        stored.at(oldKey).at("steamId")==620,"Mixed name and clear lost the target alias, source AppID or batch receipt");
    auto storedId=clear(oldExe,editorManualIdentityState(stored.at(oldKey)));
    storedId["command"]="identifyOne";storedId["arguments"]["steamId"]="620";
    const auto sameId=commit(json::array({primary(newExe,oldExe),storedId}));
    check(sameId.at("editorSaveFeedback")==json{{"operations",2},{"changed",1}}&&
        sameId.at("manualOverrides").at("items").at(oldKey).at("steamId")==620,"Current target AppID was re-written or not verified");

    const auto image=root/L"original-cover.bmp";
    writeFixtureArtwork(image);
    auto transferDocument=readJson(overridesPath,json::object());
    const json priorLaunch={{"mode","direct"},{"source",""},{"workingDirectory",""},{"command","Alternate.exe --existing"}};
    const json independentLong={{"file","independent-wide.bmp"}};
    transferDocument["items"][newKey]["long"]=independentLong;
    transferDocument["items"][newKey]["artworkProtection"]["long"]="manual";
    transferDocument["items"][newAlias]["launchConfiguration"]=priorLaunch;
    writeJsonWithLocalBackup(overridesPath,transferDocument,false);
    const auto art=[&](const json& original){return json{{"command","saveArtworkOverride"},{"arguments",{
        {"gameDirectory",dir},{"executable",newExe},{"coverPath",toUtf8(image.wstring())},{"clearWallpaper",true},
        {"editorArtworkTargetAppId",""},{"editorExpectedArtwork",editorArtworkBaseline(original,next,"",{{"cover",true},{"wallpaper",true}})}}}};};
    const auto launch=[&](const json& original,const json& settings){return json{{"command","saveLaunchConfiguration"},{"arguments",{
        {"gameDirectory",dir},{"executable",newExe},{"configuration",settings},{"editorExpectedLaunch",original}}}};};
    auto nextLaunch=priorLaunch;nextLaunch["command"]="Alternate.exe --new";
    const auto switchToAlternate=primary(oldExe,newExe);
    auto foreignArt=art(transferDocument);foreignArt["arguments"]["executable"]=oldExe;
    auto unguardedLaunch=launch(priorLaunch,nextLaunch);unguardedLaunch["arguments"].erase("editorExpectedLaunch");
    const auto beforeTransferInventory=readText(inventory,1u<<20,true);
    reject(json::array({switchToAlternate,foreignArt}),"目标与所选主程序不一致");
    reject(json::array({switchToAlternate,unguardedLaunch}),"缺少唯一的候选主程序启动配置基线");
    check(readText(inventory,1u<<20,true)==beforeTransferInventory,"Invalid artwork or launch batch changed the primary");

    auto concurrentArt=transferDocument;concurrentArt["items"][newKey]["wallpaperSourceRevision"]="external-revision";
    writeJsonWithLocalBackup(overridesPath,concurrentArt,false);
    const auto concurrentArtBytes=readText(overridesPath,1u<<20,true);
    reject(json::array({switchToAlternate,art(transferDocument)}),"素材已变化");
    check(readText(overridesPath,1u<<20,true)==concurrentArtBytes&&
        readJson(inventory,json::object()).at("games").at(0).at("primaryExecutable")==newExe,"Artwork conflict changed the target or did not publish the primary");
    (void)commit(json::array({primary(newExe,oldExe)}));
    const auto completed=commit(json::array({switchToAlternate,art(concurrentArt),launch(priorLaunch,nextLaunch)}));
    const auto result=readJson(overridesPath,json::object()).at("items").at(newKey);
    const auto copied=fs::path(toWide(jsonStringOr(result.at("cover"),"portableFile")));
    check(completed.at("editorSaveFeedback")==json{{"operations",3},{"changed",3}}&&result.at("long")==independentLong&&
        completed.at("artworkSave").at("slots").at("cover")==editorArtworkSlot(result,"cover")&&
        result.at("artworkProtection").at("wallpaper")=="deleted"&&result.at("wallpaperSourceRevision")!="external-revision"&&
        readText(copied,1u<<20,true)==readText(image,1u<<20,true)&&result.at("launchConfiguration")==nextLaunch&&
        completed.at("launchConfigurations").at(newExe)==nextLaunch,"Mixed artwork and launch readback lost target fields or changed the wrong file");

    (void)commit(json::array({primary(newExe,oldExe)}));
    const auto afterTransferBytes=readText(overridesPath,1u<<20,true);
    reject(json::array({switchToAlternate,launch(priorLaunch,priorLaunch)}),"启动配置已变化");
    check(readText(overridesPath,1u<<20,true)==afterTransferBytes&&!fs::exists(directory/L"StartGame.vbs"),
        "Stale launch baseline rewrote the current settings or script");

    const auto libraryConfigPath=g_dataRoot/L"config"/L"library-config.json";
    auto expectedLibraryConfig=readJson(libraryConfigPath,json::object());
    const auto otherOwned=toUtf8((directory/L"Older.exe").wstring());
    const auto unrelated=toUtf8((root/L"Other"/L"Other.exe").wstring());
    const auto bucketRow=[&](const char* category){return json{{"gameDirectory",dir},{"bucket",category}};};
    const json openingRows={{alias,bucketRow("non-game")},{newAlias,bucketRow("unclassified")},{otherOwned,bucketRow("non-game")}};
    expectedLibraryConfig["manualBuckets"]=openingRows;
    expectedLibraryConfig["manualBuckets"][otherOwned]["keep"]=5;
    expectedLibraryConfig["manualBuckets"][unrelated]={{"gameDirectory",toUtf8((root/L"Other").wstring())},{"bucket","non-game"}};
    writeJsonWithLocalBackup(libraryConfigPath,expectedLibraryConfig,false);
    const auto classify=[&](const std::string& previous,const std::string& executable,const char* expected,const char* desired,const json& rows){
        return json{{"command","setBucket"},{"arguments",{{"gameDirectory",dir},{"expectedPrimary",executable},
            {"editorPreviousPrimary",previous},{"editorExpectedBucket",expected},{"editorExpectedBucketRows",rows},{"bucket",desired}}}};
    };
    const auto classifyOld=classify(newExe,oldExe,"non-game","auto",openingRows);
    auto invalidBucket=classifyOld;invalidBucket["arguments"]["expectedPrimary"]=newExe;
    const auto beforeBucketInventory=readText(inventory,1u<<20,true),beforeBucketConfig=readText(libraryConfigPath,1u<<20,true);
    reject(json::array({primary(newExe,oldExe),invalidBucket}),"目标与所选主程序不一致");
    invalidBucket=classifyOld;invalidBucket["arguments"]["editorPreviousPrimary"]=oldExe;
    reject(json::array({primary(newExe,oldExe),invalidBucket}),"缺少唯一的候选主程序分类基线");
    check(readText(inventory,1u<<20,true)==beforeBucketInventory&&readText(libraryConfigPath,1u<<20,true)==beforeBucketConfig,
        "Mixed classification preflight changed the wrong game or configuration");

    auto concurrentCategory=expectedLibraryConfig;
    concurrentCategory["manualBuckets"][newAlias]["bucket"]="not-in-steam";
    writeJsonWithLocalBackup(libraryConfigPath,concurrentCategory,false);
    reject(json::array({primary(newExe,oldExe),classifyOld}),"游戏分类已变化");
    check(readJson(libraryConfigPath,json::object()).at("manualBuckets")==concurrentCategory.at("manualBuckets")&&
        readJson(inventory,json::object()).at("games").at(0).at("primaryExecutable")==oldExe,"Classification conflict hid a partial save or erased the competing category");

    auto currentRows=openingRows;currentRows[newAlias]["bucket"]="not-in-steam";
    const auto withClass=commit(json::array({switchToAlternate,launch(nextLaunch,nextLaunch),classify(oldExe,newExe,"not-in-steam","auto",currentRows)}));
    auto savedRows=currentRows;
    for(auto& [spelling,entry]:savedRows.items())entry["bucket"]="auto";
    savedRows[key]=bucketRow("auto");
    const auto& bucketReceipt=withClass.at("editorBucketSave");
    const auto& savedBuckets=withClass.at("config").at("manualBuckets");
    check(withClass.at("editorSaveFeedback")==json{{"operations",3},{"changed",2}}&&bucketReceipt.at("rows")==savedRows&&
        bucketReceipt.at("previousExecutable")==oldExe&&bucketReceipt.at("primaryExecutable")==newExe&&savedBuckets.at(otherOwned).at("keep")==5&&
        savedBuckets.at(unrelated)==expectedLibraryConfig.at("manualBuckets").at(unrelated),"Classification lost its aliases, unrelated config, or exact mixed receipt");
    for(const auto& [spelling,entry]:savedRows.items())check(savedBuckets.at(spelling).at("bucket")=="auto","A same-card exclusion survived Auto");
    const auto noOp=commit(json::array({primary(newExe,oldExe),classify(newExe,oldExe,"auto","auto",savedRows)}));
    check(noOp.at("editorSaveFeedback")==json{{"operations",2},{"changed",1}}&&noOp.at("editorBucketSave").at("rows")==savedRows,
        "An unchanged classification was counted as a second write or lost its receipt");

    auto conflictedLaunch=readJson(overridesPath,json::object());
    auto secondAlias=newAlias;
    std::transform(secondAlias.begin(),secondAlias.end(),secondAlias.begin(),[](char c){return c>='a'&&c<='z'?static_cast<char>(c-'a'+'A'):c;});
    auto launchA=priorLaunch,launchB=nextLaunch;
    launchA["mode"]="auto";
    const json priorAlias={{"name","Legacy title"},{"igdbId",83},{"launchConfiguration",launchA}};
    auto competingAlias=priorAlias;
    competingAlias["launchConfiguration"]=launchB;
    auto& launchRows=conflictedLaunch["items"];
    launchRows.erase(newKey);
    launchRows[newAlias]=priorAlias;
    launchRows[secondAlias]=competingAlias;
    writeJsonWithLocalBackup(overridesPath,conflictedLaunch,false);
    const auto launchKey=workspaceLaunch::launchOverridePathKey(next);
    check(workspaceLaunch::indexSavedLaunchConfigurations(conflictedLaunch,toWide).at(launchKey).value.is_null(),
        "Fixture did not begin with conflicting launch aliases");
    auto rename=name;
    rename["name"]="Renamed alternate";rename["editorExpectedName"]="Legacy title";
    const auto mixedConflict=commit(json::array({switchToAlternate,{{"command","saveManualName"},{"arguments",rename}},
        clear(newExe,editorManualIdentityState(priorAlias)),art(conflictedLaunch),classify(oldExe,newExe,"auto","auto",savedRows)}));
    const auto afterConflict=readJson(overridesPath,json::object());
    const auto& canonical=afterConflict.at("items").at(newKey);
    check(mixedConflict.at("editorSaveFeedback")==json{{"operations",5},{"changed",4}}&&
        canonical.at("name")=="Renamed alternate"&&canonical.at("idCleared")==true&&canonical.contains("cover")&&
        !canonical.contains("launchConfiguration")&&afterConflict.at("items").at(newAlias)==priorAlias&&
        afterConflict.at("items").at(secondAlias)==competingAlias&&
        workspaceLaunch::indexSavedLaunchConfigurations(afterConflict,toWide).at(launchKey).value.is_null(),
        "An unrelated mixed editor save made a conflicting legacy launch configuration active");
    const auto explicitLaunch=commit(json::array({launch(nullptr,nextLaunch)}));
    check(explicitLaunch.at("editorSaveFeedback")==json{{"operations",1},{"changed",1}}&&
        workspaceLaunch::indexSavedLaunchConfigurations(readJson(overridesPath,json::object()),toWide).at(launchKey).value==nextLaunch,
        "A reopened editor could not explicitly resolve the saved launch conflict");
    (void)commit(json::array({primary(newExe,oldExe)}));

    auto ambiguous=readJson(libraryConfigPath,json::object());
    ambiguous["manualBuckets"][otherOwned]["gameDirectory"]=toUtf8((root/L"Other").wstring());
    ambiguous["manualBuckets"][alias].erase("gameDirectory");ambiguous["manualBuckets"][alias]["bucket"]="non-game";
    writeJsonWithLocalBackup(libraryConfigPath,ambiguous,false);
    auto oldUnproved=savedRows;oldUnproved.erase(otherOwned);oldUnproved[alias]={{"gameDirectory",""},{"bucket","non-game"}};
    reject(json::array({switchToAlternate,classify(oldExe,newExe,"auto","unclassified",oldUnproved)}),"游戏分类归属冲突");
    check(readJson(libraryConfigPath,json::object()).at("manualBuckets")==ambiguous.at("manualBuckets"),"An unowned old EXE category was overwritten");

    // The previous save already published Alternate.exe, so reopening no longer submits setPrimary.
    auto reopened=readJson(libraryConfigPath,json::object());
    reopened["manualBuckets"]=savedBuckets;
    reopened["manualBuckets"][alias]["bucket"]="non-game";
    auto reopenedRows=savedRows;reopenedRows[alias]["bucket"]="non-game";
    writeJsonWithLocalBackup(libraryConfigPath,reopened,false);
    auto retryCategory=classify("",newExe,"auto","auto",reopenedRows);
    retryCategory["arguments"].erase("editorPreviousPrimary");
    const auto unchangedBytes=readText(libraryConfigPath,1u<<20,true);
    auto staleCategory=retryCategory;
    staleCategory["arguments"]["editorExpectedBucketRows"][alias]["bucket"]="auto";
    reject(json::array({staleCategory}),"游戏分类已变化");
    check(readText(libraryConfigPath,1u<<20,true)==unchangedBytes,"A stale retry overwrote an unseen old EXE bucket");
    const auto retried=commit(json::array({retryCategory}));
    const auto& retriedRows=retried.at("config").at("manualBuckets");
    check(retried.at("editorSaveFeedback")==json{{"operations",1},{"changed",1}}&&
        retried.at("editorBucketSave").at("previousExecutable")==""&&retried.at("editorBucketSave").at("rows")==savedRows&&
        retriedRows.at(alias).at("bucket")=="auto"&&retriedRows.at(otherOwned).at("keep")==5&&
        retriedRows.at(unrelated)==savedBuckets.at(unrelated),"Reopened category falsely confirmed Auto or overwrote unrelated settings");
    retryCategory["arguments"]["editorExpectedBucketRows"]=savedRows;
    const auto settled=readText(libraryConfigPath,1u<<20,true);
    check(!commit(json::array({retryCategory})).contains("editorSaveFeedback")&&
        readText(libraryConfigPath,1u<<20,true)==settled,"An already repaired category was written or confirmed again");
    std::cout<<"EDITOR_PRIMARY_REAL_WORKER_WRITES_OK\n";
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
void checkScanRootWrites(const fs::path& root) {
    namespace policy=custom_steam_library::config;
    const auto file=g_dataRoot/L"config"/L"library-config.json";
    const auto a=toUtf8((root/L"source-a").wstring()),b=toUtf8((root/L"source-b").wstring()),c=toUtf8((root/L"source-c").wstring());
    fs::create_directory(root/L"source-a");fs::create_directory(root/L"source-b");fs::create_directory(root/L"source-c");
    const auto request=[](bool adding,const std::string& path){return executeWorkspaceCommand(adding?"addRoot":"removeRoot",{{"path",path}}).at("scanRootChange");};
    auto document=policy::defaults(true);
    document["roots"]={a,b};
    document["trainerRoots"]={"%APPDATA%\\GCM Trainers","H:\\custom-trainers"};
    document["extension"]={{"opaque",42}};
    writeJsonWithLocalBackup(file,document,false);
    const auto older=policy::read(file);
    // Simulate a writer editing unrelated roots after the older UI rendered.
    document["roots"].push_back(c);
    writeJsonWithLocalBackup(file,document,false);
    const auto removed=request(false,a);
    check(removed.at("changed")==true&&removed.at("operation")=="remove"&&removed.at("path")==a&&
        removed.at("roots")==json::array({b,c})&&removed.at("explicitlyCleared")==false,"wrong single-root removal receipt");
    const auto after=policy::read(file);
    document["roots"]={b,c};
    check(after.document&&*after.document==document,"exterior root, trainer roots, or unknown fields were changed");
    const auto repeated=request(false,a);
    check(repeated.at("changed")==false&&request(true,b).at("changed")==false,"no-op reported a write");
    const auto noOp=policy::read(file);
    check(policy::same(after,noOp)&&CompareFileTime(&after.info.ftLastWriteTime,&noOp.info.ftLastWriteTime)==0&&
        after.info.nFileIndexHigh==noOp.info.nFileIndexHigh&&after.info.nFileIndexLow==noOp.info.nFileIndexLow,"no-op replaced the config");
    bool conflict=false;
    try{writeJsonWithLocalBackup(file,*older.document,false,nullptr,&older);}catch(const std::runtime_error&){conflict=true;}
    check(conflict&&policy::same(after,policy::read(file)),"stale active file authorized a write");
    check(request(false,b).at("roots")==json::array({c}),"second removal restored an older root");
    check(request(false,c).at("explicitlyCleared")==true,"last root did not stay explicitly cleared");
    const auto cleared=policy::read(file);
    bool scanFailed=false;
    try{(void)executeWorkspaceCommand("rescanChangedRoots",json::object());}
    catch(const std::runtime_error& error){scanFailed=std::string_view(error.what()).find("worker is missing")!=std::string_view::npos;}
    check(scanFailed&&policy::same(cleared,policy::read(file))&&cleared.document->at("scanRootsExplicitlyCleared")==true,
        "post-write rescan failure rolled back the cleared roots");
    check(request(true,b).at("roots")==json::array({b})&&policy::read(file).document->at("scanRootsExplicitlyCleared")==false,
        "first valid re-add restored another root or kept the clear flag");
    const auto initial=policy::read(file);
    g_cancelRequested=true;
    bool cancelled=false;
    try{(void)request(false,b);}catch(const std::runtime_error& error){cancelled=std::string_view(error.what())=="TASK_CANCELLED";}
    g_cancelRequested=false;
    check(cancelled&&policy::same(initial,policy::read(file)),"cancelled root edit touched config");
    for(const std::string invalid:{"{bad",R"({"schemaVersion":2,"roots":[]})",R"({"schemaVersion":1,"trainerRoots":[5]})"}){
        writeHostBytesAtomic(file,invalid);
        bool rejected=false;try{(void)request(true,c);}catch(const std::runtime_error&){rejected=true;}
        check(rejected&&policy::read(file).bytes==invalid,"fallback config was written over the incompatible source");
    }
    std::cout<<"SCAN_ROOT_NATIVE_WRITES_OK\n";
}
void checkSteamAddReceipt(const fs::path& root) {
    const auto plan=g_dataRoot/L"state"/L"steam-add-plan.json";
    const auto steam=root/L"fixture-steam", shortcuts=steam/L"userdata"/L"1000"/L"config"/L"shortcuts.vdf";
    const auto directory=toUtf8(root.wstring()), primary=toUtf8((root/L"game.exe").wstring());
    const json target={{"accountId","1000"},{"steamRoot",toUtf8(steam.wstring())}};
    const json valid={{"schemaVersion",1},{"mode","steam-library-add-commit"},{"committed",true},{"shortcutsVdfModified",true},
        {"accountId","1000"},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"libraryState",toUtf8((g_dataRoot/L"state"/L"library-scan.json").wstring())},
        {"shortcutsVdf",toUtf8(shortcuts.wstring())},{"requestedSelections",json::array({directory})},{"summary",json::object()},
        {"items",json::array({{{"gameDirectory",directory},{"primaryExecutable",primary},{"selectedForAdd",true},{"status","added-to-steam"}}})}};
    writeJsonWithLocalBackup(plan,valid,false);
    const auto line="STEAM_ADD_RESULT_RECEIPT: sha256-v1:"+custom_steam_library::plan_receipt::addCompletionDigest(valid)+"\n";
    check(readSteamAddCompletion(ProcessResult{0,line},plan,target)==valid,"verified account receipt differs from original");
    for(const auto& output:{std::string{},line+line,line+"WORKER_OUTPUT_TRUNCATED"}){
        bool rejected=false;try{(void)readSteamAddCompletion(ProcessResult{0,output},plan,target);}catch(const std::runtime_error&){rejected=true;}
        check(rejected,"missing, duplicate or truncated add receipt was accepted");
    }
    auto changed=valid;
    changed["items"][0]["primaryExecutable"]=primary+".different";
    writeJsonWithLocalBackup(plan,changed,false);
    bool rejected=false;
    try{(void)readSteamAddCompletion(ProcessResult{0,line},plan,target);}catch(const std::runtime_error&){rejected=true;}
    check(rejected,"add receipt digest did not cover the written primary identity");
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
    {
        // Probe the parent check even though the real child correctly suppressed this receipt.
        const auto target=librarySaveFeedbackParent(playbackCapability);
        Receipt old{2,Result::Confirm};
        COPYDATASTRUCT probe{testReenteredTag,sizeof(old),&old};
        DWORD_PTR result{};
        check(target&&SendMessageTimeoutW(target,WM_COPYDATA,reinterpret_cast<WPARAM>(window),
            reinterpret_cast<LPARAM>(&probe),SMTO_ABORTIFHUNG|SMTO_BLOCK,1000,&result)&&result==TRUE,
            "parent did not retire the same-HWND receipt across focus reentry");
    }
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
    const auto selection=L"(chrome.webview.postMessage({id:0,command:'librarySelectionFeedback'}),true)";
    execute(local);
    execute(selection);
    begin(12,Action::LaunchFile);post(12,true,Action::EditorSave);finish(12,Action::LaunchFile);
    begin(13,Action::LaunchFile);finish(13,Action::LaunchFile); // power retired in the parent
    fixtureForeground=nullptr;execute(local);execute(selection);post(14,false,Action::LaunchFile);
    check(!g_libraryPlaybackFeedbackTicket.sequence,"background began a launch receipt");
    fixtureForeground=window;
    begin(15,Action::ScanRootRemoval);post(15,true,Action::LaunchFile);finish(15,Action::ScanRootRemoval);post(15,true,Action::ScanRootRemoval);
    begin(16,Action::ScanRootRemoval);finish(16,Action::ScanRootRemoval); // sound policy retired in the parent
    begin(17,Action::ScanRootRemoval);
    fixtureForeground=nullptr;windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,0);
    windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,0);fixtureForeground=window;
    finish(17,Action::ScanRootRemoval);
    begin(18,Action::SteamCardCommit);g_libraryPlaybackFeedbackTicket.started-=6000;
    post(18,true,Action::ScanRootRemoval);finish(18,Action::SteamCardCommit);post(18,true,Action::SteamCardCommit);
    begin(19,Action::SteamCardCommit);finish(19,Action::SteamCardCommit); // sleep retired in the parent
    begin(20,Action::SteamCardCommit);finish(20,Action::SteamCardCommit); // policy retired in the parent
    begin(21,Action::SteamCardCommit);g_libraryPlaybackFeedbackTicket.started-=receiptLifetime(Action::SteamCardCommit)+1;
    finish(21,Action::SteamCardCommit);
    begin(22,Action::ManualScan);post(22,true,Action::ScanRootRemoval);
    finish(22,Action::ManualScan);post(22,true,Action::ManualScan);
    begin(23,Action::ManualScan);finish(23,Action::ManualScan); // suspend serial changed
    begin(24,Action::ManualScan);finish(24,Action::ManualScan); // sound policy changed
    begin(25,Action::ManualScan);load();post(25,true,Action::ManualScan);
    const auto pathBinding=g_webviewBindingEpoch.load();
    const auto pickedPath=toUtf8((root/L"Selected").wstring());
    const auto writeArguments=[&](uint64_t id){return json{{"path",pickedPath},{"pickerFeedbackToken",std::to_string(id)}};};
    const auto pathPick=[&](uint64_t id,bool directory){
        beginLibraryPathWritePicker(id,pathBinding,directory,true);
        check(g_libraryPathWriteTicket.ticket!=0,"path picker grant missing");
        windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,0);fixtureForeground=nullptr;
        windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,0);fixtureForeground=window;
        json reply={{"id",id},{"ok",true},{"result",{{"cancelled",false},{"path",pickedPath}}}};
        annotateLibraryPathWriteReply(reply);
        check(reply["result"]["pickerFeedbackToken"]==std::to_string(id),"Owned picker result did not carry its native token");
    };
    const auto pathWritten=[&](uint64_t id,bool directory,bool changed){
        json reply={{"id",id+100},{"ok",true},{"result",{{"path",pickedPath},
            {directory?"scanRootChange":"manualGameChange",{{"operation","add"},{"path",pickedPath},{"changed",changed}}}}}};
        annotateLibraryPathWriteReply(reply);
        confirmLibraryPathWrite(pathBinding,writeArguments(id));
        confirmLibraryPathWrite(pathBinding,writeArguments(id));
    };
    pathPick(81,true);
    armLibraryPathWrite(181,pathBinding,false,writeArguments(81));
    armLibraryPathWrite(181,pathBinding,true,writeArguments(80));
    auto wrongPath=writeArguments(81);wrongPath["path"]="different";
    armLibraryPathWrite(181,pathBinding,true,wrongPath);
    check(!g_libraryPathWriteTicket.writeReply,"Wrong family, token, or path armed a picker");
    armLibraryPathWrite(181,pathBinding,true,writeArguments(81));
    confirmLibraryPathWrite(pathBinding,writeArguments(81)); // no result yet
    pathWritten(81,true,true);
    pathPick(82,false);armLibraryPathWrite(182,pathBinding,false,writeArguments(82));
    check(!g_libraryPathWriteTicket.ticket,"Sleep during picker was allowed to arm");
    pathPick(83,false);armLibraryPathWrite(183,pathBinding,false,writeArguments(83));
    check(!g_libraryPathWriteTicket.ticket,"Sound policy change during picker was allowed to arm");
    pathPick(84,false);armLibraryPathWrite(184,pathBinding,false,writeArguments(84));pathWritten(84,false,true);
    pathPick(85,true);armLibraryPathWrite(185,pathBinding,true,writeArguments(85));pathWritten(85,true,false);
    pathPick(86,false);armLibraryPathWrite(186,pathBinding,false,writeArguments(86));pathWritten(86,false,true); // power changes after arm
    pathPick(87,true);armLibraryPathWrite(187,pathBinding,true,writeArguments(87));
    windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,0);windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,0);
    pathWritten(87,true,true);
    const auto dialog=CreateWindowExW(WS_EX_TOOLWINDOW,L"Static",L"Owned picker fixture",WS_POPUP,
        0,0,20,20,window,nullptr,GetModuleHandleW(nullptr),nullptr);
    check(dialog&&GetWindow(dialog,GW_OWNER)==window,"Owned dialog fixture failed");
    const auto pickerBegin=[&](uint64_t id,HWND other){
        beginLibraryLaunchPicker(id,pathBinding,true);
        check(g_libraryLaunchPickerTicket.ticket!=0,"launch picker grant missing");
        windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,reinterpret_cast<LPARAM>(other));fixtureForeground=nullptr;
    };
    const auto pickerReturn=[&](uint64_t id,bool cancelled=false){
        fixtureForeground=window;windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,reinterpret_cast<LPARAM>(dialog));
        json reply={{"id",id},{"ok",true},{"result",{{"cancelled",cancelled},{"path",pickedPath}}}};
        annotateLibraryLaunchPickerReply(reply);
        return jsonStringOr(reply["result"],"launchPickerFeedbackToken");
    };
    const auto confirmLaunch=[&](uint64_t id,const std::string& path){
        confirmLibraryLaunchPicker(pathBinding,{{"path",path},{"launchPickerFeedbackToken",std::to_string(id)}});
    };
    pickerBegin(91,dialog);windowProcedure(window,WM_ACTIVATEAPP,FALSE,GetWindowThreadProcessId(dialog,nullptr));
    check(pickerReturn(91)=="91","Owned cross-thread activation retired the launch picker");
    confirmLaunch(92,pickedPath);confirmLaunch(91,"wrong path");confirmLaunch(91,pickedPath);confirmLaunch(91,pickedPath);
    pickerBegin(92,dialog);check(pickerReturn(92).empty(),"Sleep during launch picker armed");
    pickerBegin(93,dialog);check(pickerReturn(93).empty(),"Sound policy change armed launch picker");
    pickerBegin(94,nullptr);check(pickerReturn(94).empty(),"Foreign activation armed launch picker");
    pickerBegin(95,dialog);windowProcedure(window,WM_ACTIVATEAPP,FALSE,0);
    check(pickerReturn(95).empty(),"App switch in the picker revived launch receipt");
    pickerBegin(96,dialog);check(pickerReturn(96,true).empty(),"Cancelled launch picker armed");
    pickerBegin(97,dialog);check(pickerReturn(97)=="97","Valid reply should arm before loss of foreground");
    windowProcedure(window,WM_ACTIVATE,WA_INACTIVE,0);windowProcedure(window,WM_ACTIVATE,WA_ACTIVE,0);
    confirmLaunch(97,pickedPath);
    pickerBegin(98,dialog);check(pickerReturn(98)=="98","Expected eligible reply before suspend");confirmLaunch(98,pickedPath);
    DestroyWindow(dialog);
    check(!hostDataRootReadiness().ready&&!startLibraryPipeline(true,{[]{return true;},[]{return true;},"fixture-scan"}),"unready root started manual scan");
    checkEditorWrites(root);
    check(hostDataRootReadiness().ready,"expected isolated root to be ready");
    {
        const std::string directory="H:/Owned/Game",primary=directory+"/Game.exe";
        const auto account=[&](std::string id,size_t removed){
            return json{{"mode","steam-library-delete-commit"},{"committed",true},{"accountId",id},
                {"shortcutsVdf","H:/Owned/"+id+"/shortcuts.vdf"},{"unmatchedSelections",json::array()},
                {"deletedCount",removed},{"shortcutsVdfModified",removed!=0},
                {"items",json::array({{{"gameDirectory",directory},{"primaryExecutable",primary},
                    {"status",removed?"ready-to-delete":"already-absent"}}})}};
        };
        const json all={{"mode","steam-library-delete-commit-all-accounts"},{"allSteamAccounts",true},
            {"accountResults",json::array({account("1000",0),account("1001",1)})}};
        json request={{"selectedGameDirectories",json::array({directory})},{"expectedPrimaryExecutable",primary}};
        check(steamRemovalFeedbackChanged(all,2,request),"Actual Steam deletion after complete account proof denied");
        request.erase("expectedPrimaryExecutable");
        request["expectedDeletePrimaries"]=json::array({{{"gameDirectory",directory},{"primaryExecutable",primary}}});
        check(steamRemovalFeedbackChanged(all,2,request),"Confirmed batch Steam deletion denied");
        auto wrongSelection=request;wrongSelection["selectedGameDirectories"][0]=directory+"Other";
        check(!steamRemovalFeedbackChanged(all,3,request)&&!steamRemovalFeedbackChanged(all,2,wrongSelection),"Wrong selection or incomplete account coverage accepted");
        for(const auto* mode:{"absent","partial","duplicate","ambiguous","bad-count","not-written","unmatched","unavailable","wrong-directory","wrong-primary"}){
            auto wrong=all;auto& second=wrong["accountResults"][1];const auto variant=std::string_view(mode);
            if(variant=="absent")second=account("1001",0);
            if(variant=="partial")wrong["partialSteamAccounts"]=true;
            if(variant=="duplicate")second["shortcutsVdf"]=wrong["accountResults"][0]["shortcutsVdf"];
            if(variant=="ambiguous")second["items"][0]["status"]="ambiguous";
            if(variant=="bad-count")second["deletedCount"]=2;
            if(variant=="not-written")second["shortcutsVdfModified"]=false;
            if(variant=="unmatched")second["unmatchedSelections"]=json::array({"H:/Owned/old"});
            if(variant=="unavailable")wrong["unavailableAccounts"]=json::array({{{"accountId","1002"}}});
            if(variant=="wrong-directory")second["items"][0]["gameDirectory"]=directory+"Other";
            if(variant=="wrong-primary")second["items"][0]["primaryExecutable"]=directory+"/Other.exe";
            check(!steamRemovalFeedbackChanged(wrong,2,request),"Noncommitted/ambiguous Steam removal emitted a cue");
        }
    }
    {
        const auto directory=root/L"RemovedGame";
        const json primary=toUtf8((directory/L"Game.exe").wstring());
        const json receipt={{"schemaVersion",1},{"dataRoot",toUtf8(g_dataRoot.wstring())},
            {"gameDirectory",toUtf8(directory.wstring())},{"expectedPrimary",primary},
            {"inventoryRecordRemoved",true},{"manualDirectoryRemoved",false}};
        const auto encode=[](const json& value){return "LIBRARY_GAME_REMOVAL_JSON: "+value.dump()+"\r\n";};
        ProcessResult worker{0,encode(receipt)};
        check(gameRemovalFeedbackConfirmed(worker,directory,&primary,false),"Expected editor removal receipt denied");
        check(!gameRemovalFeedbackConfirmed(worker,directory,&primary,true),"Wrong removal source accepted");
        check(!gameRemovalFeedbackConfirmed(worker,directory,nullptr,false),"Unexpected primary was accepted");
        check(!gameRemovalFeedbackConfirmed(worker,root/L"OtherGame",&primary,false),"Wrong directory receipt was accepted");
        auto modified=receipt;modified["expectedPrimary"]=nullptr;modified["manualDirectoryRemoved"]=true;
        worker.output=encode(modified);
        check(gameRemovalFeedbackConfirmed(worker,directory,nullptr,true),"Expected manual removal receipt denied");
        modified["dataRoot"]=toUtf8((root/L"OtherRoot").wstring());worker.output=encode(modified);
        check(!gameRemovalFeedbackConfirmed(worker,directory,nullptr,true),"Wrong root receipt was accepted");
        modified=receipt;modified["inventoryRecordRemoved"]=false;
        for(const auto& text:{encode(modified),encode(receipt)+encode(receipt),std::string("LIBRARY_GAME_REMOVED: old marker\n")}){
            worker.output=text;
            check(!gameRemovalFeedbackConfirmed(worker,directory,&primary,false),"Noncommitted or ambiguous removal was accepted");
        }
        worker={1,encode(receipt)};
        check(!gameRemovalFeedbackConfirmed(worker,directory,&primary,false),"Failed Worker removal accepted");

        const auto binding=g_webviewBindingEpoch.load();
        const auto trial=[&](uint64_t sequence,uint64_t reply,bool committed,bool changeFocus){
            handleLibrarySaveFeedback({{"sequence",sequence},{"committed",false}},binding,Action::GameRemoval);
            check(g_libraryGameRemovalFeedbackTicket.ticket!=0,"Game removal grant missing");
            json wrong={{"feedbackSequence",sequence+1}};bindGameRemovalFeedback(reply,binding,wrong);
            check(!wrong.contains("feedbackSequence"),"Wrong removal sequence was bound");
            json args={{"feedbackSequence",sequence}};bindGameRemovalFeedback(reply,binding,args);
            check(args.contains("feedbackSequence"),"Expected removal binding refused");
            AsyncResult progress;progress.gameRemovalReply=reply+1;progress.message={{"sequence",sequence}};
            check(!admitGameRemovalFeedback(progress),"Unrelated removal reply was admitted");
            handleLibrarySaveFeedback({{"sequence",sequence},{"committed",true}},binding,Action::GameRemoval);
            if(!committed)return;
            progress.gameRemovalReply=reply;
            check(admitGameRemovalFeedback(progress)&&!admitGameRemovalFeedback(progress),"Removal completion not admitted exactly once");
            if(changeFocus)advanceLibraryFeedbackFocus(g_window.load());
            handleLibrarySaveFeedback({{"sequence",sequence},{"committed",true}},binding,Action::GameRemoval);
            handleLibrarySaveFeedback({{"sequence",sequence},{"committed",true}},binding,Action::GameRemoval);
        };
        trial(901,911,true,false);trial(902,912,false,false);trial(903,913,true,true);trial(904,914,true,false);
    }
    {
        const auto directory=root/L"CaseGame", executable=directory/L"Game.exe";
        const json receipt={{"schemaVersion",1},{"operation","add"},{"dataRoot",toUtf8(g_dataRoot.wstring())},
            {"gameDirectory",toUtf8(directory.wstring())},{"executable",toUtf8(executable.wstring())},{"changed",true}};
        ProcessResult worker{};worker.exitCode=0;
        const auto encode=[](const json& value){return "LIBRARY_GAME_CHANGE_JSON: "+value.dump()+"\r\n";};
        worker.output=encode(receipt);
        check(readManualGameChange(worker,directory,executable)==receipt,"Expected Worker receipt not admitted");
        json different=receipt;different["executable"]=toUtf8((directory/L"Other.exe").wstring());
        auto malformed=receipt;malformed["changed"]="true";
        for(const auto& text:{encode(different),encode(malformed),encode(receipt)+encode(receipt),std::string("LIBRARY_GAME_DIRECTORY_SAVED: old marker\n")}){
            worker.output=text;
            bool rejected=false;try{readManualGameChange(worker,directory,executable);}catch(const std::runtime_error&){rejected=true;}
            check(rejected,"Mismatched or weak Worker receipt admitted");
        }
    }
    g_libraryPipelineRunning=true; // do not start a real worker in this fixture
    const auto scan=executeWorkspaceCommand("scan",json::object());
    check(g_libraryPipelineRunning&&scan.at("dataRoot")==toUtf8(g_dataRoot.wstring())&&
        scan.at("scanRequest")==json{{"mode","manual-scan"},{"started",false}},"busy pipeline admitted a second scan");
    g_libraryPipelineRunning=false;
    checkLaunchFileWrites(root);
    checkScanRootWrites(root);
    checkSteamAddReceipt(root);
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
Pending scanRootGrants(Action::ScanRootRemoval);
Pending steamCardGrants(Action::SteamCardCommit);
Pending manualScanGrants(Action::ManualScan);
Pending pathWriteGrants(Action::PathWrite);
Pending launchPickerGrants(Action::LaunchPicker);
Pending gameRemovalGrants(Action::GameRemoval);
std::vector<uint64_t> reached,accepted;
std::vector<uint64_t> editorReached,editorAccepted;
std::vector<uint64_t> launchReached,launchAccepted;
std::vector<uint64_t> scanRootReached,scanRootAccepted;
std::vector<uint64_t> steamCardReached,steamCardAccepted;
std::vector<uint64_t> manualScanReached,manualScanAccepted;
DWORD childPid{};
uint64_t starts{};
uint64_t editorStarts{};
uint64_t launchStarts{}, managementResults{}, selectionResults{};
uint64_t scanRootStarts{};
uint64_t steamCardStarts{};
uint64_t manualScanStarts{};
uint64_t pathWriteStarts{};
uint64_t launchPickerStarts{};
uint64_t gameRemovalStarts{};
std::vector<uint64_t> gameRemovalReached,gameRemovalAccepted;
std::vector<uint64_t> pathWriteArmed,pathWriteReached,pathWriteAccepted;
std::vector<uint64_t> launchPickerArmed,launchPickerReached,launchPickerAccepted;
std::uintptr_t preReentryEpoch{};
bool parentRetiredReenteredReceipt{};
Scope parentScope{};

LRESULT CALLBACK receive(HWND window,UINT msg,WPARAM w,LPARAM l) {
    if(msg!=WM_COPYDATA)return DefWindowProcW(window,msg,w,l);
    const auto* data=reinterpret_cast<const COPYDATASTRUCT*>(l);
    const auto source=reinterpret_cast<HWND>(w);
    DWORD pid=0;GetWindowThreadProcessId(source,&pid);
    if(pid!=childPid||!data||!data->lpData)return FALSE;
    parentScope.focusEpoch=ymcc::keyfeedback::windowEpoch(source);
    if(!parentScope.focusEpoch)return FALSE;
    if(data->dwData==gameRemovalBeginTag&&data->cbData==sizeof(Request)){
        Request request{};std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=Action::GameRemoval)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=gameRemovalGrants.issue(request.action,parentScope,GetTickCount64());
        if(++gameRemovalStarts==4)++parentScope.power.suspendSerial;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==gameRemovalResultTag&&data->cbData==sizeof(Receipt)){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));gameRemovalReached.push_back(receipt.id);
        if(gameRemovalGrants.take(receipt,parentScope,GetTickCount64()).cue!=L"DefaultOk")return FALSE;
        gameRemovalAccepted.push_back(receipt.id);return TRUE;
    }
    if((data->dwData==pathWriteBeginTag||data->dwData==pathWriteArmTag)&&data->cbData==sizeof(Request)){
        Request request{};std::memcpy(&request,data->lpData,sizeof(request));
        if(request.reserved||request.action!=Action::PathWrite)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        if(data->dwData==pathWriteArmTag){
            if(!pathWriteGrants.armOwnedPicker(request,parentScope,GetTickCount64()))return FALSE;
            pathWriteArmed.push_back(request.id);
            if(request.id==6)++parentScope.power.suspendSerial;
            return TRUE;
        }
        if(request.id)return FALSE;
        const auto grant=pathWriteGrants.issue(request.action,parentScope,GetTickCount64());
        if(++pathWriteStarts==2)++parentScope.power.suspendSerial;
        if(pathWriteStarts==3)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==pathWriteResultTag&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));pathWriteReached.push_back(receipt.id);
        if(pathWriteGrants.take(receipt,parentScope,GetTickCount64()).cue!=L"DefaultOk")return FALSE;
        pathWriteAccepted.push_back(receipt.id);return TRUE;
    }
    if((data->dwData==launchPickerBeginTag||data->dwData==launchPickerArmTag)&&data->cbData==sizeof(Request)){
        Request request{};std::memcpy(&request,data->lpData,sizeof(request));
        if(request.reserved||request.action!=Action::LaunchPicker)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        if(data->dwData==launchPickerArmTag){
            if(!launchPickerGrants.armOwnedPicker(request,parentScope,GetTickCount64()))return FALSE;
            launchPickerArmed.push_back(request.id);
            if(request.id==8)++parentScope.power.suspendSerial;
            return TRUE;
        }
        if(request.id)return FALSE;
        const auto grant=launchPickerGrants.issue(request.action,parentScope,GetTickCount64());
        if(++launchPickerStarts==2)++parentScope.power.suspendSerial;
        if(launchPickerStarts==3)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==launchPickerResultTag&&data->cbData==sizeof(Receipt)){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));launchPickerReached.push_back(receipt.id);
        if(launchPickerGrants.take(receipt,parentScope,GetTickCount64()).cue!=L"DefaultOk")return FALSE;
        launchPickerAccepted.push_back(receipt.id);return TRUE;
    }
    if(data->dwData==testReenteredTag&&data->cbData==sizeof(Receipt)){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));
        parentRetiredReenteredReceipt=preReentryEpoch&&parentScope.focusEpoch!=preReentryEpoch&&
            parentScope.child==reinterpret_cast<uintptr_t>(source)&&grants.take(receipt,parentScope,GetTickCount64()).cue.empty();
        return parentRetiredReenteredReceipt;
    }
    const bool editor=data->dwData==editorSaveBeginTag||data->dwData==editorSaveResultTag;
    const bool launch=data->dwData==launchFileBeginTag||data->dwData==launchFileResultTag;
    const bool scanRoot=data->dwData==scanRootRemovalBeginTag||data->dwData==scanRootRemovalResultTag;
    if(data->dwData==manualScanBeginTag&&data->cbData==sizeof(Request)){
        Request request{};std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=Action::ManualScan)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=manualScanGrants.issue(request.action,parentScope,GetTickCount64());
        if(++manualScanStarts==2)++parentScope.power.suspendSerial;
        if(manualScanStarts==3)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==manualScanResultTag&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));manualScanReached.push_back(receipt.id);
        if(manualScanGrants.take(receipt,parentScope,GetTickCount64()).cue!=L"DefaultOk")return FALSE;
        manualScanAccepted.push_back(receipt.id);return TRUE;
    }
    if(data->dwData==steamCardCommitBeginTag&&data->cbData==sizeof(Request)){
        Request request{};std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=Action::SteamCardCommit)return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=steamCardGrants.issue(request.action,parentScope,GetTickCount64()-(steamCardStarts==0?6000:0));
        if(++steamCardStarts==2)++parentScope.power.suspendSerial;
        if(steamCardStarts==3)++parentScope.policy;
        return static_cast<LRESULT>(grant.id);
    }
    if(data->dwData==steamCardCommitResultTag&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child){
        Receipt receipt{};std::memcpy(&receipt,data->lpData,sizeof(receipt));steamCardReached.push_back(receipt.id);
        if(steamCardGrants.take(receipt,parentScope,GetTickCount64()).cue!=L"DefaultOk")return FALSE;
        steamCardAccepted.push_back(receipt.id);return TRUE;
    }
    if(data->dwData==localActionTag&&data->cbData==sizeof(Request)){
        Request request{};
        std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved)return FALSE;
        const auto selected=localCue(request.action);
        if(request.action==Action::ManagementPage&&selected==L"InnerTabs") { ++managementResults;return TRUE; }
        if(request.action==Action::CardSelection&&selected==L"DefaultOk") { ++selectionResults;return TRUE; }
        return FALSE;
    }
    if((data->dwData==playbackBeginTag||data->dwData==editorSaveBeginTag||data->dwData==launchFileBeginTag||data->dwData==scanRootRemovalBeginTag)&&data->cbData==sizeof(Request)) {
        Request request{};
        std::memcpy(&request,data->lpData,sizeof(request));
        if(request.id||request.reserved||request.action!=(scanRoot?Action::ScanRootRemoval:launch?Action::LaunchFile:editor?Action::EditorSave:Action::Playback))return FALSE;
        parentScope.child=reinterpret_cast<uintptr_t>(source);parentScope.pid=pid;
        const auto grant=(scanRoot?scanRootGrants:launch?launchGrants:editor?editorGrants:grants).issue(request.action,parentScope,GetTickCount64());
        if(scanRoot){if(++scanRootStarts==2)++parentScope.policy;return static_cast<LRESULT>(grant.id);}
        if(launch){if(++launchStarts==2)++parentScope.power.suspendSerial;return static_cast<LRESULT>(grant.id);}
        if(editor){if(++editorStarts==4)++parentScope.policy;return static_cast<LRESULT>(grant.id);}
        if(++starts==3)++parentScope.power.suspendSerial;
        if(starts==4)++parentScope.policy;
        if(starts==2)preReentryEpoch=parentScope.focusEpoch;
        return static_cast<LRESULT>(grant.id);
    }
    if((data->dwData==playbackResultTag||data->dwData==editorSaveResultTag||data->dwData==launchFileResultTag||data->dwData==scanRootRemovalResultTag)&&data->cbData==sizeof(Receipt)&&reinterpret_cast<uintptr_t>(source)==parentScope.child) {
        Receipt receipt{};
        std::memcpy(&receipt,data->lpData,sizeof(receipt));
        (scanRoot?scanRootReached:launch?launchReached:editor?editorReached:reached).push_back(receipt.id);
        if((scanRoot?scanRootGrants:launch?launchGrants:editor?editorGrants:grants).take(receipt,parentScope,GetTickCount64()).cue==L"DefaultOk"){
            (scanRoot?scanRootAccepted:launch?launchAccepted:editor?editorAccepted:accepted).push_back(receipt.id);return TRUE;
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
        {"parentRetiredReenteredReceipt",parentRetiredReenteredReceipt},
        {"editorStarts",editorStarts},{"editorReached",editorReached},{"editorAccepted",editorAccepted},
        {"launchStarts",launchStarts},{"launchReached",launchReached},{"launchAccepted",launchAccepted},{"managementResults",managementResults},{"selectionResults",selectionResults},
        {"scanRootStarts",scanRootStarts},{"scanRootReached",scanRootReached},{"scanRootAccepted",scanRootAccepted},
        {"steamCardStarts",steamCardStarts},{"steamCardReached",steamCardReached},{"steamCardAccepted",steamCardAccepted},
        {"manualScanStarts",manualScanStarts},{"manualScanReached",manualScanReached},{"manualScanAccepted",manualScanAccepted},
        {"pathWriteStarts",pathWriteStarts},{"pathWriteArmed",pathWriteArmed},{"pathWriteReached",pathWriteReached},{"pathWriteAccepted",pathWriteAccepted},
        {"launchPickerStarts",launchPickerStarts},{"launchPickerArmed",launchPickerArmed},{"launchPickerReached",launchPickerReached},{"launchPickerAccepted",launchPickerAccepted},
        {"gameRemovalStarts",gameRemovalStarts},{"gameRemovalReached",gameRemovalReached},{"gameRemovalAccepted",gameRemovalAccepted}}.dump()<<'\n';
    check(exit==0,"child failed; see child-failure.txt");
    check(parentRetiredReenteredReceipt,"parent missed same-HWND focus epoch change");
    check(starts==6&&reached==std::vector<uint64_t>{1,3,4,6}&&accepted==std::vector<uint64_t>{1,6},"unexpected wire receipt sequence");
    check(editorStarts==4&&editorReached==std::vector<uint64_t>{1,3,4}&&editorAccepted==std::vector<uint64_t>{1,3},"invalid editor receipt sequence");
    check(launchStarts==2&&launchReached==std::vector<uint64_t>{1,2}&&launchAccepted==std::vector<uint64_t>{1}&&managementResults==1,
        "invalid launch or local feedback sequence");
    check(selectionResults==1&&cue(Action::Accept,Result::Confirm)==L"DefaultOk"&&cue(Action::CardSelection,Result::Section).empty()&&
        localCue(Action::Accept).empty()&&localCue(Action::ScanRootRemoval).empty()&&localCue(static_cast<Action>(0xffff)).empty(),
        "selection cue absent, duplicated, or accepted on the wrong route");
    check(scanRootStarts==3&&scanRootReached==std::vector<uint64_t>{1,2}&&scanRootAccepted==std::vector<uint64_t>{1},"invalid scan-root feedback sequence");
    check(steamCardStarts==4&&steamCardReached==std::vector<uint64_t>{1,2,3}&&steamCardAccepted==std::vector<uint64_t>{1},"invalid Steam card feedback sequence");
    check(manualScanStarts==4&&manualScanReached==std::vector<uint64_t>{1,2,3}&&manualScanAccepted==std::vector<uint64_t>{1}&&
        localCue(Action::ManualScan).empty(),"invalid manual scan feedback sequence");
    check(pathWriteStarts==7&&pathWriteArmed==std::vector<uint64_t>{1,4,5,6,7}&&pathWriteReached==std::vector<uint64_t>{1,4,6}&&
        pathWriteAccepted==std::vector<uint64_t>{1,4}&&localCue(Action::PathWrite).empty(),"Invalid path write feedback sequence");
    check(launchPickerStarts==8&&launchPickerArmed==std::vector<uint64_t>{1,7,8}&&launchPickerReached==std::vector<uint64_t>{1,8}&&
        launchPickerAccepted==std::vector<uint64_t>{1}&&localCue(Action::LaunchPicker).empty(),"Invalid launch picker feedback sequence");
    check(gameRemovalStarts==4&&gameRemovalReached==std::vector<uint64_t>{1,4}&&
        gameRemovalAccepted==std::vector<uint64_t>{1}&&localCue(Action::GameRemoval).empty(),"Invalid removal feedback sequence");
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
        if(argc==3&&std::wstring_view(argv[1])==L"--artwork-writes"){
            checkArtworkWrites(fs::absolute(argv[2]));return 0;
        }
        if(argc==4&&std::wstring_view(argv[1])==L"--primary-writes"){
            checkPrimaryWrites(fs::absolute(argv[2]),fs::absolute(argv[3]));return 0;
        }
        if(argc==3&&std::wstring_view(argv[1])==L"--editor-writes"){
            g_labRoot=fs::absolute(argv[2]);
            check(fs::create_directory(g_labRoot),"editor write fixture requires a fresh root");
            g_dataRoot=g_labRoot/L"data";fs::create_directories(g_dataRoot);
            checkEditorWrites(g_labRoot);
            return 0;
        }
        if(argc==2)return parent(fs::absolute(argv[1]));
        return 2;
    } catch(const std::exception& error) {
        if(childMode)std::ofstream(fs::path(argv[2])/L"child-failure.txt")<<error.what()<<'\n';
        std::cerr<<error.what()<<'\n';
        return 1;
    }
}
