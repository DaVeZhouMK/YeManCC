#define NOMINMAX
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <functional>
#include <string>
// The non-admin journal-storage selection replaces privileged ACL lookup only.
// Normal Win32 file reads, locks and all descriptor validation remain real.
static bool fixtureJournalAclPort=false;
static DWORD WINAPI fixtureRecoveryGetSecurityInfo(HANDLE h,SE_OBJECT_TYPE type,SECURITY_INFORMATION info,PSID* owner,PSID* group,PACL* dacl,PACL* sacl,PSECURITY_DESCRIPTOR* sd){
    if(!fixtureJournalAclPort)return ::GetSecurityInfo(h,type,info,owner,group,dacl,sacl,sd);
    return ConvertStringSecurityDescriptorToSecurityDescriptorW(L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)",SDDL_REVISION_1,sd,nullptr)?ERROR_SUCCESS:GetLastError();
}

static bool fixtureCreateAclPort=false,fixtureShortWrite=false,fixtureFlushFailure=false,fixturePublishFailure=false,fixtureCorruptPublication=false,fixtureChangeBeforePublish=false;
static HANDLE WINAPI fixtureRecoveryCreateFileW(LPCWSTR name,DWORD access,DWORD share,LPSECURITY_ATTRIBUTES attributes,DWORD creation,DWORD flags,HANDLE templateFile){
    auto h=::CreateFileW(name,access,share,fixtureCreateAclPort&&attributes?nullptr:attributes,creation,flags,templateFile);
    // Fresh authorization uses protected CreateNew; legacy data is disposable.
    // Keep the original source-change negative at that same preservation boundary.
    if(h!=INVALID_HANDLE_VALUE&&fixtureChangeBeforePublish&&creation==CREATE_NEW){
        std::wstring source=name;const auto marker=source.find(L".tmp-");
        if(marker!=std::wstring::npos){source.resize(marker);fixtureChangeBeforePublish=false;
            HANDLE original=::CreateFileW(source.c_str(),GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,TRUNCATE_EXISTING,0,nullptr);
            if(original!=INVALID_HANDLE_VALUE){const char raw[]="{concurrent-change";DWORD written;::WriteFile(original,raw,sizeof(raw)-1,&written,nullptr);CloseHandle(original);}
        }
    }return h;
}
static BOOL WINAPI fixtureRecoveryWriteFile(HANDLE h,LPCVOID data,DWORD bytes,LPDWORD count,LPOVERLAPPED overlap){if(fixtureShortWrite&&bytes){fixtureShortWrite=false;return ::WriteFile(h,data,bytes-1,count,overlap);}return ::WriteFile(h,data,bytes,count,overlap);}
static BOOL WINAPI fixtureRecoveryFlush(HANDLE h){if(fixtureFlushFailure){fixtureFlushFailure=false;SetLastError(ERROR_WRITE_FAULT);return FALSE;}return ::FlushFileBuffers(h);}
static BOOL WINAPI fixtureRecoveryCopy(LPCWSTR from,LPCWSTR to,BOOL failExists){auto ok=::CopyFileW(from,to,failExists);if(ok&&fixtureChangeBeforePublish){fixtureChangeBeforePublish=false;HANDLE h=::CreateFileW(from,GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,TRUNCATE_EXISTING,0,nullptr);if(h!=INVALID_HANDLE_VALUE){const char raw[]="{concurrent-change";DWORD n;::WriteFile(h,raw,sizeof(raw)-1,&n,nullptr);CloseHandle(h);}}return ok;}
static BOOL WINAPI fixtureRecoveryMove(LPCWSTR from,LPCWSTR to,DWORD flags){if(fixturePublishFailure){SetLastError(ERROR_ACCESS_DENIED);return FALSE;}auto ok=::MoveFileExW(from,to,flags);if(ok&&fixtureCorruptPublication){fixtureCorruptPublication=false;HANDLE h=::CreateFileW(to,GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,TRUNCATE_EXISTING,0,nullptr);if(h!=INVALID_HANDLE_VALUE){const char raw[]="{post-publish-corruption";DWORD n;::WriteFile(h,raw,sizeof(raw)-1,&n,nullptr);CloseHandle(h);}}return ok;}
static HANDLE WINAPI fixtureRecoveryCreateMutexW(LPSECURITY_ATTRIBUTES attributes,BOOL initial,LPCWSTR name){
    if(!fixtureJournalAclPort)return ::CreateMutexW(attributes,initial,name);
    const auto local=L"Local\\YMCC.RecoveryFixture."+std::to_wstring(GetCurrentProcessId());return ::CreateMutexW(nullptr,initial,local.c_str());
}
#define CreateMutexW fixtureRecoveryCreateMutexW
#define CreateFileW fixtureRecoveryCreateFileW
#define WriteFile fixtureRecoveryWriteFile
#define FlushFileBuffers fixtureRecoveryFlush
#define CopyFileW fixtureRecoveryCopy
#define MoveFileExW fixtureRecoveryMove
#define GetSecurityInfo fixtureRecoveryGetSecurityInfo
#include "update_install_recovery.h"
#undef CreateMutexW
#undef GetSecurityInfo
#undef CreateFileW
#undef WriteFile
#undef FlushFileBuffers
#undef CopyFileW
#undef MoveFileExW
#include <iostream>
#include <fstream>
#include <limits>
#include "production-admission.h"
using namespace ymcc::updaterecovery;
static int checks=0;
static void check(bool ok,const char* name){if(!ok)throw std::runtime_error(name);++checks;}

static int journalStorageStorm(const std::filesystem::path& root){
    std::filesystem::create_directories(root);fixtureJournalAclPort=true;
    Json rows=Json::array();
    const auto exe=(root/L"YeManCC.exe").wstring(),pc=(root/L"PowerControl").wstring();
    const Json good={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","config-storm"},{"phase","applying"},{"version","0.0.99"},{"sha256",std::string(64,'a')},{"exePath",utf8(exe)},{"powerControl",utf8(pc)}};
    auto put=[&](const std::filesystem::path& file,const std::string& raw){std::ofstream stream(file,std::ios::binary|std::ios::trunc);stream.write(raw.data(),static_cast<std::streamsize>(raw.size()));stream.close();if(!stream)throw std::runtime_error("fixture write failed");};
    auto test=[&](const std::string& name,const std::function<void(const std::filesystem::path&)>& body){const auto file=root/(std::to_wstring(rows.size())+L".json");try{body(file);rows.push_back({{"name",name},{"ok",true}});}catch(const std::exception& error){rows.push_back({{"name",name},{"ok",false},{"error",error.what()}});}};
    auto rejected=[&](const std::string& name,const std::string& raw){test(name,[&](const auto& file){put(file,raw);check(readAt(root.wstring(),file.wstring()).empty(),"invalid protected journal was consumed");check(!matches(readAt(root.wstring(),file.wstring()),exe,pc),"invalid protected journal matched authority");});};
    test("valid protected journal remains readable",[&](const auto& file){put(file,good.dump());auto j=readAt(root.wstring(),file.wstring());check(matches(j,exe,pc)&&authorizes(j,exe,pc,"0.0.99",std::string(64,'a')),"valid protected journal lost");});
    for(const auto& raw:std::vector<std::string>{""," ","{bad","null","[]","["+good.dump()+"]","true","42"})rejected("invalid root "+std::to_string(rows.size()),raw);
    for(const auto& pair:std::vector<std::pair<std::string,Json>>{{"schemaVersion",2},{"schemaVersion",true},{"schema","1"},{"schema",1.25},{"schema",true},{"schema",2},{"owner",Json::array()},{"operationId",std::string(129,'x')},{"operationId",std::string("safe\0other",10)},{"version","bad"},{"version","0.00.99"},{"sha256",std::string(64,'x')},{"phase","unknown"},{"phase",7},{"phase",Json::object()},{"exePath",7},{"exePath","relative.exe"},{"powerControl","relative"},{"authorizedAt","123"},{"authorizedAt",-1},{"helperPid",true},{"helperPid",4294967296ULL},{"helperCreation",1},{"helperImage",false},{"updatedAt",-1}}){auto bad=good;bad[pair.first]=pair.second;rejected("invalid field "+pair.first+" "+std::to_string(rows.size()),bad.dump());}
    for(const auto& key:std::vector<std::string>{"schema","owner","phase","operationId","sha256"}){auto raw=good.dump();raw.pop_back();raw+=",\""+key+"\":"+good.at(key).dump()+"}";rejected("decoded duplicate "+key,raw);}
    {auto raw=good.dump();raw.pop_back();raw+=",\"\\u0073chema\":1}";rejected("escaped duplicate schema",raw);}
    {auto raw=good.dump();raw.pop_back();raw+=",\"Schema\":1}";rejected("case conflicting schema",raw);}
    {auto raw=good.dump();raw.pop_back();raw+=",\"unknown\":{\"x\":1,\"x\":2}}";rejected("nested duplicate unknown field",raw);}
    rejected("oversize journal",std::string(65537,' '));
    {auto raw=good.dump();raw.pop_back();raw+=",\"unknown\":"+std::string(1000,'[')+"0"+std::string(1000,']')+"}";rejected("depth limited before recursive parse",raw);}
    test("utf8 BOM remains supported",[&](const auto& file){put(file,std::string("\xef\xbb\xbf",3)+good.dump());check(matches(readAt(root.wstring(),file.wstring()),exe,pc),"utf8 BOM rejected");});
    for(const bool be:{false,true})test(be?"utf16 BE journal":"utf16 LE journal",[&](const auto& file){const auto text=wide(good.dump());std::string raw=be?std::string("\xfe\xff",2):std::string("\xff\xfe",2);for(wchar_t c:text){raw+=static_cast<char>(be?c>>8:c&255);raw+=static_cast<char>(be?c&255:c>>8);}put(file,raw);check(matches(readAt(root.wstring(),file.wstring()),exe,pc),"legitimate UTF16 journal rejected");});
    rejected("invalid utf8",std::string("{\"bad\":\"\xff\"}",11));
    test("unknown fields survive consumer read",[&](const auto& file){auto value=good;value["futureExtra"]={{"value",42}};put(file,value.dump());check(readAt(root.wstring(),file.wstring()).at("futureExtra")==value.at("futureExtra"),"unknown valid field lost");});
    test("lock release permits retry",[&](const auto& file){put(file,good.dump());HANDLE h=CreateFileW(file.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);check(h!=INVALID_HANDLE_VALUE,"fixture lock failed");auto blocked=readAt(root.wstring(),file.wstring());CloseHandle(h);check(blocked.empty(),"locked journal consumed");check(matches(readAt(root.wstring(),file.wstring()),exe,pc),"released journal permanently stuck");});
    test("directory is not journal",[&](const auto& file){std::filesystem::create_directory(file);check(readAt(root.wstring(),file.wstring()).empty(),"directory consumed");});
    test("repeated corruption does not poison repaired source",[&](const auto& file){for(unsigned i=0;i<8;++i){put(file,"{");check(readAt(root.wstring(),file.wstring()).empty(),"damage retained authority");put(file,good.dump());check(matches(readAt(root.wstring(),file.wstring()),exe,pc),"fixed source not re-read");}});

    fixtureCreateAclPort=true;
    auto readRaw=[](const std::filesystem::path& file){std::ifstream stream(file,std::ios::binary);return std::string(std::istreambuf_iterator<char>(stream),{});};
    auto writerCase=[&](const std::string& name,const std::function<void(const std::filesystem::path&,const std::wstring&,const std::wstring&,const std::wstring&)>& body){test(name,[&](const auto& file){const auto dir=file.parent_path()/file.stem();std::filesystem::create_directories(dir);const auto targetExe=(dir/L"YeManCC.exe").wstring(),targetPc=(dir/L"PowerControl").wstring(),target=pathFor(dir.wstring(),targetExe);body(dir,targetExe,targetPc,target);});};
    auto writeGood=[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){auto j=good;j["exePath"]=utf8(targetExe);j["powerControl"]=utf8(targetPc);j["phase"]="committed";j["extra"]={{"preserve",42}};put(target,j.dump());return j;};
    writerCase("missing journal creates confirmed authority",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){auto path=writeAt(dir.wstring(),targetExe,targetPc,"new-operation","0.0.99",std::string(64,'a'));check(path==target&&matches(readAt(dir.wstring(),path),targetExe,targetPc),"new writer failed");});
    writerCase("new helper ignores occupied legacy script",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){
        const auto legacy=dir/L"LocalAppData"/L"update.ps1";std::filesystem::create_directories(legacy);
        put(legacy/L"legacy.txt","keep this file");
        std::ofstream oldWriter(legacy,std::ios::binary);check(!oldWriter.good(),"legacy fixed path unexpectedly writable");
        const auto journal=writeAt(dir.wstring(),targetExe,targetPc,"next-operation","0.0.99",std::string(64,'a'));
        const auto helper=helperPathFor(journal),next=helperPathFor(journal);
        check(helper!=next&&std::filesystem::path(helper).parent_path()==dir,"helper paths are not independent and journal scoped");
        check(writeProtectedFile(helper,"# first")&&writeProtectedFile(next,"# second"),"new helper could not be published");
        check(!writeProtectedFile(helper,"# overwrite")&&readRaw(helper)=="# first"&&readRaw(next)=="# second","helper create unexpectedly clobbered an existing file");
        check(journal==target&&readRaw(legacy/L"legacy.txt")=="keep this file","legacy cache or installation authority unexpectedly changed");
    });
    writerCase("valid old journal cannot constrain fresh authority",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){writeGood(dir,targetExe,targetPc,target);writeAt(dir.wstring(),targetExe,targetPc,"next-operation","0.0.99",std::string(64,'b'));auto next=readAt(dir.wstring(),target);check(next.at("operationId")=="next-operation"&&!next.contains("extra"),"historical fields constrained fresh authorization");unsigned backups=0;for(const auto& file:std::filesystem::directory_iterator(dir))if(file.path().filename().wstring().find(L".ymcc-before-")!=std::wstring::npos)++backups;check(backups==0,"legacy preimage backup became mandatory again");});
    writerCase("applying crash keeps negative rollback fact across authorized successor",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){
        auto old=writeGood(dir,targetExe,targetPc,target);old["phase"]="applying";put(target,old.dump());
        writeAt(dir.wstring(),targetExe,targetPc,"same-version-replay","0.0.99",std::string(64,'a'));
        auto next=readAt(dir.wstring(),target);check(next.value("rollbackBaselineUnverified",false)&&!next.contains("extra"),"applying crash lost baseline fact");
        writeAt(dir.wstring(),targetExe,targetPc,"newer-replay","0.0.100",std::string(64,'b'));
        next=readAt(dir.wstring(),target);check(next.value("rollbackBaselineUnverified",false)&&next.at("version")=="0.0.100","authorization-only replay crash lost baseline fact");
    });
    writerCase("known clean rollback remains eligible for relaunch on retry",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){
        auto old=writeGood(dir,targetExe,targetPc,target);old["phase"]="repair-required";put(target,old.dump());
        writeAt(dir.wstring(),targetExe,targetPc,"legacy-replay","0.0.99",std::string(64,'a'));
        check(readAt(dir.wstring(),target).value("rollbackBaselineUnverified",false),"legacy rollback was treated as proven");
        old["rollbackBaselineUnverified"]=false;put(target,old.dump());
        writeAt(dir.wstring(),targetExe,targetPc,"clean-replay","0.0.99",std::string(64,'a'));
        check(!readAt(dir.wstring(),target).contains("rollbackBaselineUnverified"),"known clean rollback poisoned fresh authority");
    });
    writerCase("ordinary undo authority survives authorized retry but not a committed generation",[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){
        const auto id=std::string(32,'a');auto old=writeGood(dir,targetExe,targetPc,target);
        old["phase"]="applying";old["ordinaryUndoId"]=id;put(target,old.dump());
        writeAt(dir.wstring(),targetExe,targetPc,"ordinary-retry","0.0.99",std::string(64,'b'));
        auto next=readAt(dir.wstring(),target);check(next.at("ordinaryUndoId")==id&&next.value("rollbackBaselineUnverified",false),"fresh authority lost the interrupted tape");
        writeAt(dir.wstring(),targetExe,targetPc,"ordinary-successor","0.0.100",std::string(64,'c'));
        check(readAt(dir.wstring(),target).at("ordinaryUndoId")==id,"second authority lost the interrupted tape");
        old["phase"]="committed";check(!journalValid(old),"committed generation claimed uncommitted undo authority");
        old.erase("ordinaryUndoId");old["repairPending"]=true;put(target,old.dump());
        check(authorizes(readAt(dir.wstring(),target),targetExe,targetPc,"0.0.99",std::string(64,'a')),"committed repair lost same-version admission");
        writeAt(dir.wstring(),targetExe,targetPc,"ordinary-committed-repair","0.0.99",std::string(64,'a'));
        check(!readAt(dir.wstring(),target).contains("ordinaryUndoId"),"committed repair reused aborted undo authority");
    });
    for(const auto& id:std::vector<Json>{42,std::string(31,'a'),std::string(32,'A'),"../../foreign"}){
        auto old=good;old["ordinaryUndoId"]=id;rejected("invalid ordinary undo ID "+std::to_string(rows.size()),old.dump());
    }
    for(const auto& kind:{"damaged","future","directory","foreign"})writerCase(std::string("writer replaces disposable legacy ")+kind,[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){if(std::string(kind)=="directory")std::filesystem::create_directory(target);else{auto old=writeGood(dir,targetExe,targetPc,target);if(std::string(kind)=="damaged")put(target,"{broken");else{if(std::string(kind)=="future")old["schema"]=2;else old["operationId"]=42;put(target,old.dump());}}writeAt(dir.wstring(),targetExe,targetPc,"fresh-authorized","0.0.99",std::string(64,'a'));auto next=readAt(dir.wstring(),target);check(matches(next,targetExe,targetPc)&&next.at("operationId")=="fresh-authorized","legacy data blocked new trusted installation");});
    for(const auto& kind:{"short-write","flush","publish","readback","source-change"})writerCase(std::string("writer fault ")+kind,[&](const auto& dir,const auto& targetExe,const auto& targetPc,const auto& target){writeGood(dir,targetExe,targetPc,target);const auto before=readRaw(target);auto k=std::string(kind);fixtureShortWrite=k=="short-write";fixtureFlushFailure=k=="flush";fixturePublishFailure=k=="publish";fixtureCorruptPublication=k=="readback";fixtureChangeBeforePublish=k=="source-change";bool refused=false;try{writeAt(dir.wstring(),targetExe,targetPc,"new-operation","0.0.99",std::string(64,'a'));}catch(...){refused=true;}fixtureShortWrite=fixtureFlushFailure=fixturePublishFailure=fixtureCorruptPublication=fixtureChangeBeforePublish=false;check(refused,"writer fault reported success");if(k!="readback"&&k!="source-change")check(readRaw(target)==before,"failed save changed known original");else check(readRaw(target).starts_with("{"),"failed save lost divergent bytes");writeGood(dir,targetExe,targetPc,target);writeAt(dir.wstring(),targetExe,targetPc,"retry","0.0.99",std::string(64,'a'));check(readAt(dir.wstring(),target).at("operationId")=="retry","retry after fault did not recover");});
    unsigned failed=0;for(const auto& row:rows)if(!row.at("ok").get<bool>())++failed;
    std::ofstream(root/L"journal-storage.json")<<Json{{"caseCount",rows.size()},{"failed",failed},{"cases",rows},{"scope","actual native readAt/matches/authorizes; owned Win32 files and locks real; privileged ACL lookup explicit inert port"}}.dump(2);
    std::cout<<Json{{"status",failed?"FAIL":"PASS"},{"cases",rows.size()},{"failed",failed}}.dump()<<"\n";
    return failed?1:0;
}

static int launchRelease(const std::filesystem::path& root) {
    std::filesystem::create_directories(root);
    fixtureJournalAclPort = fixtureCreateAclPort = true;
    wchar_t image[32768]{};
    check(GetModuleFileNameW(nullptr, image, 32768) != 0, "fixture image");
    const std::wstring exe(image), pc = (root / L"PowerControl").wstring();
    const std::string sha(64, 'a');
    const auto path = writeAt(root.wstring(), exe, pc, "failed-launch", "0.0.46", sha);
    auto original = readAt(root.wstring(), path);
    check(live(original), "live launching process blocks retries before release");
    original["ordinaryUndoId"] = std::string(32, 'b');
    original["rollbackBaselineUnverified"] = true;
    const auto put = [&](const Json& value) {
        std::ofstream file(std::filesystem::path(path), std::ios::binary | std::ios::trunc);
        file << value.dump();
        check(static_cast<bool>(file), "seed journal state");
    };
    put(original);
    const auto release = [&](const std::string& id) { return releaseUnclaimedLauncherAt(root.wstring(), exe, pc, id); };
    auto waiting = original;
    waiting["authorizedAt"] = now() - 16000;
    put(waiting);
    bool concurrentDenied = false;
    try { writeAt(root.wstring(), exe, pc, "concurrent", "0.0.47", sha); }
    catch (const std::runtime_error& e) { concurrentDenied = std::string(e.what()) == "UPDATE_RECOVERY_INSTALLER_ACTIVE"; }
    check(concurrentDenied && readAt(root.wstring(), path) == waiting, "slow launcher cannot have its journal replaced");
    waiting["authorizedAt"] = now() - ymcc::update_helper::launcherLeaseMs;
    put(waiting);
    writeAt(root.wstring(), exe, pc, "expired-retry", "0.0.47", sha);
    check(readAt(root.wstring(), path)["operationId"] == "expired-retry", "expired unclaimed launcher cannot block fresh authorization");
    put(original);
    check(!release("foreign") && readAt(root.wstring(), path) == original, "wrong operation cannot release");
    auto changed = original;
    changed["launcherCreation"] = "1";
    put(changed);
    check(!release("failed-launch") && readAt(root.wstring(), path) == changed, "reused PID cannot release");
    changed = original;
    changed["phase"] = "preparing";
    changed["helperPid"] = 123;
    put(changed);
    check(!release("failed-launch") && readAt(root.wstring(), path) == changed, "claimed journal cannot release");
    put(original);
    fixturePublishFailure = true;
    check(!release("failed-launch") && readAt(root.wstring(), path) == original, "failed publish preserves authorization");
    fixturePublishFailure = false;
    check(release("failed-launch"), "known pre-claim failure releases launcher");
    auto expected = original;
    expected.erase("launcherPid");
    expected.erase("launcherCreation");
    expected.erase("launcherImage");
    const auto released = readAt(root.wstring(), path);
    check(released == expected && !live(released) && authorizes(released, exe, pc, "0.0.46", sha), "same-version permission and undo facts survive");
    check(!release("failed-launch") && readAt(root.wstring(), path) == expected, "duplicate release preserves record");
    writeAt(root.wstring(), exe, pc, "immediate-retry", "0.0.46", sha);
    const auto retry = readAt(root.wstring(), path);
    check(retry.value("operationId", std::string{}) == "immediate-retry" && live(retry) &&
        retry["ordinaryUndoId"] == original["ordinaryUndoId"] && retry["rollbackBaselineUnverified"] == true,
        "protections survive immediate retry without waiting for grace period");
    auto pending = expected;
    pending.erase("ordinaryUndoId");
    pending.erase("rollbackBaselineUnverified");
    pending["phase"] = "committed";
    pending["repairPending"] = true;
    put(pending);
    const std::string successorSha(64, 'c');
    writeAt(root.wstring(), exe, pc, "successor", "0.0.47", successorSha);
    check(live(readAt(root.wstring(), path)), "live successor still owns authorization");
    const auto current = readAt(root.wstring(), path);
    check(readForInstallAt(root.wstring(), exe, pc) == current, "live launcher hides the prior repair");
    auto orphan = current;
    orphan["launcherCreation"] = "1";
    put(orphan);
    check(committedRepairPending(readForInstallAt(root.wstring(), exe, pc)), "orphaned successor exposes the prior repair on restart");
    orphan["priorCommittedRepair"]["sha256"] = "invalid";
    put(orphan);
    check(readForInstallAt(root.wstring(), exe, pc) == orphan, "invalid prior hash does not become repair authority");
    auto claimed = current;
    claimed["phase"] = "preparing";
    claimed["helperPid"] = 123;
    put(claimed);
    check(!release("successor") && readForInstallAt(root.wstring(), exe, pc) == claimed,
        "claimed successor cannot restore or expose the prior repair");
    auto rolledBack = claimed;
    rolledBack["phase"] = "repair-required";
    rolledBack["helperPid"] = current["launcherPid"];
    rolledBack["helperCreation"] = current["launcherCreation"];
    rolledBack["helperImage"] = current["launcherImage"];
    rolledBack["rollbackBaselineUnverified"] = false;
    put(rolledBack);
    check(readForInstallAt(root.wstring(), exe, pc) == rolledBack,
        "a clean rollback does not expose the prior repair before helper exit");
    rolledBack["helperCreation"] = "1";
    rolledBack["ordinaryUndoId"] = std::string(32, 'd');
    put(rolledBack);
    check(readForInstallAt(root.wstring(), exe, pc) == rolledBack,
        "a surviving undo record prevents projection of the prior repair");
    rolledBack.erase("ordinaryUndoId");
    rolledBack["rollbackBaselineUnverified"] = true;
    put(rolledBack);
    check(readForInstallAt(root.wstring(), exe, pc) == rolledBack,
        "an unverified baseline preserves the successor repair");
    rolledBack["rollbackBaselineUnverified"] = false;
    put(rolledBack);
    check(readBoundJournalAt(root.wstring(), exe, pc) == rolledBack &&
        authorizes(readForInstallAt(root.wstring(), exe, pc), exe, pc, "0.0.46", sha),
        "launcher still sees the terminal successor but the app sees the prior repair");
    put(current);
    check(release("successor"), "known successor preclaim failure releases launcher");
    const auto restored = readAt(root.wstring(), path);
    check(committedRepairPending(restored) && restored["operationId"] == pending["operationId"] &&
        authorizes(restored, exe, pc, "0.0.46", sha) && !authorizes(restored, exe, pc, "0.0.47", successorSha),
        "successor launch failure restores only the prior committed pending repair");
    std::cout << "LAUNCH_RELEASE_PASS checks=" << checks << '\n';
    return 0;
}

int wmain(int argc,wchar_t** argv){try{
    if(argc>2&&std::wstring(argv[2])==L"--launch-release")return launchRelease(argv[1]);
    if(argc>2&&std::wstring(argv[2])==L"--journal-config")return journalStorageStorm(argv[1]);
    wchar_t image[32768]{};GetModuleFileNameW(nullptr,image,32768);
    Json j={{"schema",1},{"owner","YMCC.FullInstall"},{"operationId","owned"},{"phase","applying"},{"version","0.0.36"},{"sha256",std::string(64,'a')},{"exePath",utf8(image)},{"powerControl","D:\\fixture\\PowerControl"}};
    const std::wstring pc=L"D:\\fixture\\PowerControl";
    check(authorizes(j,image,pc,"0.0.36",std::string(64,'A')),"matching unfinished transaction");
    check(!authorizes(j,image,pc,"0.0.37",std::string(64,'a')),"version bound");
    check(!authorizes(j,image,pc,"0.0.36",std::string(64,'b')),"sha bound");
    check(!authorizes(j,L"D:\\other\\YeManCC.exe",pc,"0.0.36",std::string(64,'a')),"exe bound");
    check(!authorizes(j,image,L"D:\\other\\PowerControl","0.0.36",std::string(64,'a')),"PowerControl authority bound");
    for(const auto& phase:{"committed","rolled-back","failed","", "started"}){j["phase"]=phase;check(!authorizes(j,image,pc,"0.0.36",std::string(64,'a')),"terminal phase rejected");}
    j["phase"]="repair-required";check(authorizes(j,image,pc,"0.0.36",std::string(64,'a')),"failed repair retains authorization");
    j["phase"]=42;check(!unfinished(j),"malformed phase bounded");j["phase"]="applying";
    FILETIME c{},e{},k{},u{};GetProcessTimes(GetCurrentProcess(),&c,&e,&k,&u);
    j["helperPid"]=GetCurrentProcessId();j["helperCreation"]=std::to_string(filetime(c));j["helperImage"]=utf8(image);
    check(live(j),"live helper real process");j["helperCreation"]="0";check(!live(j),"reused pid rejected");
    j["helperCreation"]=std::to_string(filetime(c));j["helperImage"]="D:\\unrelated.exe";check(!live(j),"wrong image rejected");
    j.erase("helperPid");j["phase"]="authorized";j["authorizedAt"]=now();j["launcherPid"]=GetCurrentProcessId();j["launcherCreation"]=std::to_string(filetime(c));j["launcherImage"]=utf8(image);
    check(live(j),"bounded launch gap");
    j["authorizedAt"]=now()-16000;check(live(j),"slow helper launch retains exclusive authorization");
    j["authorizedAt"]=now()-ymcc::update_helper::ownershipWaitMs;check(live(j),"lease covers the entire ownership wait");
    j["authorizedAt"]=now()-ymcc::update_helper::launcherLeaseMs;check(!live(j),"launch gap expires");
    j["authorizedAt"]=now()+60000;check(!live(j),"future timestamp cannot freeze");
    for(const wchar_t* sddl:{L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)",L"O:BAG:BAD:(A;;FA;;;SY)(A;;FA;;;BA)",L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;BU)",L"O:BAG:BAD:P(D;;FA;;;BU)(A;;FA;;;SY)(A;;FA;;;BA)",L"O:BAG:BAD:P(A;;FA;;;BA)"}){
        PSECURITY_DESCRIPTOR sd=nullptr;check(ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl,SDDL_REVISION_1,&sd,nullptr)!=0,"parse actual OS descriptor");
        bool expect=std::wstring(sddl)==L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)";check(protectedDescriptor(sd)==expect,"actual OS descriptor admission");LocalFree(sd);
    }
    if(argc>1){std::filesystem::path root=argv[1];std::filesystem::create_directories(root);auto path=root/L"forged.json";std::ofstream(path)<<j.dump();check(readAt(root.wstring(),path.wstring()).empty(),"real writable file never authorizes recovery");}
    auto rejected=[](const std::string& v,const std::string& sha,bool background=false){try{requireInstallableUpdateVersion(v,sha,background);return false;}catch(...){return true;}};
    fixtureJournal=Json::object();check(!rejected("0.0.37",std::string(64,'a')),"ordinary newer version admitted");
    check(rejected("0.0.36",std::string(64,'a')),"ordinary equal version rejected");
    j["phase"]="repair-required";j.erase("helperPid");fixtureJournal=j;
    check(!rejected("0.0.36",std::string(64,'a')),"production guard admits authorized same-version repair");
    check(rejected("0.0.35",std::string(64,'a')),"production guard rejects downgrade");
    check(rejected("0.0.36",std::string(64,'a'),true),"background never repairs equal version");
    check(rejected("0.0.36",std::string(64,'b')),"production guard rejects wrong package");
    fixtureJournal["phase"]="committed";check(rejected("0.0.36",std::string(64,'a')),"committed journal cannot authorize reinstallation");
    fixtureJournal["repairPending"]=true;
    check(!rejected("0.0.36",std::string(64,'a')),"committed pending repair admits exact package");
    check(rejected("0.0.36",std::string(64,'a'),true),"committed pending repair never auto-installs");
    check(rejected("0.0.36",std::string(64,'b')),"committed pending repair keeps the hash boundary");
    check(rejected("0.0.35",std::string(64,'a')),"committed pending repair cannot downgrade");
    check(!rejected("0.0.37",std::string(64,'b')),"committed pending repair permits a clean successor");
    check(!authorizes(fixtureJournal,image,L"D:\\other\\PowerControl","0.0.36",std::string(64,'a')),"committed pending repair is bound to the installation");
    fixtureJournal["repairPending"]="true";
    check(!journalValid(fixtureJournal)&&rejected("0.0.36",std::string(64,'a')),"text cannot authorize committed repair");
    fixtureJournal=j;fixtureJournal["helperPid"]=GetCurrentProcessId();fixtureJournal["helperCreation"]=std::to_string(filetime(c));fixtureJournal["helperImage"]=utf8(image);
    check(rejected("0.0.37",std::string(64,'a')),"live helper blocks competing successor");
    std::cout<<"{\"status\":\"PASS\",\"checks\":"<<checks<<",\"scope\":\"production policy, OS security descriptors and owned process identity; elevated writer untested\"}\n";
    return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}}
