#define wWinMain hostMainUnusedInSelftest
#include "../native/custom-steam-library/workspace_host.cpp"
#undef wWinMain
#include <iostream>

int wmain(int argc,wchar_t** argv) {
    if(argc>3&&fs::path(argv[0]).filename()==L"SteamArtworkLab.exe"){
        if(std::wstring_view(argv[argc-2])!=L"--workspace-manual-identify-power"||std::wstring_view(argv[argc-1])!=L"fixture-publication")return 3;
        const auto stage=fs::path(argv[2]);
        const auto match=json{{"appId",620},{"storefrontAppId",620},{"formalName","Fixture resolved"},{"primaryProvider","steam"},
            {"identityStatus","verified"},{"steamVerificationStatus","steam-verified"},{"resolverVersion","steam-official-fuzzy-global-v4"}};
        const auto pending=stage/L"manifest.pending";
        std::ofstream(pending)<<json{{"exe",toUtf8(argv[1])},{"match",match}}.dump();
        fs::rename(pending,stage/L"manifest.json");
        if(fs::path(argv[1]).stem()==L"slow")Sleep(5000);
        return 0;
    }
    if(argc!=2)return 2;
    const auto root=fs::absolute(argv[1]).lexically_normal();
    const auto build=fs::absolute(fs::path(__FILE__).parent_path()/L".."/L".."/L".."/L"Build").lexically_normal();
    if(!normalizedPathKey(root).starts_with(normalizedPathKey(build)+L"\\")||!fs::create_directory(root))return 2;
    g_labRoot=root;g_dataRoot=root/L"data";g_worker=root/L"SteamArtworkLab.exe";
    fs::copy_file(fs::absolute(argv[0]),g_worker);
    fs::create_directories(g_dataRoot/L"state");
    std::ofstream(g_dataRoot/L"data-root.json")<<json{{"schemaVersion",2},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"createdAt",1}}.dump();
    const auto config=g_dataRoot/L"config";
    const auto overrides=config/L"manual-overrides.json";
    const auto legacy=workspaceJobsRoot()/L"workspace-identification";
    const auto jobs=workspaceJobsRoot()/L"workspace-manual-enrichment";
    const auto ready=[]{return true;};
    g_scrapeQueueRunning=true;  // Keep unrelated plan/artwork follow-up out of the fixture.
    const auto setGame=[&](const wchar_t* mode){
        const auto executable=root/(std::wstring(mode)+L".exe");
        std::ofstream(executable).put('x');
        const auto exe=toUtf8(executable.wstring());
        std::ofstream(g_dataRoot/L"state"/L"library-scan.json")<<json{{"games",json::array({{{"primaryExecutable",exe}}})}}.dump();
        return json{{"executable",exe},{"steamId","620"},{"deferSnapshot",true}};
    };
    const auto run=[](const json& args,const std::function<bool()>& current,const std::function<bool()>& worker){
        return executeWorkspaceCommand("identifyOne",args,nullptr,nullptr,{},current,"fixture-publication",worker);
    };
    const auto item=[&](const json& args){
        return readJson(overrides,json::object()).at("items").at(toUtf8(normalizedPathKey(fs::path(toWide(jsonStringOr(args,"executable"))))));
    };
    const auto revoked=[](auto&& invoke){try {invoke();}catch(const std::runtime_error& error){return std::string_view(error.what())=="media-power-superseded";}return false;};
    json cases=json::array();bool passed=true;
    const auto check=[&](const char* name,auto&& action){
        try {const bool ok=action();cases.push_back({{"name",name},{"passed",ok}});passed=passed&&ok;}
        catch(const std::exception& e){cases.push_back({{"name",name},{"passed",false},{"error",e.what()}});passed=false;}
    };
    check("direct and composite admission fail closed",[&]{
        const auto args=setGame(L"denied");
        const json batch={{"operations",json::array({{{"command","saveManualName"},{"arguments",{{"executable",args.at("executable")},{"name","must not write"}}}},
                 {{"command","identifyOne"},{"arguments",args}}})}};
        return revoked([&]{run(args,{},ready);})&&workspaceMediaCapturesPower("saveEditor",batch)&&
            revoked([&]{executeWorkspaceCommand("saveEditor",batch);})&&!fs::exists(overrides);
    });
    check("revocation at selection staging preserves disk",[&]{
        const auto args=setGame(L"staged");bool staged=false;
        return revoked([&]{run(args,[&]{
            if(fs::exists(config))for(const auto& entry:fs::directory_iterator(config))
                if(entry.path().filename().wstring().starts_with(L"manual-overrides.json.tmp-"))staged=true;
            return !staged;
        },ready);})&&staged&&!fs::exists(overrides);
    });
    check("running enrichment revoked without rewriting accepted choice",[&]{
        const auto args=setGame(L"slow");bool observed=false,hidden=false;
        const auto exe=fs::path(toWide(jsonStringOr(args,"executable")));
        const auto reply=run(args,ready,[&]{
            if(observed)return false;
            for(const auto& dir:{legacy,jobs})if(fs::exists(dir))for(const auto& entry:fs::directory_iterator(dir))
                if(fs::exists(entry.path()/L"manifest.json"))observed=true;
            if(observed){
                json snapshot=json::object();attachResolvedIdentityCache(snapshot);
                hidden=!snapshot.at("resolvedIdentities").contains(toUtf8(normalizedPathKey(exe)))&&
                    identitySearchCachedCandidates(exe).empty();
            }
            return !observed;
        });
        joinHostBackgroundTasks();
        const auto choice=item(args);
        return observed&&reply.at("saved")==true&&choice.at("steamId")==620&&choice.at("identityStatus")=="pending-network"&&
            !choice.contains("formalName")&&!fs::exists(g_dataRoot/L"cache"/L"identity")&&g_manualIdentifyJobs.empty()&&
            hidden&&(!fs::exists(legacy)||fs::is_empty(legacy))&&(!fs::exists(jobs)||fs::is_empty(jobs));
    });
    check("current enrichment publishes verified result",[&]{
        const auto args=setGame(L"ready");
        run(args,ready,ready);joinHostBackgroundTasks();
        const auto choice=item(args);
        const auto key=toUtf8(normalizedPathKey(fs::path(toWide(jsonStringOr(args,"executable")))));
        const auto entry=readJson(g_dataRoot/L"cache"/L"identity"/toWide(safeArtworkSegment(key)+".json"),json::object());
        const auto manifest=fs::path(toWide(jsonStringOr(entry,"manifestPath")));
        json snapshot=json::object();attachResolvedIdentityCache(snapshot);
        return choice.at("steamId")==620&&choice.at("identityStatus")=="ready"&&choice.at("formalName")=="Fixture resolved"&&
            samePath(manifest.parent_path().parent_path(),jobs)&&fs::is_regular_file(manifest)&&
            jsonStringOr(snapshot.at("resolvedIdentities").at(key),"formalName")=="Fixture resolved";
    });
    std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';
    return passed?0:1;
}
