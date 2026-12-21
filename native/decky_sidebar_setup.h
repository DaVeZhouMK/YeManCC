#pragma once
// First-enable preparation from bundled, pinned resources. No network/installer/Steam restart.
#include <winsock2.h>
#include <windows.h>
#include <filesystem>
#include <functional>
#include <fstream>
#include <algorithm>
#include <array>
#include <optional>
#include <string>
#include <string_view>
#include "json.hpp"
#include "decky_loader_identity.h"
#include "decky_sidebar_resource_cache.h"
namespace ymcc::deckysetup {
using Json = nlohmann::json;
inline void applySteamRestartRequirement(Json& result) {
    result["ready"]=false;
    // A pending Steam restart cannot certify that our worker has stopped.
    if(result["reason"]!="resource-worker-cleanup-incomplete")result["reason"]="steam-restart-required";
}
struct PrewarmOutcome {
    std::string reason;
    bool timedOut = false;
};
inline PrewarmOutcome settlePrewarm(const Json& environment, bool ownerCurrent, bool powerReady, bool budgetExpired) {
    PrewarmOutcome result{environment.value("ready",false)?std::string{}:environment.value("reason",std::string("environment-check-failed"))};
    // Revocation stops subsequent work; it does not prove the child was reaped.
    if(result.reason=="resource-worker-cleanup-incomplete")return result;
    if(!ownerCurrent)result.reason="preparation-cancelled";
    else if(!powerReady)result.reason="preparation-deferred";
    else result.timedOut=result.reason=="preparation-cancelled"&&budgetExpired;
    return result;
}
// Official bytes only. Generated identity changes through the consumer upgrade tool.
inline constexpr const char* loaderSha = ymcc::deckyidentity::sha256;
inline std::string pathText(const std::filesystem::path& path) {
    const auto value=path.u8string();return std::string(value.begin(),value.end());
}
using Digest = std::function<std::string(const std::wstring&)>;
// A package receipt is written only by the existing YMCC deployment/update lane.
// Read once at preparation, never from a healthy-frame timer. Legacy installs
// retain their pinned Loader check until their next managed whole-package update.
inline constexpr std::array<const wchar_t*,7> managedFiles={L"PluginLoader_noconsole.exe",L"LICENSE.decky-loader",
    L"plugins/ymcc-sidebar/dist/index.js",L"plugins/ymcc-sidebar/plugin.json",L"plugins/ymcc-sidebar/package.json",
    L"plugins/ymcc-sidebar/LICENSE.decky-api",L"plugins/ymcc-sidebar/LICENSE.vue"};
inline bool safeManagedPath(const std::filesystem::path& file) {
    for(auto cursor=file;!cursor.empty();){
        const auto attributes=GetFileAttributesW(cursor.c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES){const auto error=GetLastError();if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return false;}
        else if(attributes&FILE_ATTRIBUTE_REPARSE_POINT)return false;
        const auto parent=cursor.parent_path();if(parent==cursor)break;cursor=parent;
    }
    return true;
}
inline std::string readManagedContract(const std::filesystem::path& home,Json& result,Json& manifest,const std::filesystem::path& bundledManifest={},const std::filesystem::path& explicitReceipt={}) {
    // The public Loader moves all root *.json to settings. Ownership receipts
    // must never use that namespace (Windows os.rename fails on duplicates).
    auto receipt=explicitReceipt.empty()?home/L".ymcc-managed.receipt":explicitReceipt;
    if(!safeManagedPath(receipt))return "resource-unsafe-path";
    auto attributes=GetFileAttributesW(receipt.c_str());
    result["managedPackageSource"]="receipt";
    if(attributes==INVALID_FILE_ATTRIBUTES){
        const auto error=GetLastError();
        if(!explicitReceipt.empty())return "resource-package-invalid";
        const auto legacy=home/L".ymcc-managed.json";
        if(!safeManagedPath(legacy))return "resource-unsafe-path";
        const auto legacyAttributes=GetFileAttributesW(legacy.c_str());
        if(legacyAttributes!=INVALID_FILE_ATTRIBUTES){receipt=legacy;attributes=legacyAttributes;}
        else if(GetLastError()!=ERROR_FILE_NOT_FOUND&&GetLastError()!=ERROR_PATH_NOT_FOUND)return "resource-package-invalid";
        if(attributes==INVALID_FILE_ATTRIBUTES){
            if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return "resource-package-invalid";
        // Old YMCC updaters merge the package but cannot write the new installed
        // receipt. Consume the same authenticated package metadata beside YMCC
        // on that FIRST upgrade; never silently fall back from a corrupt receipt.
        if(bundledManifest.empty()){result["managedPackageVerified"]=false;result["managedPackageSource"]="legacy";return {};}
        receipt=bundledManifest;if(!safeManagedPath(receipt))return "resource-unsafe-path";
        attributes=GetFileAttributesW(receipt.c_str());if(attributes==INVALID_FILE_ATTRIBUTES)return "resource-package-invalid";
        result["managedPackageSource"]="package";
        }
    }
    try{
        if(attributes&FILE_ATTRIBUTE_DIRECTORY)return "resource-package-invalid";
        manifest=ymcc::deckyresources::readDocument(receipt,131072);
        if(!ymcc::deckyresources::schemaOne(manifest)||manifest.value("owner",std::string{})!="YMCC"||manifest.value("origin",std::string{})!="official-release"||
            !manifest.contains("files")||!manifest["files"].is_array()||manifest["files"].size()!=managedFiles.size())return "resource-package-invalid";
        const auto version=manifest.value("loaderVersion",std::string{});
        const auto pin=manifest.value("loaderSha256",std::string{});
        const bool stale=version!=ymcc::deckyidentity::version||pin!=loaderSha;
        // A previous updater can leave its receipt behind after installing the new
        // files. Only a well-formed previous receipt may defer to the program's
        // own manifest. Explicit migration reads can resolve known v3 records only. The package read has no fallback.
        const bool previous=version=="v3.3.1"&&pin=="8b7a36146591a3d3b54ba69c986dc508e2aea21f56652520b21e1126deebe65b";
        if(stale&&!previous)return "resource-upgrade-required";
        std::array<bool,managedFiles.size()> seen{};
        for(const auto& entry:manifest["files"]){
            const auto& name=entry.at("path").get_ref<const std::string&>();
            // The fixed managed names are ASCII wire paths. Match exactly,
            // without building filesystem paths or allocating a set per read.
            const auto allowed=std::find_if(managedFiles.begin(),managedFiles.end(),[&](std::wstring_view path){
                return std::equal(name.begin(),name.end(),path.begin(),path.end());
            });
            if(allowed==managedFiles.end())return "resource-package-invalid";
            auto& duplicate=seen[static_cast<std::size_t>(allowed-managedFiles.begin())];
            if(duplicate)return "resource-package-invalid";
            duplicate=true;
            const auto& expected=entry.at("sha256").get_ref<const std::string&>();
            if(expected.size()!=64||expected.find_first_not_of("0123456789abcdef")!=std::string::npos||!entry.contains("bytes")||!entry["bytes"].is_number_integer()||entry["bytes"]<=0||entry["bytes"]>134217728)return "resource-package-invalid";
            if(name=="PluginLoader_noconsole.exe"&&expected!=pin)return "resource-package-invalid";
        }
        if(stale&&(bundledManifest.empty()||receipt==bundledManifest)){
            result["previousManifestValidated"]=true;
            return "resource-upgrade-required";
        }
        // The Loader can stay unchanged while the sidebar changes. Check the
        // program contract before selecting a cache generation, including when
        // inspection stopped early on a missing live file.
        if(!bundledManifest.empty()&&receipt!=bundledManifest&&(explicitReceipt.empty()||stale)){
            Json current,description;
            const auto failure=readManagedContract(home,description,current,{},bundledManifest);
            if(!failure.empty()){
                // An old updater can leave the v3 program manifest next to
                // a current v4 receipt. Allow only a read-only verification
                // of the entire current set. Never seed or repair from it.
                if(!stale&&explicitReceipt.empty()&&receipt==home/L".ymcc-managed.receipt"&&
                   failure=="resource-upgrade-required"&&description.value("previousManifestValidated",false))
                    result["managedPackageSource"]="receipt-after-stale-package";
                else return failure;
                return {};
            }
            if(current!=manifest){
                manifest=std::move(current);
                result["managedPackageSource"]="package-after-stale-receipt";
            }
        }
        return {};
    }catch(...){return "resource-package-invalid";}
}
// One bounded startup migration, before any official Loader launch. No settings
// cleanup: only a validated YMCC root receipt is moved, without overwriting.
inline std::string migrateLegacyManagedReceipt(const std::filesystem::path& home,const std::function<bool()>& current={},const std::filesystem::path& bundledManifest={}) {
    const auto legacy=home/L".ymcc-managed.json",receipt=home/L".ymcc-managed.receipt";
    if(!safeManagedPath(legacy)||!safeManagedPath(receipt))return "resource-unsafe-path";
    const auto attributes=GetFileAttributesW(legacy.c_str());
    if(attributes==INVALID_FILE_ATTRIBUTES){const auto error=GetLastError();return error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND?"":"resource-package-invalid";}
    Json description,oldContract;
    auto failure=readManagedContract(home,description,oldContract,bundledManifest,legacy);if(!failure.empty())return failure;
    auto destination=receipt;
    if(GetFileAttributesW(receipt.c_str())!=INVALID_FILE_ATTRIBUTES){
        Json canonical;
        failure=readManagedContract(home,description,canonical,bundledManifest,receipt);if(!failure.empty())return failure;
        if(canonical!=oldContract)return "resource-receipt-conflict";
        destination=home/(L".ymcc-managed-legacy-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64())+L".receipt");
        if(!safeManagedPath(destination))return "resource-unsafe-path";
    }else{const auto error=GetLastError();if(error!=ERROR_FILE_NOT_FOUND&&error!=ERROR_PATH_NOT_FOUND)return "resource-package-invalid";}
    if(current&&!current())return "preparation-cancelled";
    if(!MoveFileExW(legacy.c_str(),destination.c_str(),MOVEFILE_WRITE_THROUGH))return "resource-receipt-migration-failed";
    return {};
}
inline std::string inspectManagedPackage(const std::filesystem::path& home,const Digest& digest,Json& result,const std::filesystem::path& bundledManifest={},bool* managedContractValidated=nullptr,std::optional<Json>* inspectedContract=nullptr,
                                        const std::function<bool()>& readCurrent={}) {
    if(readCurrent&&!readCurrent())return "environment-power-expired";
    // Disengaged means inspection never reached the contract. An engaged null
    // means it was absent or refused; neither authorizes cache maintenance.
    if(inspectedContract)inspectedContract->emplace();
    Json manifest;const auto failure=readManagedContract(home,result,manifest,bundledManifest);
    const bool verifyOnly=result.value("managedPackageSource",std::string{})=="receipt-after-stale-package";
    if(managedContractValidated)*managedContractValidated=!verifyOnly&&failure.empty()&&!manifest.is_null();
    if(!failure.empty()||manifest.is_null())return failure;
    const auto& contract=inspectedContract&&!verifyOnly?inspectedContract->emplace(std::move(manifest)):manifest;
    try{
        for(const auto& entry:contract.at("files")){
            if(readCurrent&&!readCurrent())return "environment-power-expired";
            const auto name=entry.at("path").get<std::string>();
            const auto target=home/ymcc::deckyresources::utf8Path(name);
            if(!safeManagedPath(target))return "resource-unsafe-path";
            if(!std::filesystem::is_regular_file(target)||std::filesystem::file_size(target)!=entry["bytes"].get<std::uintmax_t>())return "resource-package-mismatch";
            const auto actual=name=="PluginLoader_noconsole.exe"?result.value("loaderObservedSha256",std::string{}):digest(target.wstring());
            if(actual!=entry.at("sha256").get<std::string>())return "resource-package-mismatch";
        }
        result["managedPackageVerified"]=true;return {};
    }catch(...){return "resource-package-invalid";}
}
inline constexpr std::array<const char*,3> inspectSteps={"loader-digest","plugin-package","steam-debug-marker"};
struct NoInspectNote { constexpr void operator()(const char*) const noexcept {} };
template<class Note=NoInspectNote>
inline Json inspect(const std::filesystem::path& steam, const std::filesystem::path& home, const Digest& digest,const std::filesystem::path& bundledManifest={},const Note& note={},bool* managedContractValidated=nullptr,std::optional<Json>* inspectedContract=nullptr,
                    const std::function<bool()>& readCurrent={}) {
    if(managedContractValidated)*managedContractValidated=false;
    if(inspectedContract)inspectedContract->reset();
    Json result={{"ready",false},{"bundled",true},{"pythonRequired",false},{"nodeRequired",false},{"createdSteamDebugMarker",false},{"reason","steam-not-installed"}};
    result["steamDirectory"]=pathText(steam);
    result["loaderExpectedSha256"]=loaderSha;
    result["resourceDirectory"]=pathText(home);
    result["loaderPath"]=pathText(home/L"PluginLoader_noconsole.exe");
    result["pluginPath"]=pathText(home/L"plugins"/L"ymcc-sidebar");
    const auto canRead=[&]{if(!readCurrent||readCurrent())return true;result["reason"]="environment-power-expired";return false;};
    try {
        if(!canRead())return result;
        if(steam.empty() || !std::filesystem::is_regular_file(steam/L"steam.exe"))return result;
        const auto loader=home/L"PluginLoader_noconsole.exe";
        for(const auto* name:managedFiles){
            if(!canRead())return result;
            if(!safeManagedPath(home/name)){result["reason"]="resource-unsafe-path";return result;}
        }
        if(!canRead())return result;
        std::error_code ec;
        if(!std::filesystem::is_regular_file(loader,ec)){result["reason"]="resource-missing";result["missingPath"]=pathText(loader);result["error"]=ec.value();return result;}
        // Reuse the existing one-time resource digest. This is the checked file,
        // not a claim that the mapped child image was atomically hashed later.
        note(inspectSteps[0]);
        if(!canRead())return result;
        const auto observed=digest(loader.wstring());
        result["loaderObservedSha256"]=observed;
        result["loaderHashMatched"]=observed==loaderSha;
        if(observed!=loaderSha){result["reason"]="resource-hash-mismatch";return result;}
        result["loaderOrigin"]=ymcc::deckyidentity::origin;
        result["loaderVersion"]=ymcc::deckyidentity::version;
        result["loaderConsumerContract"]=ymcc::deckyidentity::consumerContract;
        result["loaderModified"]=ymcc::deckyidentity::modified;
        note(inspectSteps[1]);
        for(const auto& name:{L"plugin.json",L"dist\\index.js"}){
            if(!canRead())return result;
            if(!std::filesystem::is_regular_file(home/L"plugins"/L"ymcc-sidebar"/name)){
                result["reason"]="plugin-missing";result["missingPath"]=pathText(home/L"plugins"/L"ymcc-sidebar"/name);return result;
            }
        }
        const auto packageReason=inspectManagedPackage(home,digest,result,bundledManifest,managedContractValidated,inspectedContract,readCurrent);
        if(!packageReason.empty()){result["reason"]=packageReason;return result;}
        note(inspectSteps[2]);
        if(!canRead())return result;
        const auto marker=steam/L".cef-enable-remote-debugging";
        const DWORD attributes=GetFileAttributesW(marker.c_str());
        if(attributes==INVALID_FILE_ATTRIBUTES){
            const auto error=GetLastError();
            result["reason"]=error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND?"steam-debug-missing":"steam-debug-access-denied";
            result["error"]=error;return result;
        }
        if(attributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT)){result["reason"]="steam-debug-unsafe-path";return result;}
        result["ready"]=true;result["reason"]="ready";return result;
    } catch(...){result["reason"]="environment-check-failed";return result;}
}
inline Json prepare(const std::filesystem::path& steam, const std::filesystem::path& home, const Digest& digest, bool steamRunning, const std::function<bool()>& mayPrepare = {},const std::filesystem::path& bundledManifest={},const ymcc::deckyresources::Options& resourceOptions={},const std::function<void(ULONGLONG)>& markerCreated={}) {
    if(mayPrepare&&!mayPrepare())return {{"ready",false},{"reason","preparation-cancelled"},{"createdSteamDebugMarker",false}};
    if(!resourceOptions.isolatedPreparation){
        const auto allowed=[&]{return (!mayPrepare||mayPrepare())&&(!resourceOptions.mayWrite||resourceOptions.mayWrite());};
        const auto migration=migrateLegacyManagedReceipt(home,allowed,bundledManifest);
        if(!migration.empty())return {{"ready",false},{"reason",migration},{"createdSteamDebugMarker",false}};
    }
    const auto readEnvironment=[&]{return resourceOptions.isolatedPreparation?resourceOptions.isolatedPreparation():inspect(steam,home,digest,bundledManifest);};
    auto result=readEnvironment();
    Json maintenance=Json::object();
    const auto why=result.value("reason",std::string{});
    if(!resourceOptions.isolatedPreparation&&resourceOptions.enabled&&(why=="ready"||why=="steam-debug-missing"||why=="resource-missing"||why=="resource-hash-mismatch"||why=="plugin-missing"||why=="resource-package-mismatch")){
        Json contract,description;
        const auto invalid=readManagedContract(home,description,contract,bundledManifest);
        if(!invalid.empty()){result["ready"]=false;result["reason"]=invalid;}
        else if(!contract.is_null()&&description.value("managedPackageSource",std::string{})!="receipt-after-stale-package"){
            const ymcc::deckyresources::SafePath safe=[](const auto& path){return safeManagedPath(path);};
            try{maintenance=ymcc::deckyresources::Cache(home,contract,digest,safe,mayPrepare,resourceOptions).run();}
            catch(...){maintenance={{"resourceCacheAvailable",false},{"resourcesRepaired",0u},{"resourceRepairReason","resource-cache-unavailable"}};}
            if(maintenance.value("resourcesRepaired",0u)>0)result=inspect(steam,home,digest,bundledManifest);
            result.update(maintenance);
        }
    }
    const auto withMaintenance=[&](Json fresh){fresh.update(maintenance);return fresh;};
    const auto mustStopAfterRead=[&]{
        const bool cancelled=mayPrepare&&!mayPrepare();
        // Cancellation still vetoes writes. It cannot turn a failure to
        // confirm owned cleanup into a clean cancellation or restart request.
        if(resourceOptions.isolatedPreparation&&result["reason"]=="resource-worker-cleanup-incomplete"){
            result["ready"]=false;return true;
        }
        if(cancelled){result["ready"]=false;result["reason"]="preparation-cancelled";}
        return cancelled;
    };
    if(mustStopAfterRead())return result;
    if(result["reason"]!="steam-debug-missing")return result;
    // CREATE_NEW is atomic/idempotent and cannot overwrite an existing marker or user content.
    const auto marker=steam/L".cef-enable-remote-debugging";
    HANDLE file=CreateFileW(marker.c_str(),GENERIC_WRITE,FILE_SHARE_READ,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(file==INVALID_HANDLE_VALUE){
        const auto error=GetLastError();
        if(error==ERROR_FILE_EXISTS||error==ERROR_ALREADY_EXISTS)return withMaintenance(readEnvironment());
        result["reason"]=error==ERROR_ACCESS_DENIED?"steam-debug-access-denied":"steam-debug-create-failed";result["error"]=error;return result;
    }
    // Final verification has the same owner as the initial read. In isolated
    // preparation it must stay in that worker; a newly created debug marker
    // cannot move resource hashing back onto the parent Runtime/UI thread.
    FILETIME createdThrough{};
    if(markerCreated)GetSystemTimePreciseAsFileTime(&createdThrough);
    CloseHandle(file);
    if(markerCreated)markerCreated((ULONGLONG{createdThrough.dwHighDateTime}<<32)|createdThrough.dwLowDateTime);
    result=withMaintenance(readEnvironment());result["createdSteamDebugMarker"]=true;
    if(mustStopAfterRead())return result;
    if(steamRunning){result["ready"]=false;result["reason"]="steam-restart-required";}
    return result;
}
}
