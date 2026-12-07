#define wWinMain hostMainUnusedInSelftest
#include "../native/custom-steam-library/workspace_host.cpp"
#undef wWinMain
#include <iostream>

int wmain(int argc,wchar_t** argv) {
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
    std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';
    return passed?0:1;
}
