#include <functional>
#include "custom_steam_library_storage_isolation.h"
#define wWinMain hostMainUnusedInSelftest
#include "../native/custom-steam-library/workspace_host.cpp"
#undef wWinMain
#include <iostream>
static void require(bool value,const char* why){if(!value)throw std::runtime_error(why);}
static void writeFixtureJson(const fs::path& p, const json& value){
    // Fixture-owned roots need the same existing readiness record as a real
    // initialized library. Keep the actual Host admission check intact.
    if(!g_dataRoot.empty()&&!fs::exists(g_dataRoot/L"data-root.json")){
        fs::create_directories(g_dataRoot);
        std::ofstream record(g_dataRoot/L"data-root.json",std::ios::binary);
        record<<json{{"schemaVersion",2},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"createdAt",uint64_t{1}}}.dump();record.close();
        if(!record.good())throw std::runtime_error("Owned readiness fixture initialization failed");
    }
    writeJsonWithLocalBackup(p,value,false);
}
static void fixtureFile(const fs::path& p){fs::create_directories(p.parent_path());std::ofstream stream(p,std::ios::binary);stream<<"fixture; local only";}

static void verifyLaunchScriptSync(const fs::path& game,const fs::path& exe,const json& accounts,std::string_view variant) {
    namespace launch = custom_steam_library::launch_file;
    const auto script=launch::wrapperPath(game), bat=game/L"Start.bat";
    const auto vdf=fs::path(toWide(jsonStringOr(accounts.at("accounts").at(0),"shortcutsVdf")));
    const auto beforeVdf=readText(vdf);
    if(variant!="bad-bat")fixtureFile(bat);
    const auto args=[&](const json& configuration){return json{{"gameDirectory",toUtf8(exe.parent_path().wstring())},
        {"executable",toUtf8(exe.wstring())},{"configuration",configuration}};};
    const auto action=[&](const char* command,const json& cfg){return workspaceLaunchFileActionWithAccounts(command,args(cfg),accounts);};
    const json previous={{"mode","auto"},{"source",""},{"workingDirectory",""},{"command",""}};
    auto next=previous;next["source"]=toUtf8(bat.wstring());
    const auto path=g_dataRoot/L"config"/L"manual-overrides.json";
    if(variant=="legacy-auto-alias") {
        const auto alias=toUtf8((exe.parent_path()/L"."/exe.filename()).wstring());
        const auto cover=game/L"manual-cover.png";fixtureFile(cover);
        writeFixtureJson(path,{{"schemaVersion",1},{"items",{{alias,{{"launchConfiguration",previous},{"name","keep legacy metadata"},
            {"cover",{{"file",toUtf8(cover.wstring())}}},{"artworkProtection",{{"wallpaper","deleted"}}}}}}}});
        require(workspaceLaunchFileActionWithAccounts("launchFileState",args(previous),accounts).at("configuration")==previous,
            "Host did not read the legacy launch configuration before saving");
        require(workspaceSnapshot(false).at("launchConfigurations").at(toUtf8(exe.wstring()))==previous,
            "Workspace snapshot did not project the effective legacy launch mode");
    } else if(variant!="legacy-unknown")require(action("saveLaunchConfiguration",previous).at("scriptSync")=="missing","Cannot seed prior auto config");
    require(action("createLaunchFile",previous).at("created")==true,"Cannot seed original script");
    if(variant=="marked-hand-edit" || variant=="confirmed-update") {
        auto edited=readText(script);
        // Keep the generator header, append a handwritten UTF-16LE line.
        edited.append("'\0 \0e\0d\0i\0t\0\r\0\n\0",16);
        writeHostBytesAtomic(script,edited);
    } else if(variant=="handwritten") {
        writeHostBytesAtomic(script,"WScript.Quit 7\r\n");
    }
    const auto original=readText(script), beforeConfig=readText(path);
    if(variant=="launch-power-pre-activation") {
        const auto before=std::distance(fs::directory_iterator(game),fs::directory_iterator{});
        for(const auto* command:{"createLaunchFile","updateLaunchFile","deleteLaunchFile","saveLaunchConfiguration"}) {
            const json batch={{"operations",json::array({{{"command",command},{"arguments",args(next)}}})}};
            require(workspaceMediaNeedsAdmission(command)&&workspaceMediaCapturesPower(command)&&workspaceMediaCapturesPower("saveEditor",batch),
                "Launch writes and launch-only editor batches must capture power");
        }
        require(!workspaceMediaCapturesPower("launchFileState"),"Read-only launch state should not require power");
        for(const auto* command:{"editLaunchFile","openFolder","openSteamWebsite","keyboard"})
            require(workspaceMediaNeedsAdmission(command)&&workspaceMediaCapturesPower(command),"External launch must capture power");
        unsigned checks=0;
        bool refused=false;
        try { (void)writeWorkspaceLaunchScript(script,"replacement",true,std::nullopt,[&]{return ++checks==1;}); }
        catch(const std::runtime_error& e) { refused=std::string_view(e.what())=="media-power-superseded"; }
        require(refused&&checks==2&&readText(script)==original&&std::distance(fs::directory_iterator(game),fs::directory_iterator{})==before,
            "Pre-activation revocation modified the script or left a staged backup");
    } else if(variant=="launch-power-external-change") {
        constexpr std::string_view external="fixture external edit";
        bool injected=false;
        bool refused=false;
        try {
            (void)workspaceLaunchFileActionWithAccounts("saveLaunchConfiguration",args(next),accounts,[&]{
                if(readText(script)==original)return true;
                writeHostBytes(script,external);
                injected=true;
                return false;
            });
        } catch(const std::runtime_error&) { refused=true; }
        require(refused&&injected&&readText(script)==external&&readText(path)==beforeConfig,
            "Rollback overrode an external edit or activated revoked configuration");
    } else if(variant=="launch-power-rollback") {
        const auto countFiles=[&]{return std::distance(fs::directory_iterator(game),fs::directory_iterator{});};
        const auto beforeFiles=countFiles();
        bool refusedBefore=false;
        const auto beforeMove=[&]{return countFiles()==beforeFiles;};
        try { workspaceLaunchFileActionWithAccounts("updateLaunchFile",args(next),accounts,beforeMove); }
        catch(const std::runtime_error& e) { refusedBefore=std::string_view(e.what())=="media-power-superseded"; }
        require(refusedBefore&&countFiles()==beforeFiles&&readText(script)==original&&readText(path)==beforeConfig,
            "Revocation before script activation leaked staging files or changed the original");
        unsigned revokedAfterScript=0;
        bool refused=false;
        const auto current=[&]{
            if(readText(script)==original)return true;
            ++revokedAfterScript;
            return false;
        };
        try { workspaceLaunchFileActionWithAccounts("saveLaunchConfiguration",args(next),accounts,current); }
        catch(const std::runtime_error& e) { refused=std::string_view(e.what())=="media-power-superseded"; }
        require(refused&&revokedAfterScript==1&&readText(script)==original&&readText(path)==beforeConfig,
            "Revocation after script activation did not roll back the owned script and preserve the config");
        require(workspaceLaunchFileActionWithAccounts("saveLaunchConfiguration",args(next),accounts,[]{return true;}).at("scriptSync")=="updated"&&
            readText(script)!=original&&readText(path)!=beforeConfig,"An explicit current save did not commit both launch changes");
    } else if(variant=="bad-bat") {
        bool refused=false;
        try { action("saveLaunchConfiguration",next); } catch(const std::runtime_error&) { refused=true; }
        require(refused&&readText(script)==original&&readText(path)==beforeConfig,"Invalid BAT changed script or configuration");
    } else if(variant=="ordinary-keeps-vbs") {
        require(workspaceLaunchFileAction("saveLaunchConfiguration",args({{"mode","direct"}})).at("saved")==true,
            "Ordinary save failed without Steam account evidence");
        require(readText(script)==original,"Ordinary save changed advanced script");
    } else {
        const auto initial=action("saveLaunchConfiguration",next);
        require(initial.at("saved")==true,"Launch settings did not save");
        launch::Configuration expected;
        expected.gameRoot=game;expected.primaryExecutable=exe;expected.source=bat;
        const auto bytes=launch::scriptBytes(expected);
        const std::string expectedBat(bytes.begin(),bytes.end());
        if(variant=="auto-switch-bat" || variant=="legacy-auto-alias") {
            require(readText(script)==expectedBat && initial.at("scriptSync")=="updated","Untouched auto script was not synchronized to BAT");
            require(action("saveLaunchConfiguration",next).at("scriptSync")=="current","Equal generated script was not kept as current");
            if(variant=="legacy-auto-alias") {
                const auto alias=toUtf8((exe.parent_path()/L"."/exe.filename()).wstring());
                const auto document=readJson(path,json::object());
                require(document.at("items").at(alias).at("name")=="keep legacy metadata"&&
                    document.at("items").at(alias).at("launchConfiguration")==previous,
                    "Save overwrote the historical alias instead of superseding it");
                const auto& canonical=document.at("items").at(toUtf8(normalizedPathKey(exe)));
                require(canonical.at("name")==document.at("items").at(alias).at("name")&&
                    canonical.at("cover")==document.at("items").at(alias).at("cover")&&
                    canonical.at("artworkProtection")==document.at("items").at(alias).at("artworkProtection"),
                    "Canonical launch write hid the legacy title or artwork");
                require(workspaceSnapshot(false).at("launchConfigurations").at(toUtf8(exe.wstring()))==next,
                    "Workspace snapshot still projected the stale alias");
            }
        } else {
            require(readText(script)==original,"Automatic save overwrote an edited or unproven script");
            require(initial.at("scriptSync")=="preserved","Protected script was reported as applied");
            require(action("saveLaunchConfiguration",next).at("scriptSync")=="preserved","Repeated save overwrote protected script");
            if(variant=="confirmed-update") {
                const auto explicitWrite=action("updateLaunchFile",next);
                const auto backup=fs::path(toWide(jsonStringOr(explicitWrite,"backup")));
                require(explicitWrite.at("updated")==true&&readText(backup)==original&&readText(script)==expectedBat,
                    "Explicit update failed to back up and replace edited script");
                require(action("saveLaunchConfiguration",next).at("scriptSync")=="current","Explicit update did not reconcile auto settings");
            }
        }
    }
    require(readText(vdf)==beforeVdf&&!fs::exists(launch::wrapperPath(exe.parent_path())),"Save rewrote the card or created a second script");
}

static void verifyLaunchScriptPath(const fs::path& root, std::string_view variant, bool sync=false) {
    namespace launch = custom_steam_library::launch_file;
    g_dataRoot = root/L"data";
    const bool exactLegacyConflict = variant == "legacy-exact-owner-conflict";
    const auto game = root/L"Game", directory = exactLegacyConflict ? game : game/L"bin", primary = game/L"bin"/L"Game.exe";
    const auto original = launch::wrapperPath(game), fallback = launch::wrapperPath(directory);
    const auto steam = root/L"Steam";
    const bool recovering = variant == "empty-wrapper" || variant == "directory-wrapper" ||
        variant == "oversized-wrapper" || variant == "locked-empty-wrapper";
    fixtureFile(primary);
    if (!sync && !recovering && variant != "missing-original") fixtureFile(original);
    const auto pathText = [](const fs::path& path) { return toUtf8(path.wstring()); };
    json inventory{{"schemaVersion",1},{"games",json::array({{{"gameDirectory",pathText(directory)},
        {"primaryExecutable",pathText(primary)},{"status","ready"}}})}};
    const auto writeInventory = [&] { writeFixtureJson(g_dataRoot/L"state"/L"library-scan.json",inventory); };
    if (variant == "ordinary-save") {
        writeInventory();
        const auto result = workspaceLaunchFileAction("saveLaunchConfiguration", {{"gameDirectory",pathText(directory)},
            {"executable",pathText(primary)},{"configuration",{{"mode","direct"}}}});
        require(jsonBoolOr(result,"saved",false) && !fs::exists(fallback),"Ordinary save activated or created VBS");
        return;
    }
    json accounts{{"steamStatus", "ready"},{"accounts",json::array()}};
    const auto addCard = [&](const std::string& account, const fs::path& script, bool legacy, const std::string& boundAccount,
                             const fs::path& boundPrimary) {
        const auto vdf = steam/L"userdata"/toWide(account)/L"config"/L"shortcuts.vdf";
        fs::create_directories(vdf.parent_path());
        constexpr uint32_t id=3221225473u;
        auto start=script.parent_path();
        if (!legacy) {
            const json binding{{"schemaVersion",1},{"accountId",boundAccount},{"shortcutAppId",id},
                {"shortcutsVdf",pathText(vdf)},{"script",pathText(script)},{"primaryExecutable",pathText(boundPrimary)}};
            start=launch::bindingRoot(g_dataRoot)/toWide(custom_steam_library::plan_receipt::digest(binding));
            fs::create_directories(start);
            std::ofstream bindingFile(start/L"binding.json",std::ios::binary);
            bindingFile<<binding.dump();
        }
        std::ofstream file(vdf,std::ios::binary);
        const auto text = [&](const std::string& value) { file.write(value.data(),value.size());file.put('\0'); };
        const auto field = [&](const std::string& key,const std::string& value) { file.put('\1');text(key);text(value); };
        file.put('\0');text("shortcuts");file.put('\0');text("0");
        file.put('\2');text("appid");for (unsigned i=0;i<4;++i) file.put(static_cast<char>(id>>(8*i)));
        field("exe","\""+pathText(launch::systemFile(L"wscript.exe"))+"\"");
        field("startdir","\""+pathText(start)+"\"");field("LaunchOptions",toUtf8(launch::steamOptions(script)));
        for (int i=0;i<3;++i) file.put('\10');
        file.close();
        require(file.good(),"Fixture VDF could not be written");
        accounts["accounts"].push_back({{"accountId",account},{"steamRoot",pathText(steam)},{"shortcutsVdf",pathText(vdf)}});
    };
    const bool legacy=exactLegacyConflict || variant=="legacy-alias" || variant=="legacy-contested" || variant=="legacy-recovered";
    if ((legacy && !exactLegacyConflict) || variant=="wrong-account") inventory["games"][0]["alternateGameDirectories"]=json::array({pathText(game)});
    if (variant=="legacy-contested") inventory["games"].push_back({{"gameDirectory",pathText(game)},{"primaryExecutable",nullptr}});
    if (exactLegacyConflict) inventory["games"].push_back({{"gameDirectory",pathText(game)},{"primaryExecutable",nullptr}});
    if (variant=="legacy-recovered") inventory["libraryScanRecovery"]={{"schemaVersion",1},{"requiresFreshScan",true}};
    if (variant!="no-account") addCard("19627",original,legacy,variant=="wrong-account" ? "22202" : "19627",primary);
    else accounts["steamStatus"]="not-installed";
    if (variant=="multiple-paths") addCard("22202",fallback,false,"22202",primary);
    if (variant=="shared-with-other-game") addCard("22202",original,false,"22202",game/L"Other.exe");
    if (variant=="same-path-multiple-accounts") addCard("22202",original,false,"22202",primary);
    writeInventory();
    if (exactLegacyConflict) {
        const auto before = readText(original);
        const auto vdf = fs::path(toWide(jsonStringOr(accounts["accounts"][0], "shortcutsVdf")));
        const auto originalVdf = readText(vdf);
        const json args = {{"gameDirectory",pathText(game)},{"executable",pathText(primary)},
            {"configuration",{{"mode","auto"}}}};
        bool refused = false;
        try { workspaceLaunchFileActionWithAccounts("updateLaunchFile", args, accounts); }
        catch (const std::runtime_error&) { refused = true; }
        require(refused && readText(original) == before && readText(vdf) == originalVdf,
            "Editor rewrote a legacy script without a unique owner");
        inventory["games"].erase(1);
        writeInventory();
        require(workspaceLaunchFileActionWithAccounts("launchFileState",args,accounts)["script"] == pathText(original),
            "Resolving the inventory conflict did not recover the original script");
        return;
    }
    if(recovering) {
        const auto vdf = fs::path(toWide(jsonStringOr(accounts["accounts"][0],"shortcutsVdf")));
        const auto before = readText(vdf);
        const auto args = json{{"gameDirectory",pathText(directory)},{"executable",pathText(primary)},
            {"configuration",{{"mode","auto"}}}};
        const auto action = [&](const char* cmd) { return workspaceLaunchFileActionWithAccounts(cmd,args,accounts); };
        if(variant == "directory-wrapper") fs::create_directory(original);
        else writeHostBytesAtomic(original, {});
        if(variant == "oversized-wrapper") fs::resize_file(original, 4u*1024*1024+1);
        require(action("launchFileState").at("script") == pathText(original), "Recovery must target the original card's wrapper");
        if(variant == "empty-wrapper") {
            const auto state = action("launchFileState");
            require(state.at("fileState") == "empty", "Empty script was not offered for repair");
            require(action("saveLaunchConfiguration").at("scriptSync") == "preserved" && fs::file_size(original) == 0,
                "Saving auto must not replace an empty file without an explicit update");
            const auto repaired = action("updateLaunchFile");
            const auto backup = fs::path(toWide(jsonStringOr(repaired,"backup")));
            const auto expected = launch::scriptBytes({game,primary});
            require(repaired.at("updated") == true && repaired.at("fileState") == "present" &&
                fs::is_regular_file(backup) && fs::file_size(backup) == 0 &&
                readText(original) == std::string(expected.begin(),expected.end()), "Explicit repair did not preserve and replace the empty file");
            require(action("updateLaunchFile").at("unchanged") == true, "Repeated update should not rewrite the repaired file");
        } else {
            const bool locked = variant == "locked-empty-wrapper";
            HostIoHandle lock{locked ? CreateFileW(original.c_str(),GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr) : INVALID_HANDLE_VALUE};
            require(!locked || lock.value != INVALID_HANDLE_VALUE,"Could not hold the fixture lock");
            bool rejected=false;
            try { action("updateLaunchFile"); } catch(const std::runtime_error&) { rejected=true; }
            require(rejected,"Unverifiable wrapper was overwritten");
            if(variant == "directory-wrapper") require(fs::is_directory(original),"Directory replaced by script");
            if(variant == "oversized-wrapper") require(fs::file_size(original) == 4u*1024*1024+1,"Oversized file overwritten");
        }
        require(readText(vdf) == before && !fs::exists(fallback),"Repair rewrote the Steam card or generated a second wrapper");
        return;
    }
    if(sync){verifyLaunchScriptSync(game,primary,accounts,variant);return;}
    json scan;
    auto owner=workspaceLaunchOwner({{"gameDirectory",pathText(directory)},{"executable",pathText(primary)}},&scan);
    const bool mustRefuse = variant=="wrong-account" || variant=="legacy-contested" || variant=="legacy-recovered" ||
        variant=="multiple-paths" || variant=="shared-with-other-game";
    fs::path resolved;
    try { resolved=resolveWorkspaceLaunchScript(owner,scan,accounts); }
    catch (...) { if (mustRefuse) return; throw; }
    require(!mustRefuse,"Conflicting file ownership was accepted");
    require(launch::samePath(resolved, variant=="no-account" ? fallback : original),"Editor did not resolve the expected script path");
    require(!fs::exists(fallback),"Lookup itself generated a replacement script");
    if (variant=="missing-original") require(launch::mayCreateWrapper(resolved),"Explicit creation cannot restore the missing original");
    if (variant=="managed-reverse") {
        owner.gameRoot=resolved.parent_path();
        owner.manual=true;
        owner.command=L"@echo off\r\nrem fixture command, not executed";
        const auto bytes=launch::scriptBytes(owner);
        const auto written=writeWorkspaceLaunchScript(resolved,{reinterpret_cast<const char*>(bytes.data()),bytes.size()},true);
        require(written.changed && readText(written.backup,256)=="fixture; local only" && !fs::exists(fallback),
            "Updating the resolved script did not update and back up the original in place");
    }
}

static void verifyLaunchDeleteAdmission(const fs::path& root, std::string_view variant) {
    const auto script=root/L"Game"/L"StartGame.vbs";
    const auto steam=root/L"Steam", account=steam/L"userdata"/L"19627", vdf=account/L"config"/L"shortcuts.vdf";
    fixtureFile(script);
    json accounts={{"steamStatus","ready"},{"accounts",json::array({{{"accountId","19627"},
        {"steamRoot",toUtf8(steam.native())},{"shortcutsVdf",toUtf8(vdf.native())}}})}};
    if(variant=="no-installation"||variant=="no-account"||variant=="unknown") {
        accounts["steamStatus"]=variant=="no-installation"?"not-installed":variant=="no-account"?"installed-no-account":"unknown";
        accounts["steamInstalled"]=variant=="no-account";
        accounts["accounts"]=json::array();
        if(variant=="no-account") {
            fs::create_directories(steam);
            accounts["steamPath"]=toUtf8(steam.native());
        }
    } else if(variant!="missing-account-directory") {
        fs::create_directories(variant=="missing-config"?account:vdf.parent_path());
        if(variant=="unreadable-shortcuts")fs::create_directory(vdf);
        if(variant=="partial")accounts["partialAccounts"]=true;
        if(variant=="referenced") {
            std::string bytes;
            const auto field=[&](char type,std::string_view key){bytes.push_back(type);bytes.append(key);bytes.push_back(0);};
            field(0,"shortcuts");field(0,"0");field(1,"Exe");
            bytes+=toUtf8(workspaceLaunch::systemFile(L"wscript.exe").native()); bytes.push_back(0);
            field(1,"LaunchOptions");bytes+=toUtf8(workspaceLaunch::steamOptions(script)); bytes.push_back(0);
            bytes.append(3,8);
            writeHostBytes(vdf,bytes);
        }
    }
    const bool shouldPass=variant=="no-installation"||variant=="no-account"||variant=="missing-config"||variant=="missing-vdf";
    bool accepted=false;
    try {requireUnreferencedWorkspaceLaunchFile(accounts,script);accepted=true;} catch(const std::runtime_error&) {}
    require(accepted==shouldPass,shouldPass?"Confirmed empty Steam inventory still blocked deletion":"Unknown Steam state or referenced script was admitted");
    require(readText(script)=="fixture; local only","Delete admission check changed the script");
}

static void verifyJoinedArtworkPreview(const fs::path& root, std::string_view scenario) {
    g_dataRoot = root / L"data";
    const auto overrides = g_dataRoot / L"config" / L"manual-overrides.json";
    writeFixtureJson(overrides, {{"items", json::object()}});
    const auto grid = root / L"Steam" / L"userdata" / L"22202" / L"config" / L"grid";
    const auto source = grid / L"4000000000p.png";
    const auto exe = toUtf8((root / L"Game" / L"Game.exe").wstring());
    fixtureFile(source);
    json item = {{"status", "already-in-steam"}, {"primaryExecutable", exe}, {"accountId", "22202"},
        {"shortAppId", "4000000000"}, {"gridDirectory", toUtf8(grid.wstring())}};
    if (scenario == "readonly-original")
        require(SetFileAttributesW(source.c_str(), FILE_ATTRIBUTE_READONLY), "Could not set read-only source");
    const auto project = [&] {
        json plan = {{"items", json::array({item})}};
        attachWorkspaceArtwork(plan, json::object());
        return jsonObjectOr(plan["items"][0], "artworkPreview");
    };
    const auto initial = project();
    require(initial.contains("tall"), "Initial grid cover unavailable");
    const auto before = initial["tall"];
    const auto cached = fs::path(toWide(jsonStringOr(before, "portableFile")));
    if (scenario == "unchanged-and-locked-source") {
        const auto stamp = fs::last_write_time(cached);
        require(project()["tall"] == before, "Unchanged artwork acquired a different preview identity");
        const auto handle = CreateFileW(source.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        require(handle != INVALID_HANDLE_VALUE, "Could not lock test cover");
        json during;
        try { during = project(); } catch (...) { CloseHandle(handle); throw; }
        CloseHandle(handle);
        require(during.contains("tall") && during["tall"] == before && fs::last_write_time(cached) == stamp,
            "A read-locked but unchanged source did not retain its own projection");
    } else if (scenario == "same-path-replacement" || scenario == "readonly-original") {
        const auto stamp = fs::last_write_time(source);
        const auto stage = source.parent_path() / L"replacement.png";
        auto bytes = readText(source);
        bytes[0] = 'F';
        { std::ofstream out(stage, std::ios::binary); out << bytes; }
        fs::last_write_time(stage, stamp);
        if (scenario == "readonly-original")
            require(SetFileAttributesW(source.c_str(), FILE_ATTRIBUTE_NORMAL), "Could not replace read-only original");
        require(MoveFileExW(stage.c_str(), source.c_str(), MOVEFILE_REPLACE_EXISTING), "Could not replace test cover");
        const auto after = jsonObjectOr(project(), "tall");
        require(!jsonStringOr(after, "previewRevision").empty() &&
            jsonStringOr(after, "previewRevision") != jsonStringOr(before, "previewRevision"),
            "Same path, size and mtime replacement still has the old browser identity");
        require(readText(fs::path(toWide(jsonStringOr(after, "portableFile")))) == bytes, "Projection kept old bytes");
    } else if (scenario == "removed-source") {
        fs::remove(source);
        require(!project().contains("tall"), "Removed cover resurfaced from a disposable cache");
    } else if (scenario == "different-grid-root") {
        item["gridDirectory"] = toUtf8((root / L"OtherSteam" / L"userdata" / L"22202" / L"config" / L"grid").wstring());
        require(!project().contains("tall"), "Another installation inherited stale cover bytes");
    } else if (scenario == "account-switch") {
        item["accountId"] = "55555";
        item["gridDirectory"] = toUtf8((root / L"Steam" / L"userdata" / L"55555" / L"config" / L"grid").wstring());
        require(!project().contains("tall"), "Another account inherited stale cover bytes");
    } else if (scenario == "full-id-horizontal") {
        const auto fullId = std::to_wstring((uint64_t{4000000000} << 32) | 0x02000000ull);
        const auto full = grid / (fullId + L".jpg");
        fixtureFile(full);
        auto after = jsonObjectOr(project(), "long");
        require(jsonStringOr(after, "file") == toUtf8(full.wstring()), "Existing desktop horizontal image was not visible");
        const auto shortPath = grid / L"4000000000.png";
        fixtureFile(shortPath);
        after = jsonObjectOr(project(), "long");
        require(jsonStringOr(after, "file") == toUtf8(shortPath.wstring()), "Full-ID preview displaced the short-ID image");
    } else if (scenario == "deleted-slot") {
        writeFixtureJson(overrides, {{"items", {{exe, {{"artworkProtection", {{"cover", "deleted"}}}}}}}});
        require(!project().contains("tall"), "Deleted cover resurfaced from grid/cache");
    } else if (scenario == "manual-slot") {
        const auto manual = g_dataRoot / L"artwork" / L"Override.png";
        fixtureFile(manual);
        writeFixtureJson(overrides, {{"items", {{exe, {{"cover", {{"file", toUtf8(manual.wstring())}}}}}}}});
        const auto selected = jsonObjectOr(project(), "tall");
        require(jsonStringOr(selected, "source") == "manual", "Grid displaced a valid manual cover");
    } else if (scenario == "canonical-manual-slot") {
        const auto executable=fs::path(toWide(exe));
        const auto key=toUtf8(normalizedPathKey(executable));
        require(exe<key,"Alias must sort before the canonical record");
        const auto stale=g_dataRoot/L"artwork"/L"Stale.png", saved=g_dataRoot/L"artwork"/L"Saved.png";
        fixtureFile(stale);fixtureFile(saved);
        json items={{exe,{{"name","legacy name"},{"steamId",1091500},{"cover",{{"file",toUtf8(stale.wstring())}}},
            {"artworkProtection",{{"wallpaper","deleted"}}},{"launchConfiguration",{{"mode","direct"}}}}}};
        writeFixtureJson(overrides,{{"items",items}});
        require(jsonStringOr(jsonObjectOr(project(),"tall"),"portableFile")==toUtf8(stale.wstring()),"Legacy-only artwork was not projected");
        fixtureFile(executable);
        const auto receipt=executeWorkspaceCommand("saveArtworkOverride",{{"executable",exe},{"clearCover",true},{"deferSnapshot",true}},nullptr,nullptr,{},[]{return true;});
        require(receipt.value("saved",false),"Explicit save did not accept the legacy-only record");
        auto persisted=readJson(overrides,json::object()).at("items");
        const auto& edit=persisted.at(key);
        auto launches=custom_steam_library::launch_file::indexSavedLaunchConfigurations(json{{"items",persisted}},toWide);
        require(persisted.at(exe)==items.at(exe)&&edit.at("name")==items.at(exe).at("name")&&
            !edit.contains("launchConfiguration")&&launches.at(toWide(key)).value==items.at(exe).at("launchConfiguration")&&edit.at("artworkProtection").at("wallpaper")=="deleted"&&
            edit.at("artworkProtection").at("cover")=="deleted"&&!project().contains("tall"),"First artwork save lost legacy siblings or resurfaced the deleted cover");
        items[key]={{"cover",{{"file",toUtf8(saved.wstring())}}}};
        writeFixtureJson(overrides,{{"items",items}});
        auto selected=jsonObjectOr(project(),"tall");
        require(jsonStringOr(selected,"portableFile")==toUtf8(saved.wstring()),"Stale alias displaced the saved cover in the preview");
        require(manualArtworkOverrideForExecutable({{"items",items}},exe)==items[key],"Single-record lookup still preferred the legacy alias");
        const auto optiCover=[&]{
            OptiCatalogArtworkIndex index([]{return false;});
            return index.coverFor({toUtf8(executable.parent_path().wstring()),exe,"Game","",0});
        };
        require(optiCover()==toUtf8(saved.wstring()),"OPT projection ignored the saved cover");
        items[key]={{"artworkProtection",{{"cover","deleted"}}}};
        writeFixtureJson(overrides,{{"items",items}});
        require(!project().contains("tall"),"Deleted cover resurfaced from the legacy alias or Steam grid");
        require(optiCover().empty(),"OPT projection resurrected deleted cover from the legacy alias");
        items[key]={{"name","Current name"}};
        writeFixtureJson(overrides,{{"items",items}});
        require(jsonStringOr(jsonObjectOr(project(),"tall"),"portableFile")==toUtf8(stale.wstring())&&optiCover()==toUtf8(stale.wstring()),
            "Metadata-only canonical record hid the historical cover");
        const auto split=readArtworkOverrides().at("items").at(key);
        require(split.at("name")=="Current name"&&split.at("artworkProtection").at("wallpaper")=="deleted"&&
            !split.contains("steamId")&&!split.contains("launchConfiguration")&&readJson(overrides,json::object()).at("items")==items,
            "Static projection changed stored data, identity, or launch settings");
    } else if (scenario == "opti-uses-current-grid-only") {
        item["gameDirectory"] = toUtf8((root / L"Game").wstring());
        item["artworkPreview"] = initial;
        writeFixtureJson(workspacePlanPath(), {{"libraryState", toUtf8((g_dataRoot / L"state" / L"library-scan.json").wstring())},
            {"summary", json::object()}, {"items", json::array({item})}});
        const auto cover = [&] {
            OptiCatalogArtworkIndex index([] { return false; });
            return index.coverFor({jsonStringOr(item, "gameDirectory"), exe, "Game", "", 0});
        };
        require(cover() == toUtf8(source.wstring()), "OPT chose an old preview over the current original");
        fs::remove(source);
        require(cover().empty(), "OPT used a saved preview after the source was removed");
    }
}

static void verifyProspectiveLaunchOwner(const fs::path& root, bool unresolved) {
    namespace launch = custom_steam_library::launch_file;
    g_dataRoot = root/L"data";
    const auto game = root/L"Game", exe = game/L"Game.exe", other = game/L"Other.exe";
    fixtureFile(exe);
    fixtureFile(other);
    const auto text = [](const fs::path& p){return toUtf8(p.wstring());};
    json inventory{{"games",json::array({{{"gameDirectory",text(game)},{"primaryExecutable",text(exe)},{"status","ready"}},
        {{"gameDirectory",text(game)},{"primaryExecutable",unresolved ? "" : text(other)},{"status",unresolved ? "needs-primary" : "ready"}}})}};
    const auto writeInventory = [&]{writeFixtureJson(g_dataRoot/L"state"/L"library-scan.json",inventory);};
    writeInventory();
    const auto steam = root/L"Steam", vdf = steam/L"userdata"/L"22202"/L"config"/L"shortcuts.vdf";
    if (unresolved) fs::create_directories(vdf.parent_path());
    const json accounts = unresolved ? json{{"steamStatus","ready"},{"accounts",json::array({
        {{"accountId","22202"},{"steamRoot",text(steam)},{"shortcutsVdf",text(vdf)}}})}} :
        json{{"steamStatus","not-installed"},{"steamInstalled",false},{"accounts",json::array()}};
    json args{{"gameDirectory",text(game)},{"executable",text(exe)},{"configuration",{{"mode","direct"}}}};
    const auto action = [&](const char* cmd){return workspaceLaunchFileActionWithAccounts(cmd,args,accounts);};
    require(action("saveLaunchConfiguration").at("saved")==true,"Ordinary launch was blocked by a VBS owner conflict");
    args["configuration"]["mode"]="auto";
    const auto script = launch::wrapperPath(game);
    bool rejected = false;
    try {action("createLaunchFile");} catch(const std::runtime_error&){rejected=true;}
    require(rejected&&!fs::exists(script)&&!fs::exists(vdf),"Host created an unowned wrapper before any Steam card existed");
    fixtureFile(script);
    const auto original = readText(script);
    rejected = false;
    try {action("updateLaunchFile");} catch(const std::runtime_error&){rejected=true;}
    require(rejected&&readText(script)==original,"Host updated the pre-existing ambiguous wrapper");
    fs::remove(script);
    inventory["games"].erase(1);
    writeInventory();
    require(action("createLaunchFile").at("created")==true&&fs::is_regular_file(script)&&!fs::exists(vdf),
        "Unique owner could not create the original wrapper on retry");
}

static void verifyPreviewReadiness(const fs::path& root, std::string_view mode) {
    g_dataRoot=root/L"data";
    const bool longOnly=mode=="long-cached"||mode=="long-identity";
    const auto* previewType=longOnly?"long":"tall";
    const auto* manualSlot=longOnly?"long":"cover";
    const auto exe=root/L"Game"/L"Game.exe", original=g_dataRoot/L"artwork"/L"chosen.png";
    const auto artDir=g_dataRoot/L"artwork"/L"fixture";
    fixtureFile(exe);
    json artwork=json::array();
    for(const auto* type:{"tall","long","hero"}) {
        const auto path=artDir/toWide(std::string(type)+".png");fixtureFile(path);
        json row={{"type",type},{"ok",true},{"portableFile",toUtf8(path.wstring())},{"provider","steam"}};
        if(std::string_view(type)==previewType)row["previewOnlyManualFallback"]=true;
        artwork.push_back(row);
    }
    const auto exeText=toUtf8(exe.wstring()), key=toUtf8(normalizedPathKey(exe));
    const json manual={{manualSlot,{{"file",toUtf8(original.wstring())}}},{"artworkProtection",{{manualSlot,"manual"}}}};
    const auto overrides=mode=="cleared"?json{{"items",json::object()}}:json{{"items",{{key,manual}}}};
    const json identity={{"appId",4012810},{"steamVerificationStatus","steam-verified"},{"identityStatus","verified"},
        {"primaryProvider","steam"},{"resolverVersion","steam-official-fuzzy-global-v4"}};
    const json game={{"primaryExecutable",exeText},{"gameDirectory",toUtf8(exe.parent_path().wstring())},
        {"directoryName","Fixture Game"},{"status","ready"}};
    writeFixtureJson(g_dataRoot/L"config"/L"manual-overrides.json",overrides);
    writeFixtureJson(artDir/L"manifest.json",{{"exe",exeText},{"match",identity},{"artwork",artwork}});
    json snapshot={{"library",{{"games",json::array({game})}}},{"manualOverrides",overrides},{"resolvedIdentities",{{key,identity}}}};
    if(mode=="restored")fixtureFile(original);
    snapshot["steamPlan"]=buildLocalSteamPlanSnapshot(snapshot);
    auto& plan=snapshot["steamPlan"];
    auto& row=plan["items"][0];
    if(mode=="identity"||mode=="long-identity") {
        row["status"]="needs-steam-verification";row.erase("steamStoreAppId");row.erase("storefrontAppId");
        plan["summary"]={{"needsIdentity",1},{"needsSteamVerification",1}};
    } else if(mode=="waiting") {
        row["status"]="needs-minimum-artwork";plan["summary"]={{"needsMinimumArtwork",1}};
    } else if(mode=="cached-ready") {
        row["status"]="ready-to-add";plan["summary"]={{"readyToAdd",1}};
    } else if(mode=="long-cached") {
        row["status"]="ready-not-selected";plan["summary"]={{"readyNotSelected",1}};
    }
    if(longOnly)row.erase("artwork");
    attachArtworkPreviews(plan);
    projectResolvedIdentityIntoPendingPlan(snapshot);
    projectCompletedArtworkIntoPendingPlan(snapshot);
    const auto preview=jsonObjectOr(jsonObjectOr(row,"artworkPreview"),previewType);
    const auto readback=jsonObjectOr(row,"artwork");
    require(jsonIntegerOr(row,"steamStoreAppId",0)==4012810,"Readiness lost verified SteamID");
    if(longOnly) {
        const bool cached=mode=="long-cached";
        require(jsonStringOr(row,"status")== (cached?"ready-not-selected":"ready-to-add")&&
            jsonIntegerOr(plan["summary"],cached?"readyNotSelected":"readyToAdd",0)==1&&
            jsonBoolOr(readback,"minimumComplete",false)&&!jsonBoolOr(readback,"long",false),"Optional landscape changed import selection or became publishable");
        require(jsonBoolOr(preview,"previewOnlyManualFallback",false)&&jsonBoolOr(readback,"automaticSlotsComplete",false),
            "Optional temporary landscape left the cached row eligible for repeat scraping");
    } else if(mode=="restored") {
        require(jsonStringOr(row,"status")=="ready-to-add"&&jsonStringOr(preview,"provider")=="manual-override"&&
            jsonBoolOr(readback,"minimumComplete",false),"Original did not restore readiness");
    } else {
        require(jsonStringOr(row,"status")=="needs-minimum-artwork"&& !jsonBoolOr(readback,"minimumComplete",false)&&
            !jsonBoolOr(readback,"tall",false)&&jsonIntegerOr(plan["summary"],"readyToAdd",0)==0&&
            jsonIntegerOr(plan["summary"],"needsMinimumArtwork",0)==1,"Temporary portrait promoted plan or counters");
        if(mode=="cleared")require(preview.empty()&&!jsonBoolOr(readback,"automaticSlotsComplete",false),"Cleared choice reused stale preview or blocked retry");
        else require(jsonBoolOr(preview,"previewOnlyManualFallback",false)&&!jsonStringOr(preview,"url").empty()&&
            jsonBoolOr(readback,"automaticSlotsComplete",false),"Preview disappeared or left missing manual slot eligible for retry");
    }
}

static void verifyManualOriginalPreview(const fs::path& root,std::string_view mode) {
    g_dataRoot=root/L"data";
    const auto exe=root/L"Game"/L"Game.exe", original=root/L"chosen.png", portable=g_dataRoot/L"bad.png";
    const auto artDir=g_dataRoot/L"artwork"/L"fixture", recovered=artDir/L"tall.png";
    for(const auto& path:{exe,original,portable,recovered})fixtureFile(path);
    const auto text=[](const auto& path){return toUtf8(path.wstring());};
    const json choice={{"file",text(original)},{"portableFile",text(portable)},{"updatedAt",42}};
    json current=choice;
    if(mode=="new-choice")current["updatedAt"]=43;
    const auto selected=mode=="deleted"?"deleted":"manual";
    const auto overrides=g_dataRoot/L"config"/L"manual-overrides.json";
    json overrideDocument;
    auto& selection=overrideDocument["items"][toUtf8(normalizedPathKey(exe))];
    selection["cover"]=current;
    selection["artworkProtection"]["cover"]=selected;
    writeFixtureJson(overrides,overrideDocument);
    const auto manifest=artDir/L"manifest.json";
    const auto manifestExe=mode=="foreign-game"?root/L"Other.exe":exe;
    json image={{"type","tall"},{"ok",true},{"file",text(original)},{"portableFile",text(recovered)},
        {"provider","manual-override"},{"sha256",std::string(64,'a')},{"manualRecovery",choice}};
    json document={{"exe",text(manifestExe)},{"artwork",json::array()}};
    document["artwork"].push_back(image);
    writeFixtureJson(manifest,document);
    const auto saved=readText(overrides);
    json plan={{"items",json::array({{{"primaryExecutable",text(exe)},{"artworkManifest",text(manifest)}}})}};
    attachArtworkPreviews(plan);
    const auto result=jsonObjectOr(jsonObjectOr(plan["items"][0],"artworkPreview"),"tall");
    if(mode=="recovered")require(jsonStringOr(result,"portableFile")==text(recovered)&&result.value("manualRecovery",json::object())==choice,
        "Host preferred the broken portable file over the verified original");
    else if(mode=="deleted")require(result.empty(),"Recovery revived a deleted choice");
    else require(!result.contains("manualRecovery")&&jsonStringOr(result,"portableFile")==text(portable),"Recovery followed stale ownership or a new choice");
    require(readText(overrides)==saved,"Reading a preview rewrote the original choice");
}

static void verifyManualRecoveryConsumers(const fs::path& root, std::string_view mode) {
    g_dataRoot = root/L"data";
    const bool cachedPlan = mode.starts_with("cached-"), priorOnly = mode == "cached-plan-only" || mode == "cached-long-only";
    const bool longOnly = mode == "cached-long-only";
    const auto* type = longOnly ? "long" : "tall";
    const auto exe = root/L"Game"/L"Game.exe", artwork = g_dataRoot/L"artwork"/L"fixture";
    const auto manifest = artwork/L"manifest.json", cached = artwork/toWide(std::string(type)+".png");
    fixtureFile(exe);
    fixtureFile(cached);
    const auto text = [](const fs::path& path) { return toUtf8(path.wstring()); };
    const auto key = toUtf8(normalizedPathKey(exe));
    const auto original = text(root/L"original.png");
    const json choice = {{"file", original}, {"portableFile", text(g_dataRoot/L"old-copy.png")}, {"updatedAt", 42}};
    json manual = {{"cover", choice}, {"artworkProtection", {{"cover", "manual"}}}};
    if (mode == "local-clear" || cachedPlan || mode == "opti-plan-clear") manual = json::object();
    if (mode == "local-reselect" || mode == "opti-manifest-reselect") manual["cover"]["updatedAt"] = 43;
    json cover = {{"type", type}, {"ok", true}, {"file", original}, {"portableFile", text(cached)},
        {"provider", "manual-override"}, {"manualRecovery", choice}};
    if (mode == "opti-preview-only") {
        cover.erase("manualRecovery");
        cover["previewOnlyManualFallback"] = true;
        cover["provider"] = "steam";
    }
    const json overrides = {{"items", {{key, manual}}}};
    writeFixtureJson(g_dataRoot/L"config"/L"manual-overrides.json", overrides);
    const json game = {{"primaryExecutable", text(exe)}, {"gameDirectory", text(exe.parent_path())},
        {"directoryName", "Fixture Game"}, {"status", "ready"}};
    if (mode.starts_with("opti-")) {
        if (mode != "opti-plan-clear") writeFixtureJson(manifest, {{"exe", text(exe)}, {"artwork", json::array({cover})}});
        if (mode == "opti-plan-clear" || mode == "opti-preview-only") {
            auto planned = game, preview = cover;
            preview.erase("file");
            planned["artworkPreview"]["tall"] = std::move(preview);
            writeFixtureJson(workspacePlanPath(), {{"libraryState", text(g_dataRoot/L"state"/L"library-scan.json")},
                {"summary", json::object()}, {"items", json::array({planned})}});
        }
        OptiCatalogArtworkIndex index([]{return false;});
        const auto source = index.coverFor({text(exe.parent_path()), text(exe), "Game", "", 0});
        require(source == (mode == "opti-current" ? text(cached) : std::string{}), "OPT exported an invalidated or preview-only image, or lost its current recovery");
        return;
    }
    const json identity = {{"appId", 4012810}, {"steamVerificationStatus", "steam-verified"}, {"identityStatus", "verified"},
        {"primaryProvider", "steam"}, {"resolverVersion", "steam-official-fuzzy-global-v4"}};
    json rows = json::array();
    if (!priorOnly) rows.push_back(cover);
    if (!longOnly) for (const auto* other : {"long", "hero"}) {
        const auto path = artwork/toWide(std::string(other)+".png");
        fixtureFile(path);
        rows.push_back({{"type", other}, {"ok", true}, {"portableFile", text(path)}, {"provider", "steam"}});
    }
    writeFixtureJson(manifest, {{"exe", text(exe)}, {"match", identity}, {"artwork", rows}});
    json snapshot = {{"library", {{"games", json::array({game})}}}, {"manualOverrides", overrides}};
    snapshot["steamPlan"] = buildLocalSteamPlanSnapshot(snapshot);
    auto& plan = snapshot["steamPlan"];
    auto& item = plan["items"][0];
    const bool ready = mode == "local-current" || longOnly;
    if (cachedPlan) {
        item["status"] = "ready-to-add";
        item["artwork"] = {{"minimumComplete", true}, {"automaticSlotsComplete", true}, {"tall", true}, {"long", true}, {"hero", true}};
        plan["summary"] = {{"readyToAdd", 1}, {"needsMinimumArtwork", 0}};
        if (priorOnly) {
            cover.erase("file");
            item["artworkPreview"][type] = cover;
        }
    }
    attachArtworkPreviews(plan);
    projectCompletedArtworkIntoPendingPlan(snapshot);
    const auto state = jsonObjectOr(item, "artwork");
    require(jsonIntegerOr(item, "steamStoreAppId", 0) == 4012810, "Rechecking artwork lost verified Steam identity");
    require(jsonStringOr(item, "status") == (ready ? "ready-to-add" : "needs-minimum-artwork") &&
        jsonBoolOr(state, "tall", !ready) == ready && jsonBoolOr(state, "automaticSlotsComplete", mode != "local-current") == (mode == "local-current") &&
        jsonIntegerOr(plan["summary"], "readyToAdd", -1) == (ready ? 1 : 0), "Host retained stale artwork readiness or lost its current recovery");
}

static void verifyNativeCoverTarget(const fs::path& root, std::string_view mode) {
    g_dataRoot = root / L"data";
    const auto steamApps = root / L"steamapps", directory = steamApps / L"common" / L"A1";
    const auto manifest = steamApps / L"appmanifest_4209920.acf";
    fs::create_directories(directory);
    {
        std::ofstream output(manifest, std::ios::binary);
        output << "\"AppState\" { \"appid\" \"" << (mode == "manifest-changed" ? "108600" : "4209920")
               << "\" \"installdir\" \"A1\" }";
    }
    const auto dir = toUtf8(directory.wstring());
    json row = {{"steamNative", true}, {"nativeSteamAppId", 4209920}, {"gameDirectory", dir},
        {"nativeSteamManifestPath", toUtf8(manifest.wstring())}, {"primaryExecutable", nullptr}};
    if (mode == "unconfirmed") row["nativeSteamScanUnconfirmed"] = true;
    auto rows = json::array({row});
    if (mode == "duplicate") rows.push_back(row);
    writeFixtureJson(g_dataRoot / L"state" / L"library-scan.json", {{"games", rows}});
    json request = {{"nativeSteamAppId", mode == "wrong-appid" ? "108600" : "4209920"},
        {"gameDirectory", mode == "wrong-directory" ? toUtf8(steamApps.wstring()) : dir}};
    if (mode == "current") {
        require(requireNativeCoverRecord(request) == row, "Manifest-backed app without EXE did not resolve");
        return;
    }
    std::string rejected;
    try {
        if (mode == "wallpaper-rejected") {
            request["clearWallpaper"] = true;
            executeWorkspaceCommand("saveArtworkOverride",request,nullptr,nullptr,{},[]{return true;});
        } else {
            requireNativeCoverRecord(request);
        }
    } catch (const std::runtime_error& e) { rejected = e.what(); }
    require(!rejected.empty(), "Invalid cover request was admitted");
    if (mode == "wallpaper-rejected")
        require(rejected == "此原生 Steam 入口只适用于封面", "Wallpaper reached the Steam write path");
    require(!fs::exists(g_dataRoot / L"config" / L"manual-overrides.json"), "Rejected request wrote artwork overrides");
}

static int shortcutFixtureWorker(int argc,wchar_t** argv) {
    const std::wstring_view command=argv[1];
    const bool restore=command==L"--restore-steam-shortcut-lifetime"||command==L"--plan-restore-steam-shortcut-lifetime";
    const bool commit=command==L"--apply-steam-shortcut-lifetime"||command==L"--restore-steam-shortcut-lifetime";
    if(commit){
        if(argc<7||std::wstring_view(argv[argc-2])!=L"--workspace-plan-power"||
            std::wstring_view(argv[argc-1])!=L"original-fixture-publication")return 9;
        argc-=2;
    }
    if(argc<7||std::wstring_view(argv[argc-2])!=L"--expected-shortcuts-vdf"||!fs::path(argv[argc-1]).is_absolute())return 8;
    auto vdf=fs::path(argv[argc-1]);
    argc-=2;
    bool valid=argc==(restore?(commit?8:6):(commit?9:7))||(restore&&!commit&&argc==5);
    valid=valid&&std::wstring_view(argv[2])==L"19627"&&std::wstring_view(argv[3])==L"3229614371"&&
        std::wstring_view(argv[4])==std::to_wstring((uint64_t{3229614371}<<32)|0x02000000ull);
    if(valid&&!restore)valid=fs::path(argv[5]).filename()==L"A game.exe"&&std::wstring_view(argv[6])==std::wstring(64,L'a');
    if(valid&&commit)valid=std::wstring_view(argv[argc-2])==std::wstring(64,L'b')&&std::wstring_view(argv[argc-1])==L"--confirm-steam-closed";
    if(!valid)return 7;
    json result={{"appid",3229614371u},{"accountId",restore&&argc>=6&&std::wstring_view(argv[5])==L"2-2-2"?"99999":"19627"},
        {"committed",commit},{"gameid",toUtf8(argv[4])},{"transactionId",restore&&!commit&&argc>=6?toUtf8(argv[5]):"1-2-3"}};
    result[restore&&!commit?"currentSha256":"beforeSha256"]=std::string(64,'b');
    if(restore&&!commit&&argc==6&&std::wstring_view(argv[5])==L"3-3-3")vdf.replace_filename(L"wrong.vdf");
    result["shortcutsVdf"]=toUtf8(vdf.native());
    if(commit)result["afterSha256"]=std::string(64,'c');
    std::cout<<result.dump()<<'\n';return 0;
}

int wmain(int argc,wchar_t** argv){
    if(argc>=2&&fs::path(argv[0]).filename()==L"SteamArtworkLab.exe"){
        if(argc==6&&std::wstring_view(argv[1])==L"--wake-network-retries"&&
            std::wstring_view(argv[4])==L"--workspace-network-power"){
            const std::wstring_view key=argv[5];
            if(key!=L"first"&&key!=L"replaced"&&key!=L"successor")return 93;
            const auto dir=fs::path(argv[0]).parent_path()/L"wake";
            std::ofstream(dir/L"launches.txt",std::ios::app|std::ios::binary)<<toUtf8(std::wstring(key))<<'\n';
            if(key==L"first"){
                fixtureFile(dir/L"entered");
                const auto deadline=GetTickCount64()+4000;
                while(!fs::exists(dir/L"release")&&GetTickCount64()<deadline)Sleep(10);
                if(!fs::exists(dir/L"release"))return 94;
            }
            std::cout<<"media-power-superseded";
            return ERROR_CANCELLED;
        }
        if(argc>=9&&std::wstring_view(argv[argc-2])==L"--workspace-manual-identify-power"){
            const fs::path output=argv[2];
            const auto jobs=fs::path(argv[0]).parent_path()/L"data"/L"cache"/L"jobs";
            if(!output.is_absolute()||!samePath(output.parent_path().parent_path(),jobs)||
                std::wstring_view(argv[argc-1]).empty())return 95;
            fixtureFile(output/L"manual-worker-started");
            Sleep(5000);
            return 96;
        }
        if(argc==9&&std::wstring_view(argv[8])==L"--workspace-identity-search"){
            const fs::path staged=argv[2];
            const auto expected=fs::path(argv[0]).parent_path()/L"data"/L"cache"/L"jobs"/L"workspace-identity-search-pending";
            const std::wstring_view query=argv[6];
            if(!staged.is_absolute()||!samePath(staged.parent_path(),expected)||
                std::wstring_view(argv[7])!=L"--metadata-only"||(query!=L"Slow identity"&&query!=L"Fresh identity"))return 93;
            const auto tmp=staged/L"rounds.tmp";
            std::ofstream(tmp,std::ios::binary)<<json{{"name",toUtf8(std::wstring(query))},{"provider","steam"},{"appId",570}}.dump();
            fs::rename(tmp,staged/L"rounds.json");
            if(query==L"Slow identity")Sleep(5000);
            return 0;
        }
        const std::wstring_view command=argv[1];
        if(command==L"--search-artwork"){
            std::cout<<"ARTWORK_SEARCH_JSON: {\"candidates\":[]}\n";
            return 0;
        }
        if(command==L"--download-artwork"&&argc==8&&std::wstring_view(argv[6])==L"--output"){
            const fs::path staged=argv[7];
            const std::wstring_view url=argv[3];
            if(url.ends_with(L"/slow")){
                auto fragment=staged;fragment+=L".yeman-tmp-fixture";
                fixtureFile(fragment);
                Sleep(5000);
                return 92;
            }
            fixtureFile(staged);
            std::cout<<"ARTWORK_DOWNLOAD_JSON: "<<json{{"path",toUtf8((url.ends_with(L"/wrong")?staged.parent_path()/L"other.jpg":staged).wstring())}}.dump()<<'\n';
            return 0;
        }
    }
    if(argc==4&&fs::path(argv[0]).filename()==L"SteamArtworkLab.exe"&&std::wstring_view(argv[1])==L"--download-console-wallpaper"){
        const auto output=fs::path(argv[3]);
        const auto expected=fs::path(argv[0]).parent_path()/L"data"/L"cache"/L"jobs"/L"console-video-search";
        if(!output.is_absolute()||!samePath(output.parent_path(),expected)||output.extension()!=L".mp4"||std::wstring_view(argv[2])!=L"unicorn-overlord-atlus")return 90;
        Sleep(2600);
        const char mp4[]={0,0,0,16,'f','t','y','p','i','s','o','m',0,0,0,0};
        std::ofstream file(output,std::ios::binary);file.write(mp4,sizeof(mp4));file.close();return file?0:91;
    }
    if(argc>=2&&fs::path(argv[0]).filename()==L"SteamArtworkLab.exe")return shortcutFixtureWorker(argc,argv);
    try{
        const bool shortcutLifetime=argc==3&&std::wstring_view(argv[2])==L"--shortcut-lifetime";
        const bool launchPaths=argc==3&&std::wstring_view(argv[2])==L"--launch-script-path";
        const bool launchSync=argc==3&&std::wstring_view(argv[2])==L"--launch-script-sync";
        const bool launchRecovery=argc==3&&std::wstring_view(argv[2])==L"--launch-script-recovery";
        const bool launchDelete=argc==3&&std::wstring_view(argv[2])==L"--launch-script-delete";
        const bool launchLegacyOwner=argc==4&&std::wstring_view(argv[2])==L"--launch-script-path"&&std::wstring_view(argv[3])==L"legacy-owner";
        const bool launchProspectiveOwner=argc==4&&std::wstring_view(argv[2])==L"--launch-script-path"&&std::wstring_view(argv[3])==L"prospective-owner";
        const bool joinedArtwork=argc==3&&std::wstring_view(argv[2])==L"--joined-artwork-preview";
        const bool previewReadiness=argc==3&&std::wstring_view(argv[2])==L"--preview-readiness";
        const bool previewLandscape=argc==4&&std::wstring_view(argv[2])==L"--preview-readiness"&&std::wstring_view(argv[3])==L"landscape";
        const bool manualOriginal=argc==3&&std::wstring_view(argv[2])==L"--manual-original";
        const bool manualRecoveryConsumers=argc==3&&std::wstring_view(argv[2])==L"--manual-recovery-consumers";
        const bool nativeCoverTargets=argc==3&&std::wstring_view(argv[2])==L"--native-cover-targets";
        const bool consoleLocalTitle=argc==3&&std::wstring_view(argv[2])==L"--console-local-title";
        const bool consoleTransferAdmission=argc==3&&std::wstring_view(argv[2])==L"--console-transfer-admission";
        const bool mediaMaintenance=argc==3&&std::wstring_view(argv[2])==L"--media-maintenance-power";
        const bool artworkIngress=argc==3&&std::wstring_view(argv[2])==L"--artwork-power-ingress";
        const bool identityIngress=argc==3&&std::wstring_view(argv[2])==L"--identity-power-ingress";
        const bool manualPower=argc==3&&std::wstring_view(argv[2])==L"--manual-identify-power";
        const bool artworkSavePower=argc==3&&std::wstring_view(argv[2])==L"--artwork-save-power";
        const bool networkWakePowerTest=argc==3&&std::wstring_view(argv[2])==L"--network-wake-power";
        const bool artworkPower=artworkIngress||identityIngress||manualPower||artworkSavePower||networkWakePowerTest||(argc==3&&std::wstring_view(argv[2])==L"--artwork-power");
        require(argc==2||shortcutLifetime||launchPaths||launchSync||launchRecovery||launchDelete||launchLegacyOwner||launchProspectiveOwner||joinedArtwork||previewReadiness||previewLandscape||manualOriginal||manualRecoveryConsumers||nativeCoverTargets||consoleLocalTitle||consoleTransferAdmission||mediaMaintenance||artworkPower,"Pass a new Build fixture root");const auto root=fs::absolute(argv[1]);
        const auto build=fs::absolute(fs::path(__FILE__).parent_path()/L".."/L".."/L".."/L"Build").lexically_normal();
        auto rootText=normalizedPathKey(root),buildText=normalizedPathKey(build);
        if(buildText.back()!=L'\\')buildText+=L"\\";
        require(rootText.starts_with(buildText)&&!fs::exists(root),"Unsafe/reused fixture root");fs::create_directories(root);
        json cases=json::array();
        auto test=[&](const char* name,const std::function<void()>& action){try{action();cases.push_back({{"name",name},{"passed",true}});}catch(const std::exception& e){cases.push_back({{"name",name},{"passed",false},{"error",e.what()}});}};
        if(artworkPower){
            g_labRoot=root;
            g_dataRoot=root/L"data";
            g_worker=root/L"SteamArtworkLab.exe";
            fs::copy_file(fs::absolute(argv[0]),g_worker);
            writeFixtureJson(g_dataRoot/L"fixture.json",json::object());
            const auto executable=root/L"Game.exe";
            fixtureFile(executable);
            const auto cache=g_dataRoot/L"cache"/L"artwork-search";
            const auto ready=[]{return true;};
            if(networkWakePowerTest){
                const auto wake=root/L"wake";
                fs::create_directory(wake);
                const auto launches=wake/L"launches.txt",release=wake/L"release",entered=wake/L"entered";
                const auto drain=[] {
                    for(;;){
                        joinHostBackgroundTasks();
                        std::lock_guard lock(g_hostThreadsMutex);
                        if(g_hostThreads.empty())break;
                    }
                };
                for(bool retain:{false,true})test(retain?"eligible wake successor retains its own key":"stale wake successor does not rerun",[&]{
                    fs::remove(launches);fs::remove(release);fs::remove(entered);
                    std::atomic<bool> current{true};
                    struct DrainOnExit {
                        const fs::path& release;const decltype(drain)& drainTasks;
                        ~DrainOnExit(){try{fixtureFile(release);}catch(...){}drainTasks();}
                    } guard{release,drain};
                    startNetworkWakeTask(0,{});
                    require(!g_networkWakeRunning.load()&&!fs::exists(launches),"unadmitted wake started");
                    startNetworkWakeTask(0,{ready,ready,"first"});
                    const auto deadline=GetTickCount64()+2500;
                    while(!fs::exists(entered)&&GetTickCount64()<deadline)Sleep(10);
                    require(fs::exists(entered)&&g_networkWakeRunning.load(),"original wake worker did not enter");
                    startNetworkWakeTask(0,{ready,ready,"replaced"});
                    const auto originalSuccessor=[&]{return current.load();};
                    startNetworkWakeTask(0,{originalSuccessor,ready,"successor"});
                    require(readText(launches)=="first\n","busy wake started a parallel worker");
                    current=retain;
                    fixtureFile(release);drain();
                    require(readText(launches)==(retain?"first\nsuccessor\n":"first\n")&&
                        !g_networkWakeRunning.load()&&g_networkWakeJobs.empty(),"wake lost, replayed or borrowed a publication");
                });
                const bool passed=std::all_of(cases.begin(),cases.end(),[](const auto& row){return row.at("passed")==true;});
                std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';return passed?0:1;
            }
            const auto emptyCache=[&]{return !fs::exists(cache)||fs::is_empty(cache);};
            const auto stageExists=[&](const wchar_t* file){
                if(fs::exists(cache))for(const auto& entry:fs::directory_iterator(cache))
                    if(entry.path().filename().wstring().starts_with(L".pending-")&&fs::exists(entry.path()/file))return true;
                return false;
            };
            const auto search=[&](const std::function<bool()>& permit,const std::function<bool()>& worker){
                return executeWorkspaceCommand("searchArtwork",{{"query","Fixture"}},nullptr,nullptr,{},permit,{},worker);
            };
            const auto transfer=[&](const char* url,const std::function<bool()>& permit,const std::function<bool()>& worker){
                return executeWorkspaceCommand("downloadArtworkCandidate",{{"executable",toUtf8(executable.wstring())},{"url",url}},nullptr,nullptr,{},permit,{},worker);
            };
            const auto rejects=[](auto&& call,std::string_view reason){try{call();}catch(const std::exception& e){return reason==e.what();}return false;};
            test("both commands require original admission",[&]{
                require(workspaceMediaCapturesPower("searchArtwork")&&workspaceMediaCapturesPower("downloadArtworkCandidate")&&
                    rejects([&]{search({},ready);},"media-power-superseded")&&
                    rejects([&]{transfer("https://fixture/image",{},ready);},"media-power-superseded")&&emptyCache(),"command bypassed admission");
            });
            test("search checks worker and late result",[&]{
                require(rejects([&]{search(ready,[]{return false;});},"media-power-superseded"),"search bypassed worker permit");
                unsigned checks=0;
                require(rejects([&]{search([&]{return ++checks==1;},ready);},"media-power-superseded"),"search returned late result");
                require(search(ready,ready).at("candidates").is_array(),"ready search failed");
            });
            test("in-flight revocation removes worker-owned temporary",[&]{
                bool observed=false;
                const bool revoked=rejects([&]{transfer("https://fixture/slow",ready,[&]{
                    observed=stageExists(L"candidate.jpg.yeman-tmp-fixture");return !observed;
                });},"media-power-superseded");
                std::lock_guard lock(g_activeProcessMutex);
                require(revoked&&observed&&emptyCache()&&g_activeProcess==nullptr,"worker or temporary survived revocation");
            });
            test("commit rechecks the original permit and discards staged result",[&]{
                bool observed=false;
                require(rejects([&]{transfer("https://fixture/image",[&]{observed=stageExists(L"candidate.jpg");return !observed;},ready);},
                    "media-power-superseded")&&observed&&emptyCache(),"late download published");
            });
            test("worker receipt must identify the staged file",[&]{
                require(rejects([&]{transfer("https://fixture/wrong",ready,ready);},"artwork-stage-mismatch")&&emptyCache(),"wrong receipt published");
            });
            if(artworkSavePower)test("artwork save guards direct and composite publication",[&]{
                const auto source=root/L"owned.png";
                fixtureFile(source);
                const auto overrides=g_dataRoot/L"config"/L"manual-overrides.json";
                const auto assets=g_dataRoot/L"artwork"/L"overrides";
                const json args={{"executable",toUtf8(executable.wstring())},{"coverPath",toUtf8(source.wstring())},{"deferSnapshot",true}};
                const json batch={{"operations",json::array({{{"command","saveManualName"},{"arguments",{{"executable",args.at("executable")},{"name","must not save"}}}},
                    {{"command","saveArtworkOverride"},{"arguments",args}}})}};
                const auto save=[&](const std::function<bool()>& permit){
                    return executeWorkspaceCommand("saveArtworkOverride",args,nullptr,nullptr,{},permit);
                };
                const auto emptyAssets=[&]{
                    if(fs::exists(assets))for(const auto& entry:fs::recursive_directory_iterator(assets))if(entry.is_regular_file())return false;
                    return true;
                };
                require(rejects([&]{save({});},"media-power-superseded")&&
                    rejects([&]{executeWorkspaceCommand("saveEditor",batch);},"media-power-superseded")&&
                    !fs::exists(overrides)&&emptyAssets(),"missing permit mutated artwork or editor state");
                const auto before=readText(overrides);
                bool staged=false;
                require(rejects([&]{save([&]{
                    if(fs::exists(overrides.parent_path()))for(const auto& entry:fs::directory_iterator(overrides.parent_path()))
                        if(entry.path().filename().wstring().starts_with(L"manual-overrides.json.tmp-"))staged=true;
                    return !staged;
                });},"media-power-superseded")&&staged&&readText(overrides)==before&&emptyAssets(),"revoked save published configuration or left assets");
                require(save(ready).at("saved")==true&&fs::is_regular_file(overrides)&&!emptyAssets(),"fresh artwork save failed");
            });
            if(manualPower)test("revoked enrichment preserves the committed manual selection",[&]{
                writeFixtureJson(g_dataRoot/L"state"/L"library-scan.json",{{"games",json::array({
                    {{"primaryExecutable",toUtf8(executable.wstring())},{"gameDirectory",toUtf8(root.wstring())}}
                })}});
                std::atomic<bool> current{true};
                std::atomic<unsigned> workerChecksAfterRevocation{0};
                const auto permit=[&]{return current.load();};
                const auto worker=[&]{if(permit())return true;++workerChecksAfterRevocation;return false;};
                const auto overrides=g_dataRoot/L"config"/L"manual-overrides.json";
                const auto cache=g_dataRoot/L"cache"/L"identity";
                const auto window=CreateWindowExW(0,L"STATIC",L"Manual identity fixture",0,0,0,0,0,HWND_MESSAGE,nullptr,GetModuleHandleW(nullptr),nullptr);
                require(window!=nullptr,"result window unavailable");g_window=window;
                struct Join {
                    std::atomic<bool>& current;HWND window;
                    ~Join(){current=false;joinHostBackgroundTasks();stopWorkspaceResultPosting(window);DestroyWindow(window);g_window=nullptr;g_shuttingDown=false;}
                } join{current,window};
                const auto receipt=executeWorkspaceCommand("identifyOne",
                    {{"executable",toUtf8(executable.wstring())},{"manualName","Owned manual choice"},{"steamId","620"},{"deferSnapshot",true}},
                    nullptr,nullptr,{},permit,"fixture-manual-publication",worker);
                require(receipt.at("saved")==true,"manual selection did not commit");
                const auto saved=readText(overrides);
                const auto row=json::parse(saved).at("items").at(toUtf8(normalizedPathKey(executable)));
                require(row.at("name")=="Owned manual choice"&&row.at("steamId")==620&&
                    row.at("identityStatus")=="pending-network","explicit selection was not durable before enrichment");
                const auto staged=[&]{
                    std::error_code error;
                    for(const auto& row:fs::recursive_directory_iterator(workspaceJobsRoot(),error))
                        if(row.path().filename()==L"manual-worker-started")return true;
                    return false;
                };
                const auto deadline=GetTickCount64()+2500;
                while(!staged()&&GetTickCount64()<deadline)Sleep(10);
                require(staged(),"manual fixture worker did not start");
                current=false;
                joinHostBackgroundTasks();
                require(workerChecksAfterRevocation>0&&readText(overrides)==saved&&(!fs::exists(cache)||fs::is_empty(cache))&&
                    g_manualIdentifyJobs.empty()&&!g_manualIdentifyRunning.load(),"revoked enrichment changed the choice or did not settle");
                json events=json::array();MSG message{};
                while(PeekMessageW(&message,window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_REMOVE)){
                    std::unique_ptr<AsyncResult> reply(reinterpret_cast<AsyncResult*>(message.lParam));
                    events.push_back(std::move(reply->message));
                }
                require(events.size()==2&&events[0].at("event")=="manual-identify-started"&&
                    events[1].at("event")=="manual-identify-failed"&&events[0].at("jobId")==events[1].at("jobId")&&
                    events[0].at("generation")==events[1].at("generation")&&
                    (events[1].at("error")=="media-power-superseded"||events[1].at("error")=="media-power-transition"),
                    "expected exactly one power failure for the original manual job");
            });
            if(artworkIngress||identityIngress)test(identityIngress?"identity ingress retires staged candidates without publishing":"host ingress retires the in-flight download on a new publication",[&]{
                namespace power=custom_steam_library::workspacePower;
                power::RecoveryBoundaryMirror owner;
                std::atomic<uint64_t> revision{1};
                struct Endpoint {
                    power::RecoveryBoundaryMirror& owner;
                    fs::path labRoot;
                    DWORD parent;
                    HWND window=nullptr;
                    HANDLE mapping=nullptr;
                    power::Snapshot* view=nullptr;
                    bool attached=false;
                    ~Endpoint(){
                        joinHostBackgroundTasks();
                        if(window){stopWorkspaceResultPosting(window);DestroyWindow(window);g_window=nullptr;g_shuttingDown=false;}
                        if(attached)owner.detach(&view->boundary);
                        if(view)UnmapViewOfFile(view);
                        if(mapping)CloseHandle(mapping);
                        g_labRoot=labRoot;g_launchOptions.parentPid=parent;
                    }
                } endpoint{owner,g_labRoot,g_launchOptions.parentPid};
                g_labRoot=fs::absolute(argv[0]).parent_path();
                const auto pid=GetCurrentProcessId();
                g_launchOptions.parentPid=pid;
                endpoint.window=CreateWindowExW(0,L"STATIC",L"Artwork ingress fixture",0,0,0,0,0,HWND_MESSAGE,nullptr,GetModuleHandleW(nullptr),nullptr);
                require(endpoint.window!=nullptr,"result window unavailable");g_window=endpoint.window;
                const auto name=L"Local\\YeManCC.RecoveryState."+std::to_wstring(pid);
                endpoint.mapping=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(power::Snapshot),name.c_str());
                require(endpoint.mapping&&GetLastError()!=ERROR_ALREADY_EXISTS,"fixture mapping not fresh");
                endpoint.view=static_cast<power::Snapshot*>(MapViewOfFile(endpoint.mapping,FILE_MAP_WRITE,0,0,sizeof(power::Snapshot)));
                require(endpoint.view!=nullptr,"fixture mapping unavailable");
                auto& view=*endpoint.view;
                FILETIME born{},exited{},kernel{},user{};
                require(GetProcessTimes(GetCurrentProcess(),&born,&exited,&kernel,&user)!=FALSE,"fixture birth unavailable");
                view.magic=power::snapshotMagic;view.version=1;view.pid=pid;view.birth=(uint64_t{born.dwHighDateTime}<<32)|born.dwLowDateTime;
                endpoint.attached=owner.attach(&view.boundary,&view.publication,&revision);
                require(endpoint.attached,"fixture publisher unavailable");
                const auto publish=[&]{
                    auto* sequence=reinterpret_cast<volatile LONG*>(&view.sequence);
                    InterlockedIncrement(sequence);
                    view.heartbeat=GetTickCount64();view.projection={};
                    view.projection.power.generation=1;view.projection.power.flags=power::kKnown|power::kHardwareAllowed;
                    view.projection.power.publicationRevision=revision.load();view.boundary.publicationStamp=owner.sample();
                    InterlockedIncrement(sequence);
                };
                if(identityIngress){
                    const auto pending=workspaceJobsRoot()/L"workspace-identity-search-pending";
                    const auto published=workspaceJobsRoot()/L"workspace-identity-search";
                    const auto empty=[](const fs::path& dir){return !fs::exists(dir)||fs::is_empty(dir);};
                    const auto searchIdentity=[&](uint64_t id,const char* query){
                        beginCommand(id,"searchIdentity",{{"executable",toUtf8(executable.wstring())},{"query",query}});
                    };
                    const auto events=[&]{
                        joinHostBackgroundTasks();
                        json rows=json::array();
                        MSG message{};
                        while(PeekMessageW(&message,endpoint.window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_REMOVE)){
                            std::unique_ptr<AsyncResult> reply(reinterpret_cast<AsyncResult*>(message.lParam));
                            rows.push_back(std::move(reply->message));
                        }
                        return rows;
                    };
                    const auto terminal=[](const json& rows,const char* event,const char* query){
                        require(rows.size()==2&&rows[0].at("event")=="identity-search-started"&&rows[1].at("event")==event,
                            "expected exactly one start and one terminal event");
                        require(rows[0].at("jobId")==rows[1].at("jobId")&&rows[0].at("generation")==rows[1].at("generation")&&
                            rows[0].at("query")==query&&rows[1].at("query")==query,"terminal belongs to a different search");
                        return rows[1];
                    };
                    searchIdentity(81003,"Slow identity");
                    require(events().empty()&&empty(pending)&&empty(published),"unadmitted identity search started or wrote files");
                    publish();
                    const auto original=power::capture(pid,g_labRoot);
                    require(original&&original->current(),"original fixture permit unavailable (run as YeManCC.exe)");
                    searchIdentity(81004,"Slow identity");
                    const auto staged=[&]{
                        std::error_code error;
                        for(const auto& row:fs::directory_iterator(pending,error)){
                            if(fs::is_regular_file(row.path()/L"rounds.json",error))return true;
                        }
                        return false;
                    };
                    const auto deadline=GetTickCount64()+2500;
                    while(!staged()&&GetTickCount64()<deadline)Sleep(10);
                    require(staged(),"original identity worker did not stage a candidate");
                    owner.advancePublication(revision);
                    publish();
                    require(!original->workerCurrent()&&power::capture(pid,g_labRoot),"replacement publication did not retire original permit");
                    const auto old=terminal(events(),"identity-search-failed","Slow identity");
                    require(old.at("error")=="media-power-superseded"&&empty(pending)&&empty(published),"old identity candidate escaped staging");
                    searchIdentity(81005,"Fresh identity");
                    const auto fresh=terminal(events(),"identity-search-complete","Fresh identity");
                    const auto path=fs::path(toWide(fresh.at("outputDirectory").get<std::string>()));
                    require(old.at("jobId")!=fresh.at("jobId")&&old.at("generation").get<uint64_t>()<fresh.at("generation").get<uint64_t>()&&
                        fresh.at("candidates").size()==1&&fresh.at("candidates").at(0).at("name")=="Fresh identity"&&
                        fresh.at("candidates").at(0).at("steamAppId")==570&&samePath(path.parent_path(),published)&&
                        fs::is_regular_file(path/L"rounds.json")&&empty(pending)&&
                        std::distance(fs::directory_iterator(published),fs::directory_iterator{})==1,"fresh result mixed with old files or events");
                    return;
                }
                const auto request=[&](uint64_t id,const char* url){
                    beginCommand(id,"downloadArtworkCandidate",{{"executable",toUtf8(executable.wstring())},{"url",url}});
                };
                const auto receipt=[&](uint64_t id){
                    joinHostBackgroundTasks();
                    MSG message{};
                    require(PeekMessageW(&message,endpoint.window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_REMOVE)!=FALSE,"no terminal reply");
                    std::unique_ptr<AsyncResult> reply(reinterpret_cast<AsyncResult*>(message.lParam));
                    require(reply&&reply->message.at("id")==id,"terminal reply belongs to another request");
                    require(!PeekMessageW(&message,endpoint.window,WM_WORKSPACE_RESULT,WM_WORKSPACE_RESULT,PM_NOREMOVE),"duplicate terminal reply");
                    return std::move(reply->message);
                };
                publish();
                const auto original=power::capture(pid,g_labRoot);
                require(original&&original->current(),"original fixture permit unavailable (run as YeManCC.exe)");
                request(81001,"https://fixture/slow");
                const auto deadline=GetTickCount64()+2500;
                while(!stageExists(L"candidate.jpg.yeman-tmp-fixture")&&GetTickCount64()<deadline)Sleep(10);
                require(stageExists(L"candidate.jpg.yeman-tmp-fixture"),"original worker did not reach staging");
                owner.advancePublication(revision);publish();
                require(!original->workerCurrent()&&power::capture(pid,g_labRoot),"replacement publication did not retire original permit");
                const auto old=receipt(81001);
                require(old.at("ok")==false&&old.at("error")=="media-power-superseded"&&emptyCache(),"retired request published or left staging");
                request(81002,"https://fixture/image");
                const auto fresh=receipt(81002);
                require(fresh.at("ok")==true,"explicit fresh request did not succeed");
                const auto path=fs::path(toWide(fresh.at("result").at("path").get<std::string>()));
                require(samePath(path.parent_path(),cache)&&fs::remove(path)&&emptyCache(),"fresh request staging cleanup failed");
            });
            test("ready download returns only the committed file",[&]{
                const auto result=transfer("https://fixture/image",ready,ready);
                const auto published=fs::path(toWide(result.at("path").get<std::string>()));
                require(samePath(published.parent_path(),cache)&&readText(published)=="fixture; local only"&&
                    std::distance(fs::directory_iterator(cache),fs::directory_iterator{})==1,"missing result or staging residue");
            });
            const bool passed=std::all_of(cases.begin(),cases.end(),[](const auto& row){return row.at("passed")==true;});
            std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';return passed?0:1;
        }
        if(mediaMaintenance){
            g_labRoot=root;
            g_dataRoot=root/L"data";
            writeFixtureJson(g_dataRoot/L"fixture.json",json::object());
            ymcc::media::downloads::Queue queue(g_dataRoot);
            const auto config=g_dataRoot/L"config";
            const auto checkpoint=config/L"game-media-downloads.json";
            const auto progress=config/L"game-media-download-progress.json";
            const auto run=[](const char* cmd,const std::function<bool()>& current={},const json& args=json::object()){
                return executeWorkspaceCommand(cmd,args,nullptr,nullptr,{},current);
            };
            const auto ready=[]{return true;};
            bool staged=false;
            const auto revokeAtCommit=[&]{
                if(fs::exists(config))for(const auto& file:fs::directory_iterator(config))
                    if(file.path().filename().wstring().starts_with(L"game-media-downloads.json.tmp."))staged=true;
                return !staged;
            };
            test("admission classification",[&]{
                require(workspaceMediaCapturesPower("state")&&workspaceMediaCapturesPower("mediaDownloadStatus")&&
                    !workspaceMediaNeedsAdmission("state")&&!workspaceMediaNeedsAdmission("mediaDownloadStatus")&&
                    workspaceMediaNeedsAdmission("mediaDownloadNow")&&!workspaceMediaCapturesPower("mediaDownloadCancel"),"wrong capture or admission");
            });
            test("no permit still reads both views",[&]{
                require(run("state").at("mediaDownloads").contains("checkpointReadable")&&
                    run("mediaDownloadStatus").contains("checkpointReadable"),"read-only views did not return a queue snapshot");
                require(!fs::exists(checkpoint)&&!fs::exists(progress),"read-only views wrote the queue");
            });
            test("revoked state can read without consuming the startup attempt",[&]{
                require(run("state",revokeAtCommit).contains("mediaDownloads")&&staged&&
                    !fs::exists(checkpoint)&&!fs::exists(progress),"revoked state committed or did not reach staged write");
            });
            test("fresh state commits initial request exactly once",[&]{
                run("state",ready);
                const auto inventory=queue.document().at("inventoryRequestId").get<std::string>();
                run("state",ready);
                require(!inventory.empty()&&queue.document().at("inventoryRequestId")==inventory,"startup repeated or omitted");
            });
            test("status maintenance checks original permit at replacement",[&]{
                auto status=ymcc::media::downloads::checkpoint::read(progress);
                status.erase("summaryPolicyVersion");
                ymcc::media::downloads::checkpoint::write(progress,status);
                const auto old=readText(checkpoint),oldProgress=readText(progress);
                run("mediaDownloadStatus");
                require(readText(checkpoint)==old&&readText(progress)==oldProgress,"missing permit repaired progress");
                staged=false;
                require(run("mediaDownloadStatus",revokeAtCommit).contains("checkpointReadable"),"revoked status did not return a snapshot");
                require(staged,"status did not reach the staged write");
                require(readText(checkpoint)==old&&readText(progress)==oldProgress,"revoked status wrote durable changes");
                run("mediaDownloadStatus",ready);
                require(readText(checkpoint)!=old&&readText(progress)!=oldProgress,"fresh status did not repair projection");
            });
            test("manual request requires permit; no replay and exact cancellation",[&]{
                bool denied=false;
                try {run("mediaDownloadNow");}catch(const std::runtime_error& e){denied=std::string_view(e.what())=="media-power-superseded";}
                require(denied,"missing permit started manual work");
                const auto first=run("mediaDownloadNow",ready).at("manualReceipt").at("requestId").get<std::string>();
                require(!run("mediaDownloadNow",ready).contains("manualReceipt"),"active request replayed");
                require(run("mediaDownloadCancel",{},{{"expectedManualRequestId",first}}).at("manualReceipt").at("requestId")==first,"exact cancel failed without Ready");
                const auto second=run("mediaDownloadNow",ready).at("manualReceipt").at("requestId").get<std::string>();
                auto status=ymcc::media::downloads::checkpoint::read(progress);
                status["manualRequestId"]=first;
                ymcc::media::downloads::checkpoint::write(progress,status);
                require(first!=second&&run("mediaDownloadCancel",{},{{"expectedManualRequestId",first}}).at("manualRequestId")==second&&
                    !run("mediaDownloadCancel").contains("manualReceipt")&&queue.document().at("manualRequestId")==second&&
                    queue.document().at("manualUntil").get<int64_t>()>ymcc::media::now(),"old or missing ID cancelled successor, or stale progress supplied ID");
            });
            const bool passed=std::all_of(cases.begin(),cases.end(),[](const auto& row){return row.at("passed")==true;});
            std::cout<<json{{"allPassed",passed},{"cases",cases}}.dump(2)<<'\n';return passed?0:1;
        }
        if(shortcutLifetime) {
            g_labRoot=root;g_dataRoot=root/L"data";g_worker=root/L"SteamArtworkLab.exe";
            fs::copy_file(fs::absolute(argv[0]),g_worker);
            auto manifest=json{{"packageId","custom-steam-library"},{"shortcutLifetimeLauncher","YeManSteamShortcut.exe"},
                {"fileIndex",json::array({{{"path","YeManSteamShortcut.exe"},{"sha256",std::string(64,'a')}}})}};
            const auto manifestPath=root/L"package-manifest.json";
            writeFixtureJson(manifestPath,manifest);
            const json request={{"accountId","19627"},{"appid","3229614371"},{"gameid",std::to_string((uint64_t{3229614371}<<32)|0x02000000ull)},
                {"originalExecutable",toUtf8((root/L"A game.exe").native())},{"transactionId","1-2-3"},
                {"currentSha256",std::string(64,'b')},{"steamClosedConfirmed",true},
                {"shortcutsVdf",toUtf8((root/L"Steam"/L"userdata"/L"19627"/L"config"/L"shortcuts.vdf").native())}};
            const auto invoke=[&](const char* cmd,const json& args){
                return executeWorkspaceCommand(cmd,args,nullptr,nullptr,{},[]{return true;},"original-fixture-publication",[]{return true;});
            };
            const auto mustReject=[&](const char* cmd,const json& args,std::string_view message){
                try{invoke(cmd,args);}catch(const std::exception& e){require(e.what()==message,"Unexpected denial");return;}
                throw std::runtime_error("Unexpectedly accepted request");
            };
            for(const auto* command:{"planSteamShortcutLifetime","applySteamShortcutLifetime","planRestoreSteamShortcutLifetime","restoreSteamShortcutLifetime"})
                test(command,[&]{require(invoke(command,request).at("committed")==shortcutLifetimeWrite(command),"Wrong receipt");});
            test("shortcut-power-admission",[&]{
                for(const auto* command:{"applySteamShortcutLifetime","restoreSteamShortcutLifetime"}){
                    require(workspaceMediaNeedsAdmission(command)&&workspaceMediaCapturesPower(command),"Write did not capture power at enqueue");
                    bool refused=false;
                    try{executeWorkspaceCommand(command,request,nullptr,nullptr,{},[]{return false;},"original-fixture-publication",[]{return true;});}
                    catch(const std::exception& e){refused=std::string_view(e.what())=="media-power-superseded";}
                    require(refused,"A live worker predicate revived a revoked command");
                }
                require(!workspaceMediaCapturesPower("planSteamShortcutLifetime")&&!workspaceMediaCapturesPower("planRestoreSteamShortcutLifetime"),"Preview acquired write power");
            });
            test("reject-foreign-worker-receipt",[&]{auto args=request;args["transactionId"]="2-2-2";mustReject("planRestoreSteamShortcutLifetime",args,"Steam shortcut result could not be verified; refresh before retrying");});
            test("reject-foreign-shortcut-file-receipt",[&]{auto args=request;args["transactionId"]="3-3-3";mustReject("planRestoreSteamShortcutLifetime",args,"Steam shortcut result could not be verified; refresh before retrying");});
            test("reject-missing-shortcut-file",[&]{auto args=request;args.erase("shortcutsVdf");mustReject("applySteamShortcutLifetime",args,"An exact Steam shortcut file is required");});
            test("restore-lookup-does-not-need-a-session-ticket",[&]{auto args=request;args.erase("transactionId");
                require(executeWorkspaceCommand("planRestoreSteamShortcutLifetime",args).at("transactionId")=="1-2-3","Restore lookup lost the completed ticket");
                mustReject("restoreSteamShortcutLifetime",args,"Invalid Steam shortcut restoration receipt");});
            test("reject-unconfirmed-write",[&]{auto args=request;args["steamClosedConfirmed"]=false;mustReject("applySteamShortcutLifetime",args,"Steam closure and a current shortcut preview are required");});
            test("reject-truncated-game-id",[&]{auto args=request;args["gameid"]="3229614371";mustReject("planSteamShortcutLifetime",args,"Invalid Steam shortcut identity");});
            test("restore-does-not-require-launcher-payload",[&]{manifest.erase("shortcutLifetimeLauncher");writeFixtureJson(manifestPath,manifest);mustReject("planSteamShortcutLifetime",request,"Steam shortcut launcher is not included in this package");
                require(executeWorkspaceCommand("planRestoreSteamShortcutLifetime",request).at("committed")==false,"Restore preview depended on launcher");});
            const bool passed=std::all_of(cases.begin(),cases.end(),[](const auto& row){return row.at("passed")==true;});
            std::cout<<json{{"allPassed",passed},{"cases",cases},{"realSteamFilesModified",false},{"worker","inert process"}}.dump(2)<<'\n';return passed?0:1;
        }
        if (launchPaths || launchSync || launchRecovery || launchDelete || launchLegacyOwner || launchProspectiveOwner || joinedArtwork || previewReadiness || previewLandscape || manualOriginal || manualRecoveryConsumers || nativeCoverTargets || consoleLocalTitle || consoleTransferAdmission) {
            const auto consoleCommand=[](const std::string& command,const json& args,const std::string& publication="fixture-ready",
                const std::function<bool()>& worker={}){return executeWorkspaceCommand(command,args,nullptr,nullptr,{},[]{return true;},publication,worker);};
            if(consoleTransferAdmission)for(const auto* raw:{"admitted-crosses-expiry","already-expired","replaced-token","revised-binding","removed-library-owner","changed-library-primary","draft-owner-became-ambiguous","power-old-token","power-before-resume","power-in-flight"})test(raw,[&]{
                namespace media=ymcc::media;
                const std::string_view mode(raw);
                const auto fixture=root/toWide(raw);
                g_dataRoot=fixture/L"data";g_labRoot=fixture;g_worker=fixture/L"SteamArtworkLab.exe";
                fs::create_directories(g_dataRoot);
                media::atomicWrite(g_dataRoot/L"data-root.json",{{"schemaVersion",2},{"dataRoot",toUtf8(g_dataRoot.wstring())},{"createdAt",uint64_t{1}}});
                const auto exe=fixture/L"Unicorn Overlord.exe";fixtureFile(exe);
                fs::copy_file(fs::absolute(argv[0]),g_worker);
                const auto executable=toUtf8(exe.wstring());const json local={{"executable",executable}};
                const auto scanPath=g_dataRoot/L"state"/L"library-scan.json";
                const json row={{"gameDirectory",toUtf8(fixture.wstring())},{"primaryExecutable",executable},{"contentType","game"}};
                const bool draft=mode=="draft-owner-became-ambiguous";
                writeFixtureJson(scanPath,{{"games",draft?json::array():json::array({row})}});
                const auto catalog=consoleCommand("mediaSearchConsoleVideos",{{"query","Unicorn Overlord"},{"executable",executable}});
                const auto catalogPath=g_dataRoot/L"cache"/L"jobs"/L"console-video-search"/toWide(catalog.at("entryKey").get<std::string>()+".json");
                auto edited=media::read(catalogPath);
                require(edited.value("savedLibraryDirectory",std::string{})==(draft?std::string{}:toUtf8(fixture.wstring())),"Wrong saved library owner on candidate");
                edited["createdAt"]=media::now()-(mode=="already-expired"?600100:598000);
                if(mode=="replaced-token")edited["searchToken"]="foreign-token";
                if(mode=="revised-binding")edited["bindingRevision"]=catalog.at("bindingRevision").get<uint64_t>()+1;
                media::atomicWrite(catalogPath,edited);
                const bool ownerChanged=mode=="removed-library-owner"||mode=="changed-library-primary"||draft;
                if(draft)writeFixtureJson(scanPath,{{"games",json::array({row,row})}});
                if(mode=="removed-library-owner")writeFixtureJson(scanPath,{{"games",json::array()}});
                if(mode=="changed-library-primary"){
                    auto replacement=row;replacement["primaryExecutable"]=toUtf8((fixture/L"Replacement.exe").wstring());
                    writeFixtureJson(scanPath,{{"games",json::array({replacement})}});
                }
                const json request={{"executable",executable},{"bindingRevision",catalog.at("bindingRevision")},{"searchToken",catalog.at("searchToken")},{"candidateId","unicorn-overlord-atlus"}};
                if(mode.starts_with("power-")){
                    unsigned checks=0;
                    const auto before=media::Store(g_dataRoot).snapshot();
                    bool refused=false;
                    try{consoleCommand("mediaDownloadConsoleVideo",request,mode=="power-old-token"?"new-ready":"fixture-ready",
                        [&]{return ++checks<(mode=="power-before-resume"?2u:8u);});}
                    catch(const std::exception& e){refused=std::string_view(e.what())=="media-power-superseded";}
                    require(refused&&checks==(mode=="power-old-token"?0u:(mode=="power-before-resume"?2u:8u)),"Wrong worker revocation boundary");
                    require(!g_activeProcess&&media::Store(g_dataRoot).snapshot()==before,"Revoked transfer changed Store or retained active process");
                    for(const auto& file:fs::directory_iterator(catalogPath.parent_path()))require(file.path().extension()!=L".mp4","Revoked transfer retained staging");
                    return;
                }
                if(mode=="admitted-crosses-expiry"){
                    const auto receipt=consoleCommand("mediaDownloadConsoleVideo",request);
                    require(media::now()-edited.at("createdAt").get<int64_t>()>600000,"Transfer did not cross expiry");
                    require(receipt.at("bindingRevision")==catalog.at("bindingRevision").get<uint64_t>()+1&&receipt.at("assets").at("dynamic").at("kind")=="video","No matching publication receipt");
                    return;
                }
                bool refused=false;
                try{consoleCommand("mediaDownloadConsoleVideo",request);}catch(const std::exception& e){refused=std::string_view(e.what()).starts_with(ownerChanged?"游戏库记录已移除或变更":"Console video candidate expired");}
                const auto current=media::Store(g_dataRoot).resolve(local);
                require(refused&&!current.value("dynamicReady",false)&&current.at("bindingRevision")==catalog.at("bindingRevision"),"Invalid candidate reached publication");
            });
            if(consoleLocalTitle)for(const auto* raw:{"window-first-search","wrong-known-display-title","matching-display-alias","working-explicit-query","manual-no-rewrite","manual-foreign-title","shared-emulator","foreign-directory","outside-title-directory","duplicate-primary","steam-native","missing-primary","draft-explicit-query","known-outside-owner","known-duplicate-owner","known-native-owner"})test(raw,[&]{
                const std::string_view mode(raw);
                const auto fixture=root/toWide(raw);
                g_dataRoot=fixture/L"data";
                const auto games=fixture/L"Games", gameDirectory=games/(mode=="foreign-directory"?L"Gran Turismo 7":L"Unicorn Overlord PC");
                const auto exe=(mode=="outside-title-directory"||mode=="known-outside-owner"?games/L"Unicorn Overlord PC other":gameDirectory)/L"Runtime"/(mode=="shared-emulator"?L"emulator.exe":L"Unicorn Overlord.exe");
                if(mode!="missing-primary")fixtureFile(exe);
                else fs::create_directories(exe.parent_path());
                const auto exeText=toUtf8(exe.wstring());
                const json row={{"gameDirectory",toUtf8(gameDirectory.wstring())},{"primaryExecutable",exeText},{"contentType","game"},{"steamNative",mode=="steam-native"||mode=="known-native-owner"}};
                const bool draft=mode=="draft-explicit-query";
                writeFixtureJson(g_dataRoot/L"state"/L"library-scan.json",{{"games",draft?json::array():mode=="duplicate-primary"||mode=="known-duplicate-owner"?json::array({row,row}):json::array({row})}});
                const bool invalidOwner=mode.starts_with("known-");
                const auto query=mode=="working-explicit-query"||mode=="matching-display-alias"||invalidOwner||draft?"Unicorn Overlord PC":
                    mode=="wrong-known-display-title"||mode=="manual-foreign-title"?"Gran Turismo 7":"Scraped Wrong Title";
                const json args={{"executable",exeText},{"query",query},{"useLocalTitleFallback",mode!="manual-no-rewrite"&&mode!="working-explicit-query"&&mode!="manual-foreign-title"}};
                if(mode=="missing-primary"||mode=="manual-foreign-title"){
                    try{consoleCommand("mediaSearchConsoleVideos",args);}catch(const std::exception& e){require(std::string_view(e.what()).find("独立启动程序")!=std::string_view::npos,"Invalid EXE was not refused at the media gate");return;}
                    throw std::runtime_error("Foreign or missing EXE unexpectedly authorized");
                }
                if(invalidOwner){
                    try{consoleCommand("mediaSearchConsoleVideos",args);}catch(const std::exception& e){require(std::string_view(e.what()).starts_with("游戏库记录已移除或变更"),"Invalid saved owner was not refused");return;}
                    throw std::runtime_error("Invalid saved owner was accepted as a draft");
                }
                const auto result=consoleCommand("mediaSearchConsoleVideos",args);
                if(mode=="window-first-search"||mode=="wrong-known-display-title"||mode=="matching-display-alias"||mode=="working-explicit-query"||draft){
                    require(result.at("query")== (mode=="window-first-search"||mode=="wrong-known-display-title"?"Unicorn Overlord":query),"Wrong catalog query");
                    const auto& candidates=result.at("candidates");
                    require(result.at("appId")==0&&candidates.size()==2&&
                        candidates[0].at("id")=="unicorn-overlord-playstation-preview"&&
                        candidates[1].at("id")=="unicorn-overlord-atlus","Official preview did not precede the existing short fallback");
                    const auto entry=result.at("entry");
                    require(entry.at("executable")==exeText&&entry.at("key")==result.at("entryKey"),"Candidate belongs to another primary");
                }else require(result.at("candidates").empty()&&result.at("query")==query&&!result.contains("searchToken"),"Unproven local title replaced the query");
            });
            if(consoleLocalTitle)for(const auto* raw:{"pokopia-dirty","origami-exact","pokopia-foreign","origami-foreign","pokopia-draft","pokopia-shared","pokopia-changed-owner"})test(raw,[&]{
                const std::string_view mode(raw);
                const bool mario=mode.starts_with("origami"),foreign=mode.ends_with("-foreign");
                const auto fixture=root/toWide(raw);
                g_dataRoot=fixture/L"data";
                const auto games=fixture/L"Games";
                const auto directory=games/(foreign?L"Gran Turismo 7":mario?L"Paper Mario The Origami King":L"Pok\u00e9mon Pokopia");
                const auto exe=mario?directory/L"origamirecomp.exe":directory/L"runtime"/(mode=="pokopia-shared"?L"eden.exe":L"pkp.exe");
                fixtureFile(exe);
                const auto executable=toUtf8(exe.wstring());
                const auto scan=g_dataRoot/L"state"/L"library-scan.json";
                json row={{"gameDirectory",toUtf8(directory.wstring())},{"primaryExecutable",executable},{"contentType","game"}};
                writeFixtureJson(scan,{{"games",mode=="pokopia-draft"?json::array():json::array({row})}});
                const auto query=toUtf8(mario?L"Paper Mario The Origami King":mode=="pokopia-dirty"?L"Pok\u00c3\u00a9mon Pokopia PC&#x20;":L"Pokemon Pokopia PC");
                const json args={{"executable",executable},{"query",query},{"useLocalTitleFallback",mode=="pokopia-dirty"}};
                if(foreign||mode=="pokopia-draft"||mode=="pokopia-shared"){
                    try{consoleCommand("mediaSearchConsoleVideos",args);}
                    catch(const std::exception& e){require(std::string_view(e.what()).find("独立启动程序")!=std::string_view::npos,"unexpected rejection");return;}
                    throw std::runtime_error("unrelated console directory or launcher admitted");
                }
                const auto result=consoleCommand("mediaSearchConsoleVideos",args);
                const auto& candidates=result.at("candidates");
                const auto id=mario?"paper-mario-origami-king-nintendo-gallery-1":"pokemon-pokopia-nintendo-gallery-1";
                require(result.at("appId")==0&&candidates.size()==1&&candidates[0].at("provider")=="nintendo"&&
                        candidates[0].at("id")==id&&result.at("entry").at("executable")==executable,"wrong Nintendo candidate");
                const auto* automatic=ymcc::media::localConsoleOffer({{"executable",executable},{"gameDirectory",toUtf8(directory.wstring())}});
                require(automatic&&automatic->id==id,"automatic and manual offers differ");
                if(mode=="pokopia-changed-owner"){
                    row["gameDirectory"]=toUtf8(games.wstring());
                    writeFixtureJson(scan,{{"games",json::array({row})}});
                    const json request={{"executable",executable},{"searchToken",result.at("searchToken")},
                        {"bindingRevision",result.at("bindingRevision")},{"candidateId",id}};
                    try{consoleCommand("mediaDownloadConsoleVideo",request);}
                    catch(const std::exception& e){require(std::string_view(e.what()).find("独立启动程序")!=std::string_view::npos,"owner not checked before download");return;}
                    throw std::runtime_error("changed saved directory allowed a stale transfer");
                }
            });
            if(nativeCoverTargets)for(const auto* name:{"current","wrong-appid","wrong-directory","manifest-changed","unconfirmed","duplicate","wallpaper-rejected"})
                test(name,[&]{verifyNativeCoverTarget(root/toWide(name),name);});
            if(manualRecoveryConsumers)for(const auto* name:{"local-current","local-clear","local-reselect","cached-clear","cached-plan-only","cached-long-only",
                    "opti-current","opti-plan-clear","opti-manifest-reselect","opti-preview-only"})
                test(name,[&]{verifyManualRecoveryConsumers(root/toWide(name),name);});
            if(manualOriginal)for(const auto* name:{"recovered","new-choice","foreign-game","deleted"})
                test(name,[&]{verifyManualOriginalPreview(root/toWide(name),name);});
            if(previewReadiness)for(const auto* name:{"local-plan","identity","waiting","cached-ready","cleared","restored"})
                test(name,[&]{verifyPreviewReadiness(root/toWide(name),name);});
            if(previewReadiness||previewLandscape)for(const auto* name:{"long-cached","long-identity"})
                test(name,[&]{verifyPreviewReadiness(root/toWide(name),name);});
            if(launchLegacyOwner)test("legacy-exact-owner-conflict",[&]{verifyLaunchScriptPath(root/L"owner","legacy-exact-owner-conflict");});
            if(launchPaths||launchProspectiveOwner) {
                test("prospective-owner-no-steam",[&]{verifyProspectiveLaunchOwner(root/L"no-steam",false);});
                test("prospective-owner-unresolved-no-vdf",[&]{verifyProspectiveLaunchOwner(root/L"no-vdf",true);});
            }
            if(joinedArtwork)for(const auto* name : {"unchanged-and-locked-source", "same-path-replacement", "removed-source",
                    "different-grid-root", "account-switch", "full-id-horizontal", "deleted-slot", "manual-slot", "canonical-manual-slot",
                    "readonly-original", "opti-uses-current-grid-only"})
                test(name,[&]{verifyJoinedArtworkPreview(root/toWide(name),name);});
            if(launchPaths)for (const auto* name : {"managed-reverse","legacy-alias","legacy-contested","legacy-recovered","missing-original",
                    "wrong-account","multiple-paths","shared-with-other-game","same-path-multiple-accounts","no-account","ordinary-save","legacy-exact-owner-conflict"})
                test(name,[&]{verifyLaunchScriptPath(root/toWide(name),name);});
            if(launchSync)for(const auto* name : {"auto-switch-bat","handwritten","marked-hand-edit","legacy-unknown",
                    "confirmed-update","bad-bat","ordinary-keeps-vbs","legacy-auto-alias","launch-power-rollback",
                    "launch-power-pre-activation","launch-power-external-change"})
                test(name,[&]{verifyLaunchScriptPath(root/toWide(name),name,true);});
            if(launchRecovery)for(const auto* name : {"empty-wrapper","directory-wrapper","oversized-wrapper","locked-empty-wrapper"})
                test(name,[&]{verifyLaunchScriptPath(root/toWide(name),name);});
            if(launchDelete)for(const auto* name : {"no-installation","no-account","missing-config","missing-vdf",
                    "missing-account-directory","unreadable-shortcuts","unknown","partial","referenced"})
                test(name,[&]{verifyLaunchDeleteAdmission(root/toWide(name),name);});
            const auto failures=std::count_if(cases.begin(),cases.end(),[](const auto& row){return !jsonBoolOr(row,"passed",false);});
            const json report={{"allPassed",failures==0},{"caseCount",cases.size()},{"failedCount",failures},{"cases",cases},{"realSteamFilesModified",false}};
            g_dataRoot=root/L"data";
            writeFixtureJson(root/L"summary.json",report);std::cout<<report.dump(2)<<"\n";return failures?1:0;
        }
        g_dataRoot=root/L"data";const auto exe=root/L"Game"/L"Game.exe";fixtureFile(exe);
        const auto tall=g_dataRoot/L"artwork"/L"game"/L"tall.png",longCover=g_dataRoot/L"artwork"/L"game"/L"long.png",hero=g_dataRoot/L"artwork"/L"game"/L"hero.png";
        for(const auto& p:{tall,longCover,hero})fixtureFile(p);
        const auto manifestPath=tall.parent_path()/L"manifest.json";
        json manifest={{"exe",toUtf8(exe.wstring())},{"ok",false},{"successCount",0},{"match",{{"appId",nullptr},{"igdbId",7},{"primaryProvider","playnite-igdb"},{"identityStatus","metadata-verified"},{"contentRelation",nullptr}}},{"artwork",json::array({{{"type","tall"},{"ok",true},{"portableFile",toUtf8(tall.wstring())},{"provider","playnite-igdb"}},{{"type","long"},{"ok",true},{"portableFile",toUtf8(longCover.wstring())},{"provider","baidu-image"}},{{"type","hero"},{"ok",true},{"portableFile",toUtf8(hero.wstring())},{"provider","playnite-igdb"}}})}};
        writeFixtureJson(manifestPath,manifest);
        json plan={{"items",json::array({{{"primaryExecutable",toUtf8(exe.wstring())},{"status","needs-steam-verification"}}})}};
        json snapshot={{"library",{{"games",json::array({{{"primaryExecutable",toUtf8(exe.wstring())},{"gameDirectory",toUtf8(exe.parent_path().wstring())},{"directoryName","Fixture Game"},{"status","ready"}}})}}},{"manualOverrides",{{"items",json::object()}}}};
        test("missing-manifest-link-is-recovered-without-steamid",[&]{auto p=plan;attachArtworkPreviews(p);require(p["items"][0]["artworkPreview"].size()==3,"Portable artwork not attached");require(p["items"][0]["artworkManifest"]==toUtf8(manifestPath.wstring()),"Manifest link not repaired");});
        test("igdb-baidu-preview-is-independent-of-top-level-count",[&]{auto p=plan;attachArtworkPreviews(p);require(p["items"][0]["artworkPreview"]["long"]["provider"]=="baidu-image","Baidu preview hidden");});
        test("visual-complete-is-not-steam-identity",[&]{auto p=buildLocalSteamPlanSnapshot(snapshot);attachArtworkPreviews(p);require(p["items"][0]["status"]=="waiting-steam-verification","Visual result granted import-ready identity");require(p["summary"]["readyToAdd"]==0,"No-ID automatically importable");require(p["items"][0]["artworkPreview"].size()==3,"Waiting item has no images");});
        const auto manualCover=g_dataRoot/L"artwork"/L"overrides"/L"cover.png";fixtureFile(manualCover);
        const json overrides={{"items",{{toUtf8(exe.wstring()),{{"cover",{{"file",toUtf8(manualCover.wstring())}}},{"artworkProtection",{{"cover","manual"}}}}}}}};
        test("one-manual-slot-does-not-skip-game-queue",[&]{require(!manualArtworkProtected(overrides,toUtf8(exe.wstring())),"Partial manual edit blocks automatic queue");});
        test("missing-manual-file-does-not-lock-queue",[&]{auto o=overrides;o["items"][toUtf8(exe.wstring())]["cover"]["file"]=toUtf8((root/L"missing.png").wstring());require(!manualArtworkProtected(o,toUtf8(exe.wstring())),"Missing manual file blocks automatic queue");});
        test("manual-preview-wins-only-own-slot",[&]{writeFixtureJson(g_dataRoot/L"config"/L"manual-overrides.json",overrides);auto p=plan;attachArtworkPreviews(p);const auto a=p["items"][0]["artworkPreview"];require(a["tall"]["source"]=="manual"&&a["long"]["source"]=="automatic"&&a["hero"]["source"]=="automatic","Slot priority is not independent");});
        test("deleted-slot-does-not-show-stale-auto-image",[&]{auto o=overrides;o["items"][toUtf8(exe.wstring())]["artworkProtection"]["cover"]="deleted";writeFixtureJson(g_dataRoot/L"config"/L"manual-overrides.json",o);auto p=plan;attachArtworkPreviews(p);require(!p["items"][0]["artworkPreview"].contains("tall")&&p["items"][0]["artworkPreview"].contains("hero"),"Deleted slot reappeared");});
        test("deleted-slots-stop-auto-retry-but-remain-empty",[&]{auto a=hostArtworkReadiness(manifest,{{"artworkProtection",{{"cover","deleted"}}}});require(!a["tall"].get<bool>()&&a["automaticSlotsComplete"].get<bool>(),"Deleted slot repeatedly scheduled");});
        test("all-explicit-deletions-protect-all-slots",[&]{json o={{"items",{{toUtf8(exe.wstring()),{{"artworkProtection",{{"cover","deleted"},{"long","deleted"},{"wallpaper","deleted"}}}}}}}};require(manualArtworkProtected(o,toUtf8(exe.wstring())),"Full manual opt-out not protected");});
        test("unverified-steam-number-is-not-identity-authority",[&]{auto m=manifest;m["match"]={{"appId",77},{"primaryProvider","steam"},{"steamVerificationStatus",nullptr}};writeFixtureJson(manifestPath,m);auto p=buildLocalSteamPlanSnapshot(snapshot);require(p["summary"]["readyToAdd"]==0,"Unverified AppID granted readiness");writeFixtureJson(manifestPath,manifest);});
        test("bad-manifest-link-cannot-attach-another-game",[&]{auto p=plan;const auto other=g_dataRoot/L"artwork"/L"other"/L"manifest.json";auto m=manifest;m["exe"]=toUtf8((root/L"Other"/L"Game.exe").wstring());writeFixtureJson(other,m);p["items"][0]["artworkManifest"]=toUtf8(other.wstring());attachArtworkPreviews(p);require(p["items"][0]["artworkManifest"]==toUtf8(manifestPath.wstring()),"Wrong game's manifest accepted");});
        test("manual-only-readiness-works-without-manifest",[&]{const auto a=hostArtworkReadiness(json::object(),{{"cover",{{"file",toUtf8(tall.wstring())}}},{"wallpaper",{{"file",toUtf8(hero.wstring())}}}});require(a["minimumComplete"].get<bool>(),"Manual-only images need manifest");});
        const json joined={{"gameDirectory",toUtf8(exe.parent_path().wstring())},{"primaryExecutable",toUtf8(exe.wstring())},{"status","already-in-steam"},{"shortAppId","2388972698"},{"suggestedName","My Custom Shortcut"},{"existingSteamArtwork",{{"hero",toUtf8(hero.wstring())}}}};
        const json ownership={{"libraryState",toUtf8((g_dataRoot/L"state"/L"library-scan.json").wstring())},{"items",json::array({joined})}};
        test("local-artwork-refresh-retains-exact-card-conflict",[&]{
            for(const auto* status:{"shortcut-id-conflict","shortcut-id-collision"}){
                auto observed=ownership;
                auto& prior=observed["items"][0];
                prior["status"]=status;prior["reason"]="stored-shortcut-id-not-unique";
                const auto local=buildLocalSteamPlanSnapshot(snapshot,observed);
                const auto& row=local["items"][0];
                require(row["status"]==status&&row["reason"]==prior["reason"]&&row["selectedForAdd"]==false&&
                    local["summary"]["shortcutIdConflicts"]==1&&!steamPlanItemAlreadyOwned(row)&&
                    !row.contains("shortAppId")&&!row.contains("gridDirectory"),"Local refresh lost a conflict or borrowed a card identity");
                auto different=snapshot;
                different["library"]["games"][0]["primaryExecutable"]=toUtf8((root/L"Game"/L"New.exe").wstring());
                fixtureFile(root/L"Game"/L"New.exe");
                require(buildLocalSteamPlanSnapshot(different,observed)["summary"]["shortcutIdConflicts"]==0,"Conflict leaked onto a replacement EXE");
                observed["items"][0]=joined;
                const auto fresh=buildLocalSteamPlanSnapshot(snapshot,observed);
                require(fresh["items"][0]==joined&&fresh["summary"]["shortcutIdConflicts"]==0,"Authoritative repair did not clear the conflict");
            }
        });
        test("artwork-refresh-retains-joined-shortcut-entire-row",[&]{auto p=buildLocalSteamPlanSnapshot(snapshot,ownership);require(p["items"][0]==joined,"Joined shortcut was reverified or lost grid/identity");require(p["summary"]["alreadyInSteam"]==1&&p["summary"]["needsSteamVerification"]==0,"Joined summary moved to needs-processing");require(steamPlanItemAlreadyOwned(p["items"][0]),"Automatic queue would scrape joined game");});
        test("advisory-scan-classification-cannot-demote-owned-shortcut",[&]{auto s=snapshot;s["library"]["games"][0]["status"]="unrecognized-tool";s["library"]["games"][0]["contentType"]="non-game";const auto p=buildLocalSteamPlanSnapshot(s,ownership);require(p["items"][0]==joined&&p["summary"]["alreadyInSteam"]==1,"Advisory PE classification demoted an owned shortcut");});
        test("added-shortcut-without-store-id-stays-owned",[&]{auto o=ownership;o["items"][0]["status"]="added-to-steam";const auto p=buildLocalSteamPlanSnapshot(snapshot,o);require(p["items"][0]["status"]=="added-to-steam","No-ID added shortcut lost ownership");});
        test("mixed-refresh-keeps-joined-and-applies-new-artwork",[&]{auto s=snapshot;auto other=s["library"]["games"][0];other["gameDirectory"]=toUtf8((root/L"Other").wstring());other["primaryExecutable"]=toUtf8((root/L"Other"/L"Other.exe").wstring());fixtureFile(root/L"Other"/L"Other.exe");s["library"]["games"].push_back(other);auto p=buildLocalSteamPlanSnapshot(s,ownership);attachArtworkPreviews(p);require(p["items"][0]["status"]=="already-in-steam"&&p["items"][0]["artworkPreview"].contains("hero"),"Mixed refresh moved joined game or hid artwork");require(!steamPlanItemAlreadyOwned(p["items"][1]),"Ownership leaked to another game");});
        test("authoritative-shortcut-removal-is-not-sticky",[&]{auto o=ownership;o["items"]=json::array();const auto p=buildLocalSteamPlanSnapshot(snapshot,o);require(!steamPlanItemAlreadyOwned(p["items"][0]),"Removed shortcut remained joined forever");});
        test("changed-primary-exe-does-not-inherit-shortcut-ownership",[&]{auto s=snapshot;s["library"]["games"][0]["primaryExecutable"]=toUtf8((exe.parent_path()/L"New.exe").wstring());fixtureFile(exe.parent_path()/L"New.exe");const auto p=buildLocalSteamPlanSnapshot(s,ownership);require(!steamPlanItemAlreadyOwned(p["items"][0]),"Different EXE inherited ownership");});
        test("different-directory-or-library-does-not-inherit-ownership",[&]{auto o=ownership;o["items"][0]["gameDirectory"]=toUtf8(root.wstring());require(!steamPlanItemAlreadyOwned(buildLocalSteamPlanSnapshot(snapshot,o)["items"][0]),"Directory ownership leaked");o=ownership;o["libraryState"]=toUtf8((root/L"foreign"/L"library-scan.json").wstring());require(!steamPlanItemAlreadyOwned(buildLocalSteamPlanSnapshot(snapshot,o)["items"][0]),"Foreign library ownership leaked");});
        test("native-steam-games-remain-excluded-in-artwork-refresh",[&]{auto s=snapshot;s["library"]["games"][0]["steamNative"]=true;s["library"]["games"][0]["nativeSteamAppId"]=620;auto p=buildLocalSteamPlanSnapshot(s,ownership);require(steamPlanItemAlreadyOwned(p["items"][0])&&p["items"][0]["steamNative"].get<bool>(),"Native exclusion lost");});
        test("artwork-slot-wait-does-not-exhaust-provider-budget",[&]{using Clock=ScrapeGameTimeBudget::Clock;const auto now=Clock::time_point{};ScrapeGameTimeBudget b(now);b.suspend(now+std::chrono::seconds(90));b.suspend(now+std::chrono::seconds(100));b.resume(now+std::chrono::seconds(690));require(b.remaining(now+std::chrono::seconds(690))==210000,"Queue wait charged to provider budget");require(b.remaining(now+std::chrono::seconds(800))==100000,"Work budget was reset");b.suspend(now+std::chrono::seconds(900));b.resume(now+std::chrono::seconds(1900));require(b.remaining(now+std::chrono::seconds(1900))==0,"Idle wait revived exhausted budget");});
        test("cancelled-artwork-slot-waiters-exit-without-another-worker-notification",[&]{std::mutex mutex;std::condition_variable cv;int active=4;std::atomic<bool> cancelled{false},jobCancelled{false};std::atomic<int> returned{0};std::vector<std::thread> waiters;for(int i=0;i<12;++i)waiters.emplace_back([&]{if(!acquireScrapeArtworkSlot(mutex,cv,active,4,cancelled,jobCancelled))++returned;});Sleep(40);jobCancelled=true;for(auto& waiter:waiters)waiter.join();require(returned==12&&active==4,"Cancelled waiters acquired slots or remained asleep");});

        const auto grid=root/L"Steam"/L"userdata"/L"fixture"/L"config"/L"grid";
        for(const auto* stem:{L"4000000000p",L"4000000000",L"4000000000_hero"})fixtureFile(grid/(std::wstring(stem)+L".png"));
        auto gridGame=joined;gridGame["primaryExecutable"]=toUtf8((root/L"GridGame"/L"Game.exe").wstring());gridGame["gameDirectory"]=toUtf8((root/L"GridGame").wstring());gridGame["shortAppId"]="4000000000";gridGame["gridDirectory"]=toUtf8(grid.wstring());gridGame["accountId"]="fixture";gridGame.erase("artworkManifest");gridGame.erase("artworkPreview");
        test("all-advisory-refreshes-retain-steam-grid-images",[&]{json p={{"items",json::array({gridGame})}};for(int i=0;i<8;++i){attachWorkspaceArtwork(p,json::object());require(p["items"][0]["artworkPreview"].size()==3,"Advisory refresh blanked Steam artwork");for(const auto* type:{"tall","long","hero"})require(p["items"][0]["artworkPreview"][type]["provider"]=="steam-grid-existing","Wrong preview provider");}});
        test("temporarily-unreadable-steam-grid-retains-local-cache",[&]{verifyJoinedArtworkPreview(root/L"joined-locked", "unchanged-and-locked-source");});
        g_dataRoot=root/L"data";
        test("manual-deletion-blocks-grid-and-cached-artwork",[&]{const auto overrideFile=g_dataRoot/L"config"/L"manual-overrides.json";const auto before=readJson(overrideFile,json::object());writeFixtureJson(overrideFile,{{"items",{{jsonStringOr(gridGame,"primaryExecutable"),{{"artworkProtection",{{"cover","deleted"},{"long","deleted"},{"wallpaper","deleted"}}}}}}}});json p={{"items",json::array({gridGame})}};attachWorkspaceArtwork(p,json::object());require(!p["items"][0].contains("artworkPreview"),"Deleted slot resurrected from Steam grid");writeFixtureJson(overrideFile,before);});
        test("duplicate-exe-plan-has-one-row-and-retains-nested-ownership",[&]{auto s=snapshot;auto nested=s["library"]["games"][0];nested["gameDirectory"]=toUtf8((exe.parent_path()/L"bin").wstring());s["library"]["games"].push_back(nested);auto o=ownership;o["items"][0]["gameDirectory"]=nested["gameDirectory"];const auto p=buildLocalSteamPlanSnapshot(s,o);require(p["items"].size()==1&&steamPlanItemAlreadyOwned(p["items"][0]),"Deduplication lost existing nested shortcut ownership");});


        writeFixtureJson(g_dataRoot/L"config"/L"manual-overrides.json",overrides);
        const json verified={{"appId",4012810},{"storefrontAppId",4012810},{"formalName","STEINS;GATE RE:BOOT"},{"identityStatus","verified"},{"steamVerificationStatus","steam-verified"},{"primaryProvider","steam"},{"resolverVersion","steam-official-fuzzy-global-v4"}};
        const auto identityResult=root/L"identity-output"/L"manifest.json";writeFixtureJson(identityResult,{{"exe",toUtf8(exe.wstring())},{"match",verified},{"metadata",{{"releaseDate","2026-08-19"}}}});
        test("metadata-only-verified-identity-survives-persistence-and-old-visual-manifest",[&]{persistResolvedIdentityCache(identityResult);auto s=snapshot;attachResolvedIdentityCache(s);const auto key=toUtf8(normalizedPathKey(exe));require(s["resolvedIdentities"][key]["steamVerificationStatus"]=="steam-verified","Verified status lost from persisted identity index");const auto p=buildLocalSteamPlanSnapshot(s);require(p["items"][0]["status"]=="ready-to-add"&&p["items"][0]["steamStoreAppId"]==4012810,"Old visual/IGDB manifest masked verified Steam identity");attachWorkspaceArtwork(s["steamPlan"]=p,json::object());require(s["steamPlan"]["items"][0]["artworkPreview"].size()==3,"Applying identity erased existing images");});
        test("visual-only-followup-cannot-demote-verified-identity-cache",[&]{persistResolvedIdentityCache(manifestPath);auto s=snapshot;attachResolvedIdentityCache(s);require(buildLocalSteamPlanSnapshot(s)["items"][0]["status"]=="ready-to-add","Weaker visual result overwrote verified cache");});
        test("manual-id-clear-wins-over-cached-verified-identity",[&]{auto s=snapshot;attachResolvedIdentityCache(s);s["manualOverrides"]={{"items",{{toUtf8(exe.wstring()),{{"idCleared",true}}}}}};const auto p=buildLocalSteamPlanSnapshot(s);require(p["items"][0]["status"]=="waiting-steam-verification"&&!p["items"][0].contains("steamStoreAppId"),"Manual ID deletion was undone by identity cache");});
        test("unverified-numeric-candidate-never-promotes-ready",[&]{auto s=snapshot;auto candidate=verified;candidate["identityStatus"]="unverified";candidate["steamVerificationStatus"]="network-pending";s["resolvedIdentities"]={{toUtf8(normalizedPathKey(exe)),candidate}};require(buildLocalSteamPlanSnapshot(s)["items"][0]["status"]=="waiting-steam-verification","Numeric candidate was granted verified identity");});

        test("legacy-local-title-cache-cannot-promote-unverified-import",[&]{auto s=snapshot;auto candidate=verified;candidate["source"]="local-install-metadata-offline";s["resolvedIdentities"]={{toUtf8(normalizedPathKey(exe)),candidate}};require(buildLocalSteamPlanSnapshot(s)["items"][0]["status"]=="waiting-steam-verification","Legacy local-only cache granted official identity");});


        wchar_t corpusBuffer[32768]{};
        if(GetEnvironmentVariableW(L"YMCC_LOCAL_IDENTITY_CORPUS",corpusBuffer,32768)>0) {
            test("actual-local-worker-manifests-survive-host-cache-and-plan",[&]{
                const auto corpus=fs::absolute(fs::path(corpusBuffer));require(normalizedPathKey(corpus).starts_with(buildText),"Actual corpus must stay in Build");
                const auto summary=readJson(corpus/L"cold-summary.json",json::object());require(summary.value("count",0)>=51,"Full local corpus is incomplete");
                g_dataRoot=root/L"actual-local-host-data";
                const auto scan=readJson(corpus/L"full-scan-data"/L"state"/L"library-scan.json",json::object());
                require(jsonArrayOr(scan,"games").size()>=40,"Full game-address scan is missing");
                for(const auto& row:jsonArrayOr(summary,"cases")){
                    const auto caseRoot=corpus/L"cold"/toWide(jsonStringOr(row,"key"));
                    if(fs::is_directory(caseRoot/L"jobs"))persistResolvedIdentityFromOutput(caseRoot/L"jobs",jsonStringOr(row,"executable"));
                }
                json state={{"library",scan},{"manualOverrides",{{"items",json::object()}}}};
                attachResolvedIdentityCache(state);const auto plan=buildLocalSteamPlanSnapshot(state);
                size_t checked=0;
                for(const auto& row:jsonArrayOr(summary,"cases")){
                    if(!jsonBoolOr(row,"steamAccepted",false))continue;
                    const auto exeText=jsonStringOr(row,"executable");const auto wanted=normalizedPathKey(fs::path(toWide(exeText)));
                    for(const auto& item:jsonArrayOr(plan,"items")) {
                        if(normalizedPathKey(fs::path(toWide(jsonStringOr(item,"primaryExecutable"))))!=wanted)continue;
                        const auto match=jsonObjectOr(row,"match");
                        require(jsonIntegerOr(item,"steamStoreAppId",0)==jsonIntegerOr(match,"appId",0),"Verified worker identity disappeared at native Host boundary");
                        if(!jsonBoolOr(item,"steamNative",false))require(jsonStringOr(item,"steamVerificationStatus")=="steam-verified","Native plan demoted formally verified identity");
                        ++checked;
                    }
                }
                require(checked>=25,"Too few complete local Worker-to-Host identity cases");
                state["steamPlan"]=plan;
                state["config"]={{"roots",json::array()},{"automaticScrapingEnabled",false}};
                state["steamAccounts"]={{"accounts",json::array()}};
                writeFixtureJson(root/L"actual-local-host-plan.json",plan);
                writeFixtureJson(root/L"actual-local-host-snapshot.json",state);
            });
        }
        size_t failures=0;for(const auto& t:cases)if(!t["passed"].get<bool>())++failures;
        json report={{"allPassed",failures==0},{"caseCount",cases.size()},{"failedCount",failures},{"cases",cases},{"realSteamFilesModified",false}};writeFixtureJson(root/L"summary.json",report);std::cout<<report.dump(2)<<"\n";return failures?1:0;
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
}
