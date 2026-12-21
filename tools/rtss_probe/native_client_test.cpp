// Compile the actual native RTSS client with isolated process/file shims.
#include <windows.h>
#include <tlhelp32.h>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <atomic>
#include <string>
#include <vector>
#include <cwchar>
#include <cctype>
#include <iostream>
#include <functional>
#include "json.hpp"
#include "../../native/sleep_power_revocation.h"
using json=nlohmann::json;
namespace fspath=std::filesystem;
static std::wstring exe_dir(){wchar_t p[MAX_PATH]{};GetModuleFileNameW(nullptr,p,MAX_PATH);*std::wcsrchr(p,L'\\')=0;return p;}
static bool file_exists(const std::wstring& p){return fspath::is_regular_file(p);}
static std::string W2U(const std::wstring& p){int n=WideCharToMultiByte(CP_UTF8,0,p.c_str(),-1,nullptr,0,nullptr,nullptr);std::string s(n,0);WideCharToMultiByte(CP_UTF8,0,p.c_str(),-1,s.data(),n,nullptr,nullptr);s.pop_back();return s;}
static std::string ascii_lower(std::string s){for(auto& c:s)c=static_cast<char>(std::tolower(static_cast<unsigned char>(c)));return s;}
// Test equality shim only; production main.cpp supplies the real SHA-256 function.
static std::string sha256File(const std::wstring& p){std::ifstream f(fspath::path(p),std::ios::binary);return {std::istreambuf_iterator<char>(f),std::istreambuf_iterator<char>()};}
static bool sameFinalPath(const std::wstring& a,const std::wstring& b){return !a.empty()&&!b.empty()&&_wcsicmp(fspath::weakly_canonical(a).c_str(),fspath::weakly_canonical(b).c_str())==0;}
static std::wstring processImagePath(DWORD pid){HANDLE h=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);if(!h)return {};wchar_t p[MAX_PATH]{};DWORD n=MAX_PATH;bool ok=QueryFullProcessImageNameW(h,0,p,&n)!=FALSE;CloseHandle(h);return ok?std::wstring(p,n):std::wstring{};}
static bool sgRunExeSync(const std::wstring& exe,const std::wstring& args,DWORD ms,const std::function<bool()>& current={},DWORD* terminal=nullptr,
    const ymcc::sleeppower::RevocationMirrors::Registration* original=nullptr){
    if(original)return false; // This older layout probe exercises only the unscoped standalone ABI.
    if(current&&!current())return false;
    auto command=L"\""+exe+L"\" "+args;std::vector<wchar_t>b(command.begin(),command.end());b.push_back(0);
    STARTUPINFOW si{sizeof(si)};PROCESS_INFORMATION pi{};
    if(!CreateProcessW(nullptr,b.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi))return false;
    const auto wait=WaitForSingleObject(pi.hProcess,ms);if(wait==WAIT_TIMEOUT){TerminateProcess(pi.hProcess,ERROR_TIMEOUT);WaitForSingleObject(pi.hProcess,1000);}
    DWORD code=STILL_ACTIVE;GetExitCodeProcess(pi.hProcess,&code);if(wait==WAIT_OBJECT_0&&terminal)*terminal=code;CloseHandle(pi.hThread);CloseHandle(pi.hProcess);
    return wait==WAIT_OBJECT_0&&code==0;
}
// The data sampler owns this cache in production. This isolated template
// consumer records admission only; it must not start sensor/provider threads.
namespace ymcc::monitorrtss {
static std::wstring registeredDirectory;
static void registerDirectory(const std::wstring& dir) { registeredDirectory=dir; }
}
#ifndef YMCC_RTSS_MAIN_ATOMIC
// Controlled file port for the real client normalizer. The main image uses its
// existing path-locked atomic writer; this fixture retains only owned-file IO.
static bool sgWriteFileAtomicFlags(const std::wstring& path, const std::string& bytes, bool durable,
    const std::function<void()>& prepare, const std::function<bool()>& current) {
    if (current && !current()) { SetLastError(ERROR_CANCELLED); return false; }
    if (prepare) prepare();
    if (current && !current()) { SetLastError(ERROR_CANCELLED); return false; }
    static std::atomic<unsigned> sequence{0};
    const auto temporary = path + L".probe-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(++sequence);
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DWORD written = 0, error = ERROR_SUCCESS;
    if (!bytes.empty()) {
        if (!WriteFile(file, bytes.data(), static_cast<DWORD>(bytes.size()), &written, nullptr)) error = GetLastError();
        else if (written != bytes.size()) error = ERROR_WRITE_FAULT;
    }
    if (error == ERROR_SUCCESS && durable && !FlushFileBuffers(file)) error = GetLastError();
    if (!CloseHandle(file) && error == ERROR_SUCCESS) error = GetLastError();
    if (error == ERROR_SUCCESS) {
        if (current && !current()) error = ERROR_CANCELLED;
        else if (MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | (durable ? MOVEFILE_WRITE_THROUGH : 0))) return true;
        else error = GetLastError();
    }
    DeleteFileW(temporary.c_str());
    SetLastError(error);
    return false;
}
#endif
// Fixture-only snapshot boundary: run alongside the user's real RTSS. Keep
// all owned instances (including a different fixture path) visible to the
// production census, but never use the installed RTSS as a mutation target.
static bool privateRtssInventory=false;
static BOOL probeProcessNext(HANDLE snapshot,LPPROCESSENTRY32W entry){
    while(Process32NextW(snapshot,entry)){
        if(!privateRtssInventory||_wcsicmp(entry->szExeFile,L"RTSS.exe")||
           sameFinalPath(fspath::path(processImagePath(entry->th32ProcessID)).parent_path().parent_path().wstring(),exe_dir()))return TRUE;
    }
    return FALSE;
}
static BOOL probeProcessFirst(HANDLE snapshot,LPPROCESSENTRY32W entry){
    if(!Process32FirstW(snapshot,entry))return FALSE;
    if(!privateRtssInventory||_wcsicmp(entry->szExeFile,L"RTSS.exe")||
       sameFinalPath(fspath::path(processImagePath(entry->th32ProcessID)).parent_path().parent_path().wstring(),exe_dir()))return TRUE;
    return probeProcessNext(snapshot,entry);
}
#define Process32FirstW probeProcessFirst
#define Process32NextW probeProcessNext
#define YMCC_RTSS_LEGACY_BRIDGE_FIXTURE 1
#include "../../native/rtss_client.h"
#undef YMCC_RTSS_LEGACY_BRIDGE_FIXTURE
#undef Process32FirstW
#undef Process32NextW
static bool ownedProbeHost(const std::wstring& dir){return sameFinalPath(dir,(fspath::path(exe_dir())/L"host").wstring());}
struct ProbePowerOwner {
    ymcc::sleeppower::SharedPowerV1 value;
    ymcc::sleeppower::RevocationMirrors mirrors;
    ymcc::sleeppower::remote::NativeRemoteRuntime runtime;
    ProbePowerOwner() : runtime(&read,mirrors){value.generation=value.publicationRevision=1;
        value.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;}
    static ProbePowerOwner& instance(){static ProbePowerOwner owner;return owner;}
    static int __cdecl read(ymcc::sleeppower::SharedPowerV1* output,std::uint32_t n){
        if(n!=sizeof(*output))return 0;*output=instance().value;return 1;
    }
    NativeRtssOverlayPower permit(){return {runtime.transport(),value,std::make_shared<ymcc::sleeppower::RevocationMirrors::Registration>(mirrors.observe(&read,value)),{}};}
};
static json probeLoadOverlay(const std::wstring& dir,const std::string& layout,const std::wstring& repairAssets={}){
    if(!ownedProbeHost(dir))return nativeRtssLoadOverlay(dir,layout); // diagnostics only; no test permit
    if(!nativeRtssInstallAnchor(dir,{}))return {{"ok",false},{"error","probe anchor"}};
    auto permit=ProbePowerOwner::instance().permit();return nativeRtssLoadOverlay(dir,layout,{},&permit,repairAssets);
}
static json probeSetOsdVisible(const std::wstring& dir,bool visible,const std::function<bool()>& current={}){
    nativeRtssRequireCurrent(current);
    if(!ownedProbeHost(dir)||!nativeRtssInstallAnchor(dir,current))return {{"ok",false},{"error","probe anchor or root"}};
    auto permit=ProbePowerOwner::instance().permit();return nativeRtssSetOsdVisible(dir,visible,current,&permit);
}
static json probePrepareOverlay(const std::wstring& dir,const std::wstring& assets){return nativeRtssPrepareOverlay(dir,assets,{},true);}
static void require(bool ok,const char* label){if(!ok)throw std::runtime_error(label);std::cout<<"PASS "<<label<<"\n";}
static void write(const fspath::path& p,const std::string& text){std::ofstream f(p,std::ios::binary);f<<text;}
static void verifyProfileReload(const std::wstring& root){
    require(nativeRtssReloadProfiles(root+L"\\RTSSHooks64.dll")["ok"],"isolated profile helper ABI");
    const auto dir=fspath::path(root)/L"Profiles";
    const auto profile=dir/L"Global", receipt=dir/L"mock-reload.ini";
    const auto original=sha256File(profile.wstring());
    require(GetPrivateProfileIntW(L"Applied",L"Limit",0,receipt.c_str())==120,
        "the initial Global cap reached UpdateProfiles in the x64 helper");
    const auto sdkProfile=dir/L"Global.mock-original";
    fspath::copy_file(profile,sdkProfile);
    require(WritePrivateProfileStringW(L"Framerate",L"Limit",L"85",profile.c_str())!=FALSE &&
        WritePrivateProfileStringW(L"OSD",L"EnableOSD",L"1",profile.c_str())!=FALSE,"stage sliders and OSD support on the private profile");
    const auto changed=sha256File(profile.wstring());
    const auto reloaded=nativeRtssReloadProfiles(root+L"\\RTSSHooks64.dll");
    require(reloaded.value("ok",false)&&GetPrivateProfileIntW(L"Applied",L"Limit",0,receipt.c_str())==85 &&
        GetPrivateProfileIntW(L"Applied",L"EnableOSD",0,receipt.c_str())==1,
        "the new cap and OSD support both reach UpdateProfiles");
    require(sha256File(profile.wstring())==changed,"reload does not overwrite Global");
    fspath::copy_file(sdkProfile,profile,fspath::copy_options::overwrite_existing);
    fspath::remove(sdkProfile);
    require(sha256File(profile.wstring())==original,"restore original private profile bytes");
    write(fspath::path(root)/L"mock-fault-sdk","1");
    require(!nativeRtssReloadProfiles(root+L"\\RTSSHooks64.dll")["ok"],"faulted helper does not crash parent");
    fspath::remove(fspath::path(root)/L"mock-fault-sdk");
    require(nativeRtssReloadProfiles(root+L"\\RTSSHooks64.dll")["ok"],"recover after helper exception");
}
static void checkFrameTemplateFormula(){
    const std::string prefix="[General]\r\nLayers=1\r\nSources=1\r\n[Layer0]\r\nText=FPS\r\n[Source0]\r\n";
    for(const auto* reading:{"ReadingName=YMCC FPS\r\n","ReadingName=YMCC Low\r\n"}){
        const auto source=prefix+reading;
        require(!nativeRtssValidTemplate(source,false),"missing formula in final source");
        require(!nativeRtssValidTemplate(source+"Formula= \r\n[Extra]\r\nKey=1",false),"empty frame formula");
        require(!nativeRtssValidTemplate(prefix+"Formula=max(HWP,HWD\r\n"+reading,false),"truncated frame formula");
        require(nativeRtssValidTemplate(source+"Formula=HWP",false),"keep custom frame formula");
    }
    require(nativeRtssValidTemplate(prefix+"ReadingName=CPU Package\r\nFormula=",false),"ordinary sensor needs no formula");
}
static void checkRepeatedOverlayRepair(const fspath::path& root){
    const auto target=root/L"OverlayEditor.cfg";
    const auto backup=target.wstring()+L".ymcc-corrupt-original.bak";
    require(fspath::create_directory(root),"fresh private repair directory");
    bool staged=false;
    const auto current=[&]{
        WIN32_FIND_DATAW data{};
        const HANDLE h=FindFirstFileW((backup+L".tmp-*").c_str(),&data);
        if(h!=INVALID_HANDLE_VALUE){FindClose(h);staged=true;}
        return true;
    };
    const auto repair=[&]{
        return ymcc::rtssprofiletext::normalize(target.wstring(),
            [](const auto& path,const auto& bytes){write(path,bytes);return true;},current,true);
    };
    write(target,"broken-first");
    const auto first=repair();
    require(first.ok&&first.restored&&first.backupCreated&&staged&&sha256File(backup)=="broken-first",
        "first repair saves the original config");
    staged=false;
    write(target,"broken-again");
    const auto second=repair();
    require(second.ok&&second.restored&&!second.backupCreated&&!staged&&sha256File(backup)=="broken-first"&&
        sha256File(target.wstring())==ymcc::rtssprofiletext::defaultOverlayConfig,
        "repeated repair retains the first config without staging another backup");
}
int wmain(int argc,wchar_t**argv){
 try {
    if(argc==2&&(!std::wcscmp(argv[1],L"--guard-only")||!std::wcscmp(argv[1],L"--guard-control"))){
        const bool control=!std::wcscmp(argv[1],L"--guard-control");
        const bool original=ymcc::rtssguard::enabled();
        SetEnvironmentVariableW(L"YMCC_RTSS_LEGACY_EXTENSIONS",control?L"1":nullptr);
        const auto policy=ymcc::rtssguard::protect(true);
        require(policy.requested!=control&&!policy.error,"process-local RTSS guard requested or opted out");
        require(ymcc::rtssguard::enabled()==(original||!control),"extension point policy readback");
        const HWND hwnd=CreateWindowW(L"STATIC",L"Private RTSS test",WS_OVERLAPPED,0,0,32,32,nullptr,nullptr,nullptr,nullptr);
        require(hwnd!=nullptr,"hidden window creation");
        const bool resident=ymcc::rtssguard::loaded();
        DestroyWindow(hwnd);
        std::cout<<"control="<<control<<" preloaded="<<policy.preloaded<<" resident="<<resident<<"\n";
        require(control||policy.preloaded||!resident,"protected window did not newly load RTSSHooks64.dll");
        return 0;
    }
    checkFrameTemplateFormula();
    if(argc==2&&!std::wcscmp(argv[1],L"--repeat-repair-only")){
        checkRepeatedOverlayRepair(fspath::path(exe_dir())/L"repeat-repair");
        return 0;
    }
    if(argc==2&&!std::wcscmp(argv[1],L"--osd-support-readback-only")){
        const auto profile=fspath::path(exe_dir())/L"fixture-osd.ini";
        require(!fspath::exists(profile),"OSD fixture needs a clean private directory");
        const auto check=[&](const std::string& source,bool expected){
            {std::ofstream out(profile,std::ios::binary);out<<source;require(bool(out),"write fixture Global");}
            const bool enabled=ymcc::rtssprofiletext::verifyOsdSupportEnabled(profile.c_str());
            require(fspath::remove(profile),"remove fixture Global");
            require(enabled==expected,"Global OSD support requires a unique enabled key");
        };
        check("[OSD]\r\nEnableOSD=1\r\n[Other]\r\nEnableOSD=0\r\n",true);
        check("[OSD]\r\nEnableOSD=0\r\n",false);
        check("[Other]\r\nEnableOSD=1\r\n",false);
        check("[OSD]\r\nEnableOSD=1\r\nenableosd=0\r\n",false);
        check("[OSD]\r\nEnableOSD=1\r\n[osd]\r\nenableosd=1\r\n",false);
        check("[OSD]\r\nEnableOSD=1\r\n[osd]\r\nOtherSetting=1\r\n",false);
        check("[OSD]\r\nEnableOSD=1\r\n[Other\r\nUnrelated=1\r\n",false);
        check(ymcc::rtssprofiletext::utf16le(L"[OSD]\r\nEnableOSD=1\r\n"),true);
        return 0;
    }
    if(argc==2&&!std::wcscmp(argv[1],L"--layout-readback-only")){
        const auto config=fspath::path(exe_dir())/L"fixture-layout.ini";
        require(!fspath::exists(config),"layout fixture needs a clean private directory");
        const auto check=[&](const char* source,const char* expected){
            {std::ofstream out(config,std::ios::binary);out<<source;require(bool(out),"write fixture layout");}
            const auto result=ymcc::rtssprofiletext::verifyLayout(config.wstring(),"target.ovl");
            require(fspath::remove(config),"remove fixture layout");
            if(std::string(result.code)!=expected || result.ok!=(std::string(expected)=="ok"))
                throw std::runtime_error(std::string("layout verification: expected ")+expected+", received "+result.code);
            std::cout<<"PASS layout readback: "<<expected<<'\n';
        };
        check("[Settings]\r\nLayout=target.ovl\r\n[Other]\r\nLayout=untouched.ovl\r\n","ok");
        check("[Settings]\r\nLayout=old.ovl\r\n","RTSS_CONFIG_LAYOUT_MISMATCH");
        check("[Other]\r\nLayout=target.ovl\r\n","RTSS_CONFIG_LAYOUT_MISSING");
        check("[Settings]\r\nLayout=target.ovl\r\nlayout=old.ovl\r\n","RTSS_CONFIG_LAYOUT_DUPLICATE");
        check("[Settings]\r\nLayout=old.ovl\r\n[settings]\r\nlayout=target.ovl\r\n","RTSS_CONFIG_LAYOUT_DUPLICATE");
        check("[Settings]\nLayout=target.ovl\n[settings]\nLayout=target.ovl\n","RTSS_CONFIG_LAYOUT_DUPLICATE");
        check("[Settings]\nLayout=target.ovl\n[settings]\nOtherSetting=1\n","RTSS_CONFIG_LAYOUT_DUPLICATE");
        check("[Settings]\n[Other\nLayout=target.ovl\n","RTSS_CONFIG_LAYOUT_MISMATCH");
        check("[Settings]\nLayout=target.ovl\n[Other] ; ambiguous boundary\n","RTSS_CONFIG_LAYOUT_MISMATCH");
        check("[ Settings ]\nLayout=target.ovl\n[Settings]\nLayout=target.ovl\n","RTSS_CONFIG_LAYOUT_MISMATCH");
        return 0;
    }
    if(argc==4&&!std::wcscmp(argv[1],L"--prepare-only")){
        const std::wstring root=argv[2], assets=argv[3];
        require(ownedProbeHost(root),"offline preparation uses only its private fixture");
        privateRtssInventory=true;
    // A clean RTSS install has no YMCC plugin, overlays or even Profiles.
    // Validate the production preparation function on a private fixture only.
    const auto fresh = fspath::path(root).parent_path() /
        (L"fresh-install-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()));
    fspath::create_directories(fresh / L"Plugins/Client");
    write(fresh / L"RTSS.exe", "installation marker, never launched");
    write(fresh / L"Plugins/Client/OverlayEditor.dll", "official plugin marker, never loaded");
    const auto retainedSource = exe_dir() + L"\\YMCCOverlayBridge.dll";
    const auto retainedHash = sha256File(retainedSource);
    const auto deployed = fresh / L"Plugins/Client/YMCCOverlayBridge.dll";
    require(!file_exists(deployed.wstring()) && !fspath::exists(fresh / L"Profiles"), "fresh install initially has no bridge or profiles");
    require(probePrepareOverlay(fresh.wstring(), assets)["ok"], "first startup installs missing bridge and config");
    require(file_exists(deployed.wstring()) && sha256File(deployed.wstring()) == retainedHash, "installed bridge equals retained YMCC source");
    require(sha256File(retainedSource) == retainedHash, "automatic installation keeps source DLL beside YMCC");
    const auto freshConfig = fresh / L"Profiles/Config";
    require(GetPrivateProfileIntW(L"Plugins", L"YMCCOverlayBridge.dll", 0, freshConfig.c_str()) == 1 &&
        GetPrivateProfileIntW(L"Plugins", L"OverlayEditor.dll", 0, freshConfig.c_str()) == 1, "first startup enables both RTSS plugins");
    for(const auto* name : {L"YeManOBS-W-1.ovl", L"YeManOBS-L-1.ovl", L"YeManOBS-JJ-1.ovl", L"Empty.ovl"}) {
        require(sha256File((fresh / L"Plugins/Client/Overlays" / name).wstring()) ==
            sha256File((fspath::path(assets) / L"RTSS-Overlays" / name).wstring()), "first startup supplies complete shipped template");
    }
    const auto custom = fresh / L"Plugins/Client/Overlays/YeManOBS-W-1.ovl";
    write(custom, "[General]\r\nLayers=1\r\n[Layer0]\r\nText=user-customized\r\n");
    write(fresh / L"Plugins/Client/OverlayEditor.cfg", "[Settings]\r\nLayout=user-custom.ovl\r\nSMART=0\r\n");
    write(fresh / L"Profiles/Global", "[Framerate]\r\nLimit=144\r\n[OSD]\r\nZoomRatio=3\r\n");
    WritePrivateProfileStringW(L"Plugins", L"HotkeyHandler.dll", L"0", freshConfig.c_str());
    WritePrivateProfileStringW(L"Other", L"Keep", L"7", freshConfig.c_str());
    const auto customHash = sha256File(custom.wstring());
    const auto layoutHash = sha256File((fresh / L"Plugins/Client/OverlayEditor.cfg").wstring());
    const auto globalHash = sha256File((fresh / L"Profiles/Global").wstring());
    const auto dllTime = fspath::last_write_time(deployed);
    require(probePrepareOverlay(fresh.wstring(), assets)["ok"], "repeat startup preparation is safe");
    require(fspath::last_write_time(deployed) == dllTime, "identical plugin is not replaced on repeat startup");
    require(sha256File(custom.wstring()) == customHash, "automatic installation preserves customized template");
    require(sha256File((fresh / L"Plugins/Client/OverlayEditor.cfg").wstring()) == layoutHash &&
        sha256File((fresh / L"Profiles/Global").wstring()) == globalHash, "startup preserves Layout FPS zoom and editor settings");
    require(GetPrivateProfileIntW(L"Plugins", L"HotkeyHandler.dll", -1, freshConfig.c_str()) == 0 &&
        GetPrivateProfileIntW(L"Other", L"Keep", 0, freshConfig.c_str()) == 7, "plugin enabling preserves unrelated configuration");
    require(fspath::remove(deployed), "simulate deleted plugin only in private fixture");
    require(probePrepareOverlay(fresh.wstring(), assets)["ok"] && file_exists(deployed.wstring()), "subsequent YMCC startup repairs deleted bridge");
    const auto sourceBackup=retainedSource+L".probe-backup";
    fspath::rename(retainedSource,sourceBackup);
    const auto noSourceInstall=probePrepareOverlay(fresh.wstring(),assets);
    fspath::rename(sourceBackup,retainedSource);
    require(!noSourceInstall["ok"] && noSourceInstall["errorCode"] == "RTSS_BRIDGE_SOURCE_MISSING", "missing source still fails real installation");
    write(deployed, "old offline bridge contents");
    require(probePrepareOverlay(fresh.wstring(), assets)["ok"] && sha256File(deployed.wstring()) == retainedHash, "offline preparation updates a different bridge from retained source");
    HANDLE lockedPlugin = CreateFileW(deployed.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    require(lockedPlugin != INVALID_HANDLE_VALUE, "private offline DLL lock established");
    write(retainedSource, retainedHash + "locked-install-trailer");
    const auto lockedInstall = probePrepareOverlay(fresh.wstring(), assets);
    CloseHandle(lockedPlugin);
    write(retainedSource, retainedHash);
    require(!lockedInstall["ok"] && lockedInstall["errorCode"] == "RTSS_BRIDGE_INSTALL_FAILED" && lockedInstall.contains("path") && lockedInstall.value("win32Error", 0) != 0, "unavailable bridge keeps actual installation error code and target path");
        return 0;
    }
    if(argc==4&&!std::wcscmp(argv[1],L"--upgrade-only")){
        using ymcc::sleeppower::remote::KernelHandle;
        const std::wstring root=argv[2], assets=argv[3];
        require(ownedProbeHost(root),"upgrade probe operates on its private RTSS only");
        privateRtssInventory=true;
        const auto dir=fspath::path(root), image=dir/L"RTSS.exe";
        const auto source=fspath::path(exe_dir())/L"YMCCOverlayBridge.dll";
        const auto client=dir/L"Plugins/Client";
        const auto destination=client/L"YMCCOverlayBridge.dll";
        const auto config=dir/L"Profiles/Config", global=dir/L"Profiles/Global", layout=client/L"OverlayEditor.cfg";
        const auto bytes=sha256File(source.wstring());
        require(!bytes.empty(),"release bridge source available");
        write(destination,"old DLL after interrupted upgrade");
        const auto old=sha256File(destination.wstring());
        write(global,"[Framerate]\r\nLimit=89\r\n[OSD]\r\nEnableOSD=1\r\n");
        write(layout,"[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n");
        write(config,"[Shared]\r\nFlags=00000001\r\n[Plugins]\r\nYMCCOverlayBridge.dll=0\r\n");
        const auto unchanged=[&]{return sha256File(global.wstring())=="[Framerate]\r\nLimit=89\r\n[OSD]\r\nEnableOSD=1\r\n"&&
            sha256File(layout.wstring())=="[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n"&&GetPrivateProfileIntW(L"Shared",L"Flags",0,config.c_str())==1;};
        const auto current=[]{return true;};
        struct Owned {
            KernelHandle process;
            bool authorized=false;
            ~Owned(){if(authorized&&process&&WaitForSingleObject(process.get(),0)==WAIT_TIMEOUT){TerminateProcess(process.get(),ERROR_CANCELLED);WaitForSingleObject(process.get(),1000);}}
        } owned;
        const auto other=dir.parent_path()/L"other-host";
        fspath::create_directory(other);
        fspath::copy_file(image,other/L"RTSS.exe",fspath::copy_options::overwrite_existing);
        for(const bool foreign:{true,false}){
            const auto path=foreign?other/L"RTSS.exe":image;
            STARTUPINFOW startup{sizeof startup}; PROCESS_INFORMATION child{};
            require(CreateProcessW(path.c_str(),nullptr,nullptr,nullptr,FALSE,CREATE_SUSPENDED,nullptr,path.parent_path().c_str(),&startup,&child)!=FALSE,
                "owned process exists without a bridge endpoint");
            owned.process.reset(child.hProcess);owned.authorized=true;
            KernelHandle mainThread(child.hThread);
            const auto reply=probePrepareOverlay(root,assets);
            if(foreign)require(!reply.value("ok",true)&&reply.value("errorCode","")==std::string("RTSS_START_HOST_UNCONFIRMED"),"unrelated owned fixture install is not adopted");
            else {
                require(reply.value("bridgeMaintenanceDeferred",false)&&reply.value("bridgeState","")==std::string("awaiting_restart"),"matching process with no endpoint defers upgrade");
                const auto already=nativeRtssStart(root,current);
                require(already.value("alreadyRunning",false)&&!already.value("launchDispatched",false),"already running is not a new upgraded launch");
            }
            require(sha256File(destination.wstring())==old&&WaitForSingleObject(owned.process.get(),0)==WAIT_TIMEOUT&&unchanged(),"no live mutation or termination in either case");
            require(TerminateProcess(owned.process.get(),0)&&WaitForSingleObject(owned.process.get(),1000)==WAIT_OBJECT_0,"release the probe's own never-resumed child");
            owned.process.reset();
        }
        const auto retired=nativeRtssStart(root,current,[]{return false;});
        require(retired.value("errorCode","")==std::string("RTSS_LOGON_TASK_RETIRED")&&sha256File(destination.wstring())==old,"disabled logon owner never updates or starts RTSS");
        KernelHandle pinned(CreateFileW(destination.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr));
        require(!!pinned,"hold a real OS handle blocking plugin replacement");
        const auto originalConfig=sha256File(config.wstring());
        require(nativeRtssRetireLegacyPlugin(dir,current)&&sha256File(config.wstring())==originalConfig,
            "already disabled legacy bridge does not rewrite Config");
        write(dir/L"mock-limiter-only","1");
        for(const bool logon:{false,true}){
        write(config,"[Shared]\r\nFlags=00000001\r\n[Plugins]\r\nYMCCOverlayBridge.dll=1\r\nOverlayEditor.dll=1\r\nHotkeyHandler.dll=1\r\n");
        const auto enabledConfig=sha256File(config.wstring());
        require(!nativeRtssRetireLegacyPlugin(dir,[]{return false;})&&sha256File(config.wstring())==enabledConfig,
            "retired owner cannot change plugin settings");
        const auto started=logon?nativeRtssStart(root,current,current):nativeRtssStart(root,current);
        require(started.value("ok",false)&&started.value("launchDispatched",false),"cold launch works with locked, obsolete OSD bridge");
        const auto pid=started.at("pid").get<DWORD>();
        owned.authorized=false;
        owned.process.reset(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE|PROCESS_TERMINATE,FALSE,pid));
        ymcc::sleeppower::remote::ProcessIdentityV1 identity;
        wchar_t path[1024]{};DWORD length=static_cast<DWORD>(std::size(path));
        require(owned.process&&ymcc::sleeppower::remote::processIdentity(owned.process.get(),identity)&&identity.pid==pid&&
            started.at("processCreated")==std::to_string(identity.birth100ns)&&QueryFullProcessImageNameW(owned.process.get(),0,path,&length)&&
            sameFinalPath(std::wstring(path,length),image.wstring()),"hold exact fixture startup instance");
        owned.authorized=true;
        require(sha256File(destination.wstring())==old&&unchanged()&&
            GetPrivateProfileIntW(L"Plugins",L"YMCCOverlayBridge.dll",1,config.c_str())==0&&
            GetPrivateProfileIntW(L"Plugins",L"OverlayEditor.dll",0,config.c_str())==1&&
            GetPrivateProfileIntW(L"Plugins",L"HotkeyHandler.dll",0,config.c_str())==1,
            "cold launch disables only the old YMCC plugin, retaining editor, hotkeys, layout and cap");
        wchar_t eventName[80]{};swprintf_s(eventName,L"Local\\YMCC.RtssProbe.%lu",pid);
        KernelHandle stop;
        for(int i=0;i<150&&!stop;++i){stop.reset(OpenEventW(EVENT_MODIFY_STATE,FALSE,eventName));if(!stop)Sleep(20);}
        require(!!stop,"private limiter host started without OSD");
        require(SetEvent(stop.get())&&WaitForSingleObject(owned.process.get(),3000)==WAIT_OBJECT_0,"new private host exits normally");
        owned.process.reset();
        }
        fspath::remove(dir/L"mock-limiter-only");
        std::cout<<"RTSS_NATIVE_LIMITER_ISOLATION_OK\n";return 0;
    }
    if(argc==3&&!std::wcscmp(argv[1],L"--osd-gates-only")){
        const std::wstring root=argv[2];
        require(sameFinalPath(fspath::path(root).parent_path().wstring(),exe_dir()),"OSD gates probe requires its own fixture beside the client");
        const auto config=fspath::path(root)/L"Profiles/Config";
        const auto global=fspath::path(root)/L"Profiles/Global";
        const auto supportReceipt=fspath::path(root)/L"Profiles/mock-host-osd.ini";
        const auto stale=fspath::path(root)/L"mock-stale-host-osd";
        const auto reject=fspath::path(root)/L"mock-reject-host-osd";
        const auto old=fspath::path(root)/L"mock-old-osd-bridge";
        const auto originalGlobal=sha256File(global.wstring());
        const auto layout=fspath::path(root)/L"Plugins/Client/OverlayEditor.cfg";
        const auto originalLayout=sha256File(layout.wstring());
        require(GetPrivateProfileIntW(L"OSD",L"EnableOSD",0,global.c_str())==1,"fixture starts with the saved OSD support set to 1");
        write(stale,"1");
        const auto verify=[&](const wchar_t* expected){
            wchar_t value[9]{};
            GetPrivateProfileStringW(L"Shared",L"Flags",L"",value,9,config.c_str());
            return std::wcscmp(value,expected)==0;
        };
        require(probeSetOsdVisible(root,false)["ok"],"RTSS-owned SDK confirms HideOsd");
        require(verify(L"80000004"),"HideOsd clears only the OSD bit; limiter and upper bits survive");
        auto expired=false;
        try { probeSetOsdVisible(root,true,[]{return false;}); }
        catch(const std::runtime_error& e){expired=std::string(e.what())=="BOOT_RTSS_REQUEST_EXPIRED";}
        require(expired&&verify(L"80000004"),"expired native request cannot open OSD");
        require(probeSetOsdVisible(root,true)["ok"],"RTSS-owned SDK confirms ShowOsd");
        require(verify(L"80000005"),"ShowOsd sets only the OSD bit");
        require(GetPrivateProfileIntW(L"Applied",L"EnableOSD",0,supportReceipt.c_str())==1,
            "the already-saved support setting was applied by the RTSS x86 host, even with stale cached support");
        fspath::remove(supportReceipt);
        require(probeSetOsdVisible(root,false)["ok"],"disable only the original visibility bit between cases");
        write(reject,"1");
        const auto denied=probeSetOsdVisible(root,true);
        require(!denied.value("ok",true) && denied.value("errorCode",std::string{})=="RTSS_OSD_SUPPORT_UNCONFIRMED" &&
            verify(L"80000005") && !fspath::exists(supportReceipt),"host refusal is not success, but the original ShowOsd still works");
        fspath::remove(reject);
        fspath::remove(stale);
        require(probeSetOsdVisible(root,false)["ok"],"old bridge test starts with display off");
        write(old,"1");
        const auto legacy=probeSetOsdVisible(root,true);
        require(!legacy.value("ok",true) && legacy.value("errorCode",std::string{})=="RTSS_SCOPED_BRIDGE_UPDATE_REQUIRED" &&
            verify(L"80000004") && !fspath::exists(supportReceipt),"old bridge refuses scoped enable without falling back to unscoped display");
        fspath::remove(old);
        require(probeSetOsdVisible(root,true)["ok"],"later explicit enable can apply support without restarting host");
        require(sha256File(global.wstring())==originalGlobal,"visibility and host OSD support do not rewrite Global");
        require(sha256File(layout.wstring())==originalLayout,"OSD support confirmation does not reload or change the template");
        return 0;
    }
    if(argc==3&&!std::wcscmp(argv[1],L"--profile-reload-only")){
        const fspath::path root=argv[2];require(sameFinalPath(root.parent_path().wstring(),exe_dir()),"profile-only requires owned fixture beside client");
        verifyProfileReload(root.wstring());return 0;
    }
    if(argc==3&&!std::wcscmp(argv[1],L"--startup-load-only")){
        const auto start=GetTickCount64();const auto result=probeLoadOverlay(argv[2],"YeManOBS-W-1.ovl");
        std::cout<<json{{"result",result},{"elapsedMs",GetTickCount64()-start},{"scope","actual native client against owned delayed x86 host"}}.dump(2)<<"\n";
        return result.value("ok",false)?0:1;
    }
    if (argc == 3 && !std::wcscmp(argv[1], L"--layout-padding-only")) {
        const std::wstring root = argv[2];
        require(ownedProbeHost(root), "layout padding tests use only the private host");
        const auto client = fspath::path(root) / L"Plugins/Client";
        const auto config = client / L"OverlayEditor.cfg";
        const auto backup = client / L"OverlayEditor.cfg.ymcc-encoding-original.bak";
        const auto editorState = client / L"mock-state.ini";
        require(!fspath::exists(backup), "layout padding tests start without a first backup");

        const std::string plain = "[Settings]\r\nLayout=Empty.ovl\r\n";
        const std::string padding(8, '\0');
        const auto unchangedEditor = sha256File(editorState.wstring());
        auto reject = [&](const std::string& raw, const char* code) {
            write(config, raw);
            const auto result = ymcc::rtssprofiletext::normalize(config.wstring(),
                [](const auto&, const auto&) { throw std::logic_error("invalid input reached commit"); return false; });
            if (result.ok || std::string(result.code) != code)
                throw std::runtime_error(std::string("expected ") + code + ", received " + result.code);
            require(sha256File(config.wstring()) == raw && !fspath::exists(backup) &&
                    sha256File(editorState.wstring()) == unchangedEditor, code);
        };
        reject(plain + padding + "[Other]\r\nKeep=1\r\n", "RTSS_CONFIG_ENCODING_INVALID");
        reject("[Settings]\r\nLayout=Empty.ovl" + padding, "RTSS_CONFIG_ENCODING_INVALID");
        reject(padding, "RTSS_CONFIG_ENCODING_INVALID");
        reject("[Other]\r\nLayout=Empty.ovl\r\n" + padding, "RTSS_CONFIG_ENCODING_INVALID");
        reject(plain + "[Other\r\nKeep=1\r\n" + padding, "RTSS_CONFIG_ENCODING_INVALID");
        reject(plain + "layout=Empty.ovl\r\n" + padding, "RTSS_CONFIG_LAYOUT_DUPLICATE");
        reject(plain + "[settings]\r\nKeep=1\r\n" + padding, "RTSS_CONFIG_LAYOUT_DUPLICATE");
        reject("\xef\xbb\xbf" + plain + padding, "RTSS_CONFIG_ENCODING_INVALID");
        reject("\xef\xbb\xbf\xc0\x80" + plain, "RTSS_CONFIG_ENCODING_INVALID");
        reject(ymcc::rtssprofiletext::utf16le(L"[Settings]\nLayout=Empty.ovl\n") + '\0',
               "RTSS_CONFIG_ENCODING_INVALID");
        reject(ymcc::rtssprofiletext::utf16le(L"[Settings]\nLayout=Empty.ovl\n") + padding,
               "RTSS_CONFIG_ENCODING_INVALID");

        // Same shape as the report, with extra settings to check their preservation.
        const auto extra = std::string("SMART=7\r\n[Other]\r\nLayout=untouched.ovl\r\nKeep=19\r\n");
        const auto original = plain + extra + padding;
        write(config, original);
        const auto loaded = probeLoadOverlay(root, "YeManOBS-W-1.ovl");
        if (!loaded.value("configurationConfirmed", false)) throw std::runtime_error(loaded.dump());
        require(loaded.value("configurationEncodingNormalized", false) &&
                loaded.value("encodingBackupCreated", false) && sha256File(backup.wstring()) == original,
                "padded layout switched with complete original bytes retained");
        require(sha256File(config.wstring()) == "[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n" + extra,
                "only Layout and the NUL tail changed in OverlayEditor.cfg");
        wchar_t applied[64]{};
        GetPrivateProfileStringW(L"Mock", L"Layout", L"", applied, 64, editorState.c_str());
        require(std::wcscmp(applied, L"YeManOBS-W-1.ovl") == 0, "queued editor load reached the requested layout");

        const auto repeated = probeLoadOverlay(root, "YeManOBS-L-1.ovl");
        require(repeated.value("configurationConfirmed", false) &&
                !repeated.value("configurationEncodingNormalized", true) &&
                sha256File(backup.wstring()) == original, "next switch needs no repair and keeps the first backup");
        const auto loadedBytes = sha256File(config.wstring());
        write(config, loadedBytes + padding);
        require(ymcc::rtssprofiletext::verifyLayout(config.wstring(), "YeManOBS-L-1.ovl").ok &&
                sha256File(config.wstring()) == loadedBytes + padding, "padded layout readback matches without writing");
        write(config, loadedBytes + "[Settings]\r\nLayout=YeManOBS-L-1.ovl\r\n" + padding);
        require(std::string(ymcc::rtssprofiletext::verifyLayout(config.wstring(), "YeManOBS-L-1.ovl").code) ==
                "RTSS_CONFIG_LAYOUT_DUPLICATE", "padded readback still rejects duplicate Settings");
        return 0;
    }
    if (argc == 4 && !std::wcscmp(argv[1], L"--layout-offline-selfheal-only")) {
        const std::wstring root = argv[2], assets = argv[3];
        require(ownedProbeHost(root), "offline repair uses only the private fixture");
        privateRtssInventory = true;
        const auto client = fspath::path(root) / L"Plugins/Client";
        const auto file = client / L"Overlays/YeManOBS-W-1.ovl";
        const auto config = client / L"OverlayEditor.cfg";
        const auto templateOriginal = file.wstring() + L".ymcc-corrupt-original.bak";
        const auto configOriginal = config.wstring() + L".ymcc-corrupt-original.bak";
        const auto bundled = fspath::path(assets) / L"RTSS-Overlays/YeManOBS-W-1.ovl";
        const auto dirtyConfig = "[Settings]\r\nLayout=Empty.ovl\r\n" + std::string(1, '\0') + "invalid";
        const std::string dirtyTemplate = "[General]\r\nLayers=2\r\n[Layer0]\r\nText=incomplete\r\n";
        fspath::create_directories(file.parent_path());
        write(file, dirtyTemplate);
        write(config, dirtyConfig);
        const auto recovered = nativeRtssPrepareOverlay(root, assets, {}, true, "YeManOBS-W-1.ovl");
        if (!recovered["ok"]) throw std::runtime_error(recovered.dump());
        require(recovered.value("templateRestored", false) && sha256File(file.wstring()) == sha256File(bundled.wstring()) &&
                sha256File(templateOriginal) == dirtyTemplate, "offline repair restores the selected template and preserves the evidence");
        require(recovered.value("configurationRestored", false) &&
                sha256File(config.wstring()) == ymcc::rtssprofiletext::defaultOverlayConfig &&
                sha256File(configOriginal) == dirtyConfig, "offline repair restores the default configuration and preserves the evidence");
        const auto custom = sha256File(file.wstring()) + "\r\n; user edit\r\n";
        const std::string healthyConfig = "[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\nSMART=7\r\n";
        write(file, custom);
        write(config, healthyConfig);
        const auto healthy = nativeRtssPrepareOverlay(root, assets, {}, true, "YeManOBS-W-1.ovl");
        require(healthy.value("ok", false) && !healthy.value("templateRestored", true) && !healthy.value("configurationRestored", true) &&
                sha256File(file.wstring()) == custom && sha256File(config.wstring()) == healthyConfig,
                "offline preparation preserves valid user files");
        const auto invalid = nativeRtssPrepareOverlay(root, assets, {}, true, "..\\Empty.ovl");
        require(invalid.value("errorCode", std::string{}) == "RTSS_TEMPLATE_UNSUPPORTED", "offline preparation rejects unowned names");
        return 0;
    }
    if (argc == 4 && !std::wcscmp(argv[1], L"--layout-selfheal-only")) {
        const std::wstring root = argv[2];
        require(ownedProbeHost(root), "self-heal uses only the private host");
        const fspath::path assets = argv[3];
        const auto liveRefusal = nativeRtssPrepareOverlay(root, assets.wstring(), {}, true, "Empty.ovl");
        require(liveRefusal.value("errorCode", std::string{}) == "RTSS_OFFLINE_HOST_STARTED",
                "offline preparation refuses a live host");
        const auto client = fspath::path(root) / L"Plugins/Client";
        const auto config = client / L"OverlayEditor.cfg";
        const auto configBackup = config.wstring() + L".ymcc-corrupt-original.bak";
        const auto global = fspath::path(root) / L"Profiles/Global";
        const auto dirtyConfig = "[Settings]\r\nLayout=Empty.ovl\r\n" + std::string(1, '\0') + "SMART=1\r\n";
        const std::string dirtyTemplate = "[General]\r\nLayers=2\r\n[Layer0]\r\nText=incomplete\r\n";
        write(config, dirtyConfig);
        for (const auto* name : {"YeManOBS-W-1.ovl", "YeManOBS-L-1.ovl", "YeManOBS-JJ-1.ovl", "Empty.ovl"}) {
            const auto file = client / L"Overlays" / name;
            const auto backup = file.wstring() + L".ymcc-corrupt-original.bak";
            const auto source = assets / L"RTSS-Overlays" / name;
            write(file, dirtyTemplate);
            const auto reply = probeLoadOverlay(root, name, assets.wstring());
            if (!reply.value("configurationConfirmed", false)) throw std::runtime_error(reply.dump());
            require(reply.value("templateRestored", false) && reply.value("templateBackupCreated", false) &&
                sha256File(file.wstring()) == sha256File(source.wstring()) && sha256File(backup) == dirtyTemplate, name);
            if (std::string_view(name) == "YeManOBS-W-1.ovl")
                require(reply.value("configurationRestored", false) && sha256File(configBackup) == dirtyConfig,
                        "broken config restored from default and original retained");
        }
        const auto customized = client / L"Overlays/YeManOBS-W-1.ovl";
        const auto customBytes = sha256File(customized.wstring()) + "\r\n; user edit\r\n";
        write(customized, customBytes);
        write(config,"[Settings]\r\nSMART=7\r\n");
        const auto healthy = probeLoadOverlay(root, "YeManOBS-W-1.ovl", assets.wstring());
        require(healthy.value("configurationConfirmed", false) && !healthy.value("templateRestored", true) &&
                !healthy.value("configurationRestored", true) && sha256File(customized.wstring()) == customBytes &&
                GetPrivateProfileIntW(L"Settings", L"SMART", 0, config.c_str()) == 7, "preserve healthy user edits");
        write(customized, dirtyTemplate);
        const auto rejected = probeLoadOverlay(root, "YeManOBS-W-1.ovl", (assets / L"absent").wstring());
        require(rejected.value("errorCode", std::string{}) == "RTSS_TEMPLATE_SOURCE_MISSING" &&
                sha256File(customized.wstring()) == dirtyTemplate, "no repair without a valid bundled source");
        fspath::remove(customized);
        fspath::remove(config);
        const auto missing = probeLoadOverlay(root, "YeManOBS-W-1.ovl", assets.wstring());
        require(missing.value("configurationConfirmed", false) && missing.value("configurationRestored", false) &&
                missing.value("templateRestored", false) && sha256File(configBackup) == dirtyConfig,
                "recreate missing files and preserve earlier backups");
        require(GetPrivateProfileIntW(L"Framerate", L"Limit", -1, global.c_str()) == 120,
                "layout and config recovery preserve the frame limit");
        return 0;
    }
    if(argc==3&&!std::wcscmp(argv[1],L"--persist-retry")){
        const fspath::path root=argv[2],privateRoot=exe_dir();
        require(sameFinalPath(root.wstring(),(privateRoot/L"host").wstring())&&file_exists((privateRoot/L".owned-persist-fixture").wstring()),"retry mutations require exact owned private fixture");
        const auto config=root/L"Plugins/Client/OverlayEditor.cfg";const auto before=sha256File(config.wstring());json checks=json::array();
        HANDLE locked=CreateFileW(config.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);require(locked!=INVALID_HANDLE_VALUE,"private config lock");
        const auto denied=probeLoadOverlay(root.wstring(),"YeManOBS-W-1.ovl");CloseHandle(locked);
        checks.push_back({{"name","exclusive root read fault does not LOAD or consume retry"},{"ok",!denied["ok"].get<bool>()&&denied.value("errorCode",std::string{})=="RTSS_CONFIG_READ_FAILED"&&sha256File(config.wstring())==before},{"result",denied}});
        require(SetFileAttributesW(config.c_str(),FILE_ATTRIBUTE_READONLY)!=FALSE,"owned readonly attribute");
        const auto readonly=probeLoadOverlay(root.wstring(),"YeManOBS-W-1.ovl");SetFileAttributesW(config.c_str(),FILE_ATTRIBUTE_NORMAL);
        checks.push_back({{"name","failed normalization preserves source and returns explicit write fault"},{"ok",!readonly["ok"].get<bool>()&&readonly.value("errorCode",std::string{})=="RTSS_CONFIG_WRITE_FAILED"&&sha256File(config.wstring())==before},{"result",readonly}});
        const auto recovered=probeLoadOverlay(root.wstring(),"YeManOBS-W-1.ovl");
        checks.push_back({{"name","next explicit call in same client recovers without a restart"},{"ok",recovered.value("ok",false)&&recovered.value("configurationConfirmed",false)},{"result",recovered}});
        const auto backup=config.wstring()+L".ymcc-encoding-original.bak";const auto saved=sha256File(backup);
        const auto repeated=probeLoadOverlay(root.wstring(),"YeManOBS-W-1.ovl");
        checks.push_back({{"name","repeated explicit layout keeps first byte backup and no repeat normalization"},{"ok",repeated.value("ok",false)&&!repeated.value("configurationEncodingNormalized",true)&&saved==before&&sha256File(backup)==saved},{"result",repeated}});
        bool ok=true;for(const auto&check:checks)ok=ok&&check["ok"].get<bool>();std::cout<<json{{"ok",ok},{"checks",checks},{"scope","same original client, same private x86 host, explicit caller retries only"}}.dump(2)<<"\n";return ok?0:1;
    }
    if(argc==2&&!std::wcscmp(argv[1],L"--access-diagnostic-only")){
        const auto denied=nativeRtssBridgeTransportFailure(ERROR_ACCESS_DENIED),hung=nativeRtssBridgeTransportFailure(ERROR_TIMEOUT);
        require(!denied.value("ok",true)&&denied.value("errorCode",std::string{})=="RTSS_BRIDGE_ACCESS_DENIED"&&denied.value("bridgeState",std::string{})=="access_denied"&&denied.value("win32Error",0)==5,"cross-integrity failure is explicit and not misreported as unloaded");
        require(!hung.value("ok",true)&&hung.value("errorCode",std::string{})=="RTSS_BRIDGE_UNRESPONSIVE"&&hung.value("win32Error",0)==ERROR_TIMEOUT,"hung bridge retains separate transport failure");
        std::cout<<json{{"ok",true},{"denied",denied},{"unresponsive",hung}}.dump(2)<<"\n";return 0;
    }
    // On-machine diagnostics use only window IPC/the actual client, never a
    // mock host, DLL injection, local hook loading, or automatic restarts.
    if(argc == 3 && !std::wcscmp(argv[1], L"--live-status")) {
        const std::wstring root = argv[2];
        RtssBridgeSearch search{root};
        EnumWindows(nativeRtssFindBridge, reinterpret_cast<LPARAM>(&search));
        auto status = search.window ? json{{"ok", true}, {"bridgeState", "loaded"}} : nativeRtssMissingBridge(root);
        status["bridgeLoaded"] = search.window != nullptr;
        status["rtssDirectory"] = W2U(root);
        if(search.window) {
            DWORD pid = 0;
            GetWindowThreadProcessId(search.window, &pid);
            status["rtssPid"] = pid;
            ymcc::rtss::Packet packet{};
            DWORD_PTR reply = 0;
            status["bridgeResponding"] = nativeRtssBridgeMessage(search.window, packet, reply) &&
                reply == static_cast<DWORD_PTR>(ymcc::rtss::Reply::Complete);
        }
        std::cout << status.dump(2) << "\n";
        return 0;
    }
    if(argc == 4 && !std::wcscmp(argv[1], L"--live-load")) {
        const auto result = nativeRtssLoadOverlay(argv[2], W2U(argv[3])); // no synthetic permit for live RTSS
        std::cout << result.dump(2) << "\n";
        return result.value("ok", false) ? 0 : 1;
    }
    if(argc!=3)return 2;
    const std::wstring root=argv[1],assets=argv[2];
    require(ownedProbeHost(root),"cross-process probe operates on its private RTSS only");
    {
        const auto profiles=fspath::path(root)/L"Profiles";
        const auto web=profiles/L"msedgewebview2.exe.cfg", app=profiles/L"YeManCC.exe.cfg";
        fspath::remove(web);
        write(app,"[Hooking]\r\nEnableHooking=1\r\n[Other]\r\nKeep=42\r\n");
        require(!nativeRtssPrepareExclusions(root,[]{return false;}).value("ok",false)&&!fspath::exists(web),"retired exclusion repair does not write");
        auto receipt=nativeRtssPrepareExclusions(root,[]{return true;});
        require(receipt.value("exclusionVerifiedMask",0)==15&&
            GetPrivateProfileIntW(L"Hooking",L"EnableHooking",1,web.c_str())==0&&
            GetPrivateProfileIntW(L"Hooking",L"EnableHooking",1,app.c_str())==0&&
            GetPrivateProfileIntW(L"Other",L"Keep",0,app.c_str())==42,"repair browser and app exclusions without losing other settings");
        require(nativeRtssPrepareExclusions(root,[]{return true;}).value("exclusionCommittedMask",-1)==0,"verified profiles need no rewrite");
    }
    privateRtssInventory=true;
    {
        const auto profiles=fspath::path(root)/L"Profiles",web=profiles/L"msedgewebview2.exe.cfg";
        const auto app=profiles/L"YeManCC.exe.cfg",game=profiles/L"NieRAutomata.exe.cfg";
        const auto before=sha256File((profiles/L"Global").wstring());
        const auto guard=[&](bool startup){return nativeRtssProtectBrowser(root,[]{return true;},startup,nullptr);};
        const auto clean=guard(true);
        require(clean.value("ok",false)&&(ymcc::rtssguard::loaded()?clean.value("reloadOk",false):!clean.contains("reloadOk")),
            "warm browser startup reasserts profiles only with a resident hook");
        require(std::string(ymcc::rtssguard::browserHook(GetCurrentProcessId()))=="unknown","wrong browser image cannot prove absence");
        fspath::remove(web);
        {
            HANDLE locked=CreateFileW(game.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);
            require(locked!=INVALID_HANDLE_VALUE,"hold unrelated game profile");
            const auto repaired=guard(true);
            CloseHandle(locked);
            require(repaired.value("ok",false)&&repaired.value("reloadOk",false)&&repaired.value("exclusionCommittedMask",0)==8,"browser startup repair ignores locked game profile");
        }
        fspath::remove(web);
        fspath::remove(app);
        fspath::create_directory(app);
        const auto partial=guard(true);
        require(!partial.value("ok",true)&&partial.value("reloadOk",false)&&partial.value("exclusionVerifiedMask",0)==8,"browser survives invalid app profile without claiming full success");
        fspath::remove(app);
        const auto recovery=guard(false);
        require(recovery.value("ok",false)&&recovery.value("exclusionVerifiedMask",0)==12&&guard(false).value("reloadOk",false),"crash repair reasserts warm profiles");
        require(!nativeRtssProtectBrowser(root,[]{return false;},false,nullptr).value("ok",true)&&
            sha256File((profiles/L"Global").wstring())==before,"expired browser repair rejected and Global unchanged");
    }
    // Exercise the real "deployed after RTSS started" failure without touching
    // the installed RTSS or restarting any process. Disk configuration must
    // never count as a successful live load or persist the requested Layout.
    const auto unloaded = fspath::path(root).parent_path() / L"unloaded-probe";
    fspath::create_directories(unloaded / L"Plugins/Client");
    fspath::create_directories(unloaded / L"Profiles");
    const auto unloadedPlugin = unloaded / L"Plugins/Client/YMCCOverlayBridge.dll";
    const auto unloadedConfig = unloaded / L"Profiles/Config";
    const auto unloadedLayout = unloaded / L"Plugins/Client/OverlayEditor.cfg";
    // Previous probe output may remain between runs; normalize only fixtures.
    fspath::remove(unloadedPlugin);
    write(unloadedConfig, "[Plugins]\r\nYMCCOverlayBridge.dll=0\r\n");
    write(unloadedLayout, "[Settings]\r\nLayout=original.ovl\r\n");
    const auto beforeUnavailable = sha256File(unloadedLayout.wstring());
    auto missing = probeLoadOverlay(unloaded.wstring(), "YeManOBS-L-1.ovl");
    require(!missing["ok"] && missing["bridgeState"] == "not_installed" && !missing["bridgeInstalled"], "missing bridge file diagnosed separately");
    write(unloadedPlugin, "diagnostic fixture, never loaded");
    missing = probeLoadOverlay(unloaded.wstring(), "YeManOBS-L-1.ovl");
    require(!missing["ok"] && missing["bridgeState"] == "disabled" && !missing["bridgeEnabled"], "installed but disabled bridge diagnosed separately");
    WritePrivateProfileStringW(L"Plugins", L"YMCCOverlayBridge.dll", L"1", unloadedConfig.c_str());
    missing = probeLoadOverlay(unloaded.wstring(), "YeManOBS-L-1.ovl");
    require(!missing["ok"] && missing["bridgeState"] == "enabled_not_loaded" && missing["bridgeInstalled"] && missing["bridgeEnabled"], "enabled on disk is not loaded in running RTSS");
    require(missing["errorCode"] == "RTSS_BRIDGE_UNAVAILABLE", "structured bridge readiness error");
    require(sha256File(unloadedLayout.wstring()) == beforeUnavailable, "unavailable bridge does not persist requested layout");
    const auto retainedSource=(fspath::path(exe_dir())/L"YMCCOverlayBridge.dll").wstring();
    const auto retainedHash=sha256File(retainedSource);
    require(probePrepareOverlay(root,assets)["ok"],"compatible running host is ready for templates");
    // Regression: file equality is NOT wire compatibility. Append a harmless
    // trailer to the retained source while the unmodified deployed DLL remains
    // loaded by our private mock RTSS. The old replacement path must fail, but
    // production preparation + live load must continue without changing it.
    const auto livePlugin = fspath::path(root) / L"Plugins/Client/YMCCOverlayBridge.dll";
    const auto liveConfig = fspath::path(root) / L"Profiles/Config";
    write(liveConfig, "[Plugins]\r\nYMCCOverlayBridge.dll=0\r\n[Other]\r\nKeep=9\r\n");
    const auto liveConfigHash = sha256File(liveConfig.wstring());
    const auto livePluginHash = sha256File(livePlugin.wstring());
    const auto livePluginTime = fspath::last_write_time(livePlugin);
    write(retainedSource, retainedHash + "different-build-trailer");
    require(!rtssCopyAssetAtomic(retainedSource, livePlugin.wstring()), "loaded different-build DLL rejects replacement in regression fixture");
    HANDLE configLock = CreateFileW(liveConfig.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    require(configLock != INVALID_HANDLE_VALUE, "live plugin enable configuration locked against writes");
    auto livePrepare = probePrepareOverlay(root, assets);
    CloseHandle(configLock);
    require(livePrepare["ok"] && livePrepare["bridgeState"] == "loaded_compatible" && livePrepare["bridgeMaintenanceDeferred"], "compatible loaded bridge bypasses binary equality and update gate");
    require(sha256File(livePlugin.wstring()) == livePluginHash && fspath::last_write_time(livePlugin) == livePluginTime, "live preparation never replaces or touches loaded plugin");
    require(sha256File(liveConfig.wstring()) == liveConfigHash, "live preparation does not rewrite plugin enable flags");
    require(probeLoadOverlay(root, "YeManOBS-L-1.ovl")["ok"], "different-build source does not prevent a complete live layout switch");
    const auto sourceBackup = retainedSource + L".probe-backup";
    fspath::rename(retainedSource, sourceBackup);
    livePrepare = probePrepareOverlay(root, assets);
    fspath::rename(sourceBackup, retainedSource);
    write(retainedSource, retainedHash);
    require(livePrepare["ok"], "missing maintenance source does not disable a compatible loaded bridge");
    const auto incompatibleMarker = fspath::path(root) / L"mock-incompatible-bridge";
    write(incompatibleMarker, "1");
    livePrepare = probePrepareOverlay(root, assets);
    fspath::remove(incompatibleMarker);
    require(!livePrepare["ok"] && livePrepare["errorCode"] == "RTSS_BRIDGE_INCOMPATIBLE", "incompatible bridge is rejected without unsafe DLL replacement");
    const auto slowBridgeMarker = fspath::path(root) / L"mock-slow-bridge";
    write(slowBridgeMarker, "1");
    const auto pingStart = GetTickCount64();
    livePrepare = probePrepareOverlay(root, assets);
    const auto pingElapsed = GetTickCount64() - pingStart;
    fspath::remove(slowBridgeMarker);
    require(!livePrepare["ok"] && livePrepare["errorCode"] == "RTSS_BRIDGE_UNRESPONSIVE" && pingElapsed < 1500, "unresponsive handshake returns promptly instead of blocking switch");
    Sleep(1000);
    require(probePrepareOverlay(root, assets)["ok"] && probeLoadOverlay(root, "Empty.ovl")["ok"], "switch recovers after handshake timeout without restarting RTSS");
    require(!probeLoadOverlay(root,"../../evil.ovl")["ok"],"reject arbitrary paths");
    for(int i=0;i<25;++i)for(const auto*layout:{"YeManOBS-W-1.ovl","YeManOBS-L-1.ovl","YeManOBS-JJ-1.ovl","Empty.ovl"}){
        const auto r=probeLoadOverlay(root,layout);require(r["ok"],layout);
        const auto state=root+L"\\Plugins\\Client\\mock-state.ini";
        wchar_t current[64]{};GetPrivateProfileStringW(L"Mock",L"Layout",L"",current,64,state.c_str());
        require(W2U(current)==layout,"ACK after mocked official queued rebuild");
        const auto templatePath = root + L"\\Plugins\\Client\\Overlays\\" + current;
        const int expected = GetPrivateProfileIntW(L"General", L"Layers", -1, templatePath.c_str());
        require(GetPrivateProfileIntW(L"Mock", L"Layers", -2, state.c_str()) == expected, "all new layers rebuilt (no stale extent fixture)");
    }
    const auto global=root+L"\\Profiles\\Global";
    require(GetPrivateProfileIntW(L"OSD",L"EnableBgnd",-1,global.c_str())==1,"restore original shadow on off");
    require(GetPrivateProfileIntW(L"Framerate",L"Limit",-1,global.c_str())==120,"preserve FPS");
    require(GetPrivateProfileIntW(L"OSD",L"ZoomRatio",-1,global.c_str())==2,"preserve zoom");
    write(fspath::path(root)/L"mock-slow-editor","1");
    require(probeLoadOverlay(root,"YeManOBS-W-1.ovl")["ok"],"slow official rebuild waits for completion, no repeated Load");
    fspath::remove(fspath::path(root)/L"mock-slow-editor");
    const auto stalled = fspath::path(root) / L"mock-stall-editor";
    const auto mockState = (fspath::path(root) / L"Plugins/Client/mock-state.ini").wstring();
    const int updatesBeforeStall = GetPrivateProfileIntW(L"Mock", L"Updates", -1, mockState.c_str());
    write(stalled, "1");
    const auto loadStart = GetTickCount64();
    const auto timedOutLoad = probeLoadOverlay(root, "YeManOBS-W-1.ovl");
    const auto loadElapsed = GetTickCount64() - loadStart;
    fspath::remove(stalled);
    require(!timedOutLoad["ok"] && loadElapsed < 5000, "stalled layout rebuild returns bounded timeout instead of hanging");
    Sleep(1200);
    require(GetPrivateProfileIntW(L"Mock", L"Updates", -1, mockState.c_str()) == updatesBeforeStall + 1, "timed out load is never automatically resent");
    require(probePrepareOverlay(root, assets)["ok"] && probeLoadOverlay(root, "Empty.ovl")["ok"], "later switch recovers after load timeout without restarting host");
    write(fspath::path(root)/L"mock-fault-editor","1");
    require(!probeLoadOverlay(root,"YeManOBS-W-1.ovl")["ok"],"editor export exception isolated/rejected");
    fspath::remove(fspath::path(root)/L"mock-fault-editor");
    require(probeLoadOverlay(root,"YeManOBS-JJ-1.ovl")["ok"],"recover after rejected official export");
    require(GetPrivateProfileIntW(L"OSD",L"EnableBgnd",-1,global.c_str())==0,"custom overlay does not inherit black Global shadow");
    const auto path=fspath::path(root)/L"Plugins/Client/Overlays/YeManOBS-L-1.ovl";
    const auto old=sha256File(path.wstring());write(path,"[General]\nLayers=2\n[Layer0]\nText=broken\n");
    require(!probeLoadOverlay(root,"YeManOBS-L-1.ovl")["ok"],"reject incomplete template before load");
    write(path,old);
    require(probeLoadOverlay(root,"Empty.ovl")["ok"],"off after damaged template rejection");
    verifyProfileReload(root);
    RtssBridgeSearch search{root};EnumWindows(nativeRtssFindBridge,reinterpret_cast<LPARAM>(&search));
    DWORD pid=0;GetWindowThreadProcessId(search.window,&pid);
    HANDLE host=OpenProcess(SYNCHRONIZE,FALSE,pid);
    require(host&&WaitForSingleObject(host,0)==WAIT_TIMEOUT,"same RTSS host remains alive after 100 switches");
    if(host)CloseHandle(host);
    std::cout<<"RTSS_CROSS_PROCESS_SELFTEST_OK\n";
    return 0;
 }catch(const std::exception&e){std::cerr<<"FAIL "<<e.what()<<"\n";return 1;}
}
