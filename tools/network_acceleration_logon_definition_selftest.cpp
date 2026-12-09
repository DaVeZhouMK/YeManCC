#include "../native/network_acceleration_task_scheduler.h"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

using namespace ymcc::networklogon;
static std::wstring readTemplate(const wchar_t* path) {
    std::ifstream file(std::filesystem::path(path),std::ios::binary);
    const std::string data((std::istreambuf_iterator<char>(file)),{});
    if(data.size()<4||data.size()>65536||data.size()%2||
       static_cast<unsigned char>(data[0])!=0xff||static_cast<unsigned char>(data[1])!=0xfe)
        throw std::runtime_error("expected exact UTF-16LE shipped task template");
    std::wstring xml;
    for(std::size_t i=2;i<data.size();i+=2)xml.push_back(static_cast<wchar_t>(
        static_cast<unsigned char>(data[i])|(static_cast<unsigned char>(data[i+1])<<8)));
    return xml;
}
static std::wstring replaceOne(std::wstring xml,std::wstring_view from,std::wstring_view to) {
    const auto pos=xml.find(from);
    if(pos==xml.npos||xml.find(from,pos+from.size())!=xml.npos)throw std::runtime_error("template anchor changed");
    xml.replace(pos,from.size(),to);
    return xml;
}
// Controlled storage effects, not Scheduler mutation.
struct TransactionModel {
    enum class State{Missing,Original,Candidate,Foreign};
    State login=State::Original,companion=State::Missing;
    std::string effects;
    bool ready=true,backupOk=true,freezeAfterCreate=false,failAfterCreate=false,failAfterReplace=false;
    bool freezeAfterRestore=false,ambiguousDelete=false,foreignAfterBackup=false,freezeAfterBackup=false;
    bool foreignAfterCreate=false,foreignAfterReplace=false;
    bool current()const{return ready;}
    bool originalLogin()const{return login==State::Original;}
    bool candidateLogin()const{return login==State::Candidate;}
    bool companionMissing()const{return companion==State::Missing;}
    bool candidateCompanion()const{return companion==State::Candidate;}
    bool backup(){effects+='B';if(foreignAfterBackup)login=State::Foreign;ready=!freezeAfterBackup;return backupOk;}
    bool createCompanion(){effects+='C';companion=foreignAfterCreate?State::Foreign:State::Candidate;ready=!freezeAfterCreate;return !failAfterCreate;}
    bool replaceLogin(){effects+='L';login=foreignAfterReplace?State::Foreign:State::Candidate;return !failAfterReplace;}
    bool restoreLogin(){effects+='R';login=State::Original;ready=!freezeAfterRestore;return true;}
    bool deleteCompanion(){effects+='D';if(!ambiguousDelete)companion=State::Missing;return true;}
};
template<class Check> void testPairTransaction(Check& check){
    using State=TransactionModel::State;
    using Status=PairMigration;
    {
        TransactionModel m;
        check(commitNetworkPair(m)==Status::Complete&&m.effects=="BCL", "backup, companion, then login");
        check(rollbackNetworkPair(m)==Status::Complete&&m.effects=="BCLRD","restore login before companion delete");
        check(rollbackNetworkPair(m)==Status::Complete&&m.effects=="BCLRD","already restored makes no mutation");
    }
    {TransactionModel m;m.backupOk=false;
     check(commitNetworkPair(m)==Status::BackupFailed&&m.effects=="B", "backup failure submits nothing");}
    {TransactionModel m;m.freezeAfterBackup=true;
     check(commitNetworkPair(m)==Status::Retired&&m.effects=="B", "power revoke during durable backup prevents registration");}
    {TransactionModel m;m.foreignAfterCreate=true;
     check(commitNetworkPair(m)==Status::CompanionUnconfirmed&&m.effects=="BC", "successful create without exact readback cannot edit login");}
    {TransactionModel m;m.foreignAfterReplace=true;
     check(commitNetworkPair(m)==Status::LoginUnconfirmed&&m.effects=="BCL", "successful replacement without exact readback cannot claim complete");}
    {TransactionModel m;m.foreignAfterBackup=true;
     check(commitNetworkPair(m)==Status::Changed&&m.effects=="B", "edit during backup prevents registration");}
    {TransactionModel m;m.companion=State::Foreign;
     check(commitNetworkPair(m)==Status::Changed&&m.effects.empty(), "foreign companion blocks migration");}
    {TransactionModel m;m.freezeAfterCreate=true;
     check(commitNetworkPair(m)==Status::CompanionCreatedRetired&&m.effects=="BC"&&m.originalLogin(),"revoke after create leaves login unchanged");
     m.ready=true;check(rollbackNetworkPair(m)==Status::Complete&&m.effects=="BCD","explicit partial rollback only deletes companion");}
    {TransactionModel m;m.failAfterCreate=true;
     check(commitNetworkPair(m)==Status::CompanionSubmissionFailed&&m.effects=="BC", "ambiguous creation never retries or edits login");}
    {TransactionModel m;m.failAfterReplace=true;
     check(commitNetworkPair(m)==Status::LoginSubmissionFailed&&m.effects=="BCL", "ambiguous login submission is terminal despite actual edit");}
    {TransactionModel m;m.login=State::Candidate;m.companion=State::Foreign;
     check(rollbackNetworkPair(m)==Status::Changed&&m.effects.empty(), "foreign companion blocks rollback");}
    {TransactionModel m;m.login=State::Candidate;m.companion=State::Candidate;m.freezeAfterRestore=true;
     check(rollbackNetworkPair(m)==Status::LoginRestoredRetired&&m.effects=="R", "revoke after restore prevents delete");}
    {TransactionModel m;m.login=State::Candidate;
     check(rollbackNetworkPair(m)==Status::Complete&&m.effects=="R", "exact login can be restored when companion is already absent");}
    {TransactionModel m;m.companion=State::Candidate;m.ambiguousDelete=true;
     check(rollbackNetworkPair(m)==Status::CompanionDeleteUnconfirmed&&m.effects=="D", "unconfirmed delete reports remaining companion");}
}
static ymcc::sleeppower::SharedPowerV1 power;
static int readPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes){
    if(bytes!=sizeof(*out))return 0;
    *out=power;return 1;
}
template<class Check> void testMigrationPermit(ITaskService& service,Check& check) {
    using namespace ymcc::sleeppower;
    power.generation=1;power.suspendSerial=1;power.publicationRevision=2;power.flags=kKnown|kHardwareAllowed;
    const auto original=power;
    RevocationMirrors mirrors;
    auto registration=mirrors.observe(&readPower,original);
    NetworkPairPermit permit(&readPower,original,registration);
    check(registration&&permit.current(),"migration accepts exact original Native permit");
    ++power.publicationRevision;
    check(!permit.current(),"ordinary new publication retires a not-yet-submitted mutation");
    power=original;
    check(!permit.current(),"retired permit cannot use a later matching snapshot");
    static bool ownerLive=true;
    ownerLive=true;
    NetworkPairPermit closing(&readPower,original,registration,[]() noexcept {return ownerLive;});
    check(closing.current(),"open Native maintenance owner admits exact publication");
    ownerLive=false;
    check(!closing.current(),"owner exit retires maintenance before scheduler submission");
    ownerLive=true;
    check(!closing.current(),"owner availability cannot revive the retired maintenance request");
    check(std::string_view(pairMigrationLabel(PairMigration::CompanionCreatedRetired))=="companion-created-retired"&&
          std::string_view(pairMigrationLabel(PairMigration::LoginRestoredRetired))=="login-restored-retired",
        "receipts distinguish the partial scheduler submissions on each direction");
    NetworkPairPermit revoked(&readPower,original,registration);
    mirrors.revoke();
    check(!revoked.current(),"sticky revoke denies identical publication");
    std::mutex ownerTaskMutex;
    const auto fixedSandbox=std::filesystem::current_path();
    check(migrateNetworkPairAt(service,0,revoked,fixedSandbox,ownerTaskMutex)==PairMigration::Retired&&
        rollbackNetworkPairAt(service,0,revoked,fixedSandbox,ownerTaskMutex)==PairMigration::Retired,
        "actual COM entry bodies stop before any task read or mutation on revoked permit");
    check(migrateNetworkPairAt(service,2,revoked,fixedSandbox,ownerTaskMutex)==PairMigration::Unavailable,
        "unconfigured slot cannot reach real scheduler adapter");
}
int wmain(int argc,wchar_t** argv) {
    if(argc!=2)return 2;
    if(FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED)))return 3;
    struct Uninitialize {~Uninitialize(){CoUninitialize();}} apartment;
    ComPtr<ITaskService> service;
    const VARIANT empty{};
    if(FAILED(CoCreateInstance(CLSID_TaskScheduler,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&service)))||!service||
       FAILED(service->Connect(empty,empty,empty,empty)))return 4;
    unsigned checks=0,failures=0;
    auto check=[&](bool ok,const char* what){++checks;if(!ok){++failures;std::fprintf(stderr,"FAIL %s\n",what);}};
    using pairadapter::companionSecurityMatches;
    check(companionSecurityMatches(pairadapter::companionSecurity)&&
        companionSecurityMatches(L"O:BAG:BAD:P(A;;FA;;;BA)(A;;FA;;;SY)"),"privileged companion retains equivalent ACL under ACE reorder");
    check(!companionSecurityMatches(L"O:BAG:BAD:P(A;;FA;;;BA)(A;;FA;;;BA)"),"duplicate admin cannot replace SYSTEM ACE");
    check(!companionSecurityMatches(L"O:BAG:BAD:P(A;;FA;;;BA)(A;;FA;;;SY)(A;;FR;;;BU)"),"companion refuses additional ACE even if read-only");
    check(!companionSecurityMatches(L"O:BAG:SYD:P(A;;FA;;;BA)(A;;FA;;;SY)"),"companion group identity must match the reserved definition");
    testPairTransaction(check);
    testMigrationPermit(*service.Get(),check);
    try {
        const auto source=readTemplate(argv[1]);
        const auto load=[&](const std::wstring& xml) {
            ComPtr<ITaskDefinition> definition;
            Text data{SysAllocStringLen(xml.data(),static_cast<UINT>(xml.size()))};
            const auto made=service->NewTask(0,&definition);
            const auto read=SUCCEEDED(made)&&definition&&data.value?definition->put_XmlText(data.value):E_FAIL;
            if(FAILED(read)){std::fprintf(stderr,"Task XML parse: %08lx\n",static_cast<unsigned long>(read));
                throw std::runtime_error("detached task definition unavailable");}
            return definition;
        };
        ComPtr<ITaskFolder> root;
        Text rootPath{SysAllocString(L"\\")};
        if(!rootPath.value||FAILED(service->GetFolder(rootPath.value,&root))||!root)return 8;
        check(slots[0].cliArguments==std::wstring_view(L"--start-service")&&
            slots[1].cliArguments==std::wstring_view(L""),"V15 preference and exact CLI arguments");
        for(unsigned slot=0;slot<slots.size();++slot)for(bool enabled:{true,false}) {
            auto xml=source;
            if(slot==0){
                xml=replaceOne(xml,L"</Command>",L"</Command><Arguments>--start-service</Arguments>");
                xml=replaceOne(xml,L"</LogonTrigger>",L"<Delay>PT11S</Delay></LogonTrigger>");
            }
            if(!enabled)xml=replaceOne(xml,L"    <Enabled>true</Enabled>\r\n    <Hidden>",L"    <Enabled>false</Enabled>\r\n    <Hidden>");
            auto d=load(xml);
            TaskAction old;
            if(FAILED(validate(*d.Get(),slot,Action::Legacy,&old)))throw std::runtime_error("legacy slot was not recognized");
            check(FAILED(validate(*d.Get(),slot^1u,Action::Legacy)),"cannot borrow the other legacy slot");
            Text before,image,args,cwd,untouched;
            if(FAILED(d->get_XmlText(&before.value))||FAILED(old.exec->get_Path(&image.value))||
               FAILED(old.exec->get_Arguments(&args.value))||FAILED(old.exec->get_WorkingDirectory(&cwd.value)))
                throw std::runtime_error("legacy COM fields unavailable");
            PairDefinitions pair;
            if(!prepareNetworkPairDefinitions(*service.Get(),*d.Get(),slot,enabled?VARIANT_TRUE:VARIANT_FALSE,pair))
                throw std::runtime_error("cannot prepare paired definitions");
            const auto prefix=L"YMCC-ValidateOnly-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(slot)+
                (enabled?L"-Enabled":L"-Disabled");
            Text probeLogin{SysAllocString((prefix+L"-Login").c_str())},probeCompanion{SysAllocString((prefix+L"-Demand").c_str())};
            const auto missing=[&](BSTR name){ComPtr<IRegisteredTask> task;return name&&ymcc::boottask::rtssSchedulerMissing(root->GetTask(name,&task));};
            const bool beforeMissing=missing(probeLogin.value)&&missing(probeCompanion.value);
            const auto hr=beforeMissing?validateNetworkPairXml(*root.Get(),pair,probeLogin.value,probeCompanion.value):E_UNEXPECTED;
            std::printf("validate-only slot=%u enabled=%u hresult=%08lx\n",slot,enabled?1u:0u,static_cast<unsigned long>(hr));
            check(beforeMissing&&hr==S_OK&&missing(probeLogin.value)&&missing(probeCompanion.value),"real scheduler validates candidate XML without making either name exist");
            ComPtr<ITaskSettings> companionSettings;
            VARIANT_BOOL companionEnabled=VARIANT_FALSE;
            check(SUCCEEDED(pair.companion->get_Settings(&companionSettings))&&companionSettings&&
                SUCCEEDED(companionSettings->get_Enabled(&companionEnabled))&&companionEnabled==VARIANT_TRUE,
                "companion enabled is independent of the user login preference");
            NetworkPairBackupView backup{slots[slot].name,slots[slot].demandName,before.view(),pairadapter::companionSecurity,
                pair.loginXml.view(),pair.companionXml.view(),enabled?VARIANT_TRUE:VARIANT_FALSE};
            check(!!rederiveNetworkPairBackup(*service.Get(),slot,backup),"exact pair is rederived from original backup");
            const auto bytes=pairbackup::encode(slot,backup);
            const auto record=pairbackup::decode(slot,bytes);
            check(!bytes.empty()&&record&&record->originalXml==backup.originalXml&&
                record->originalSecurity==backup.originalSecurity&&record->companionXml==backup.companionXml,
                "exact original ACL, original XML and both candidates round trip together");
            check(!pairbackup::decode(slot^1u,bytes)&&!pairbackup::decode(slot,bytes+"\n"),
                "cross-slot or noncanonical backup is refused");
            auto unprotected=backup;unprotected.originalSecurity=L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GW;;;BU)";
            check(pairbackup::encode(slot,unprotected).empty(),"Users cannot have write access on the task being migrated");
            auto wrongOwner=backup;wrongOwner.originalSecurity=L"O:BUG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)";
            check(pairbackup::encode(slot,wrongOwner).empty(),"nonprivileged task owner is rejected");
            check(!pairbackup::save(L"relative",slot,backup)&&!pairbackup::load(L"relative",slot)&&
                !ymcc::boottask::systemlogonbackup::saveProtectedBytes(std::filesystem::current_path(),L"..\\outside.json",bytes),
                "filesystem adapter rejects relative root and escaping basename before opening it");
            check(!rederiveNetworkPairBackup(*service.Get(),slot^1u,backup),"other slot cannot use original backup");
            auto bad=backup;bad.companionXml=backup.loginXml;
            check(!rederiveNetworkPairBackup(*service.Get(),slot,bad),"altered companion XML blocks rollback preparation");
            bad=backup;bad.originalEnabled=enabled?VARIANT_FALSE:VARIANT_TRUE;
            check(!rederiveNetworkPairBackup(*service.Get(),slot,bad),"altered original enabled bit blocks rollback preparation");
            auto migrated=prepareReplacement(*service.Get(),*d.Get(),slot);
            auto demand=prepareNetworkDefinition(*service.Get(),*d.Get(),slot,Action::Demand);
            Action demandAlias{};
            check(demand&&ownedDemandDefinition(*demand.Get(),slot)&&!ownedDemandDefinition(*demand.Get(),slot^1u)&&
                FAILED(classify(*demand.Get(),slot,demandAlias)),"triggerless demand companion only qualifies for its own slot and mode");
            if(demand){
                ComPtr<ITriggerCollection> triggers;
                ComPtr<ITrigger> injected;
                check(SUCCEEDED(demand->get_Triggers(&triggers))&&triggers&&SUCCEEDED(triggers->Create(TASK_TRIGGER_LOGON,&injected))&&
                    !ownedDemandDefinition(*demand.Get(),slot),"any trigger on a demand definition is refused");
            }
            Action kind{};
            check(SUCCEEDED(classify(*d.Get(),slot,kind))&&kind==Action::Legacy,"runtime recognizes original definition");
            check(migrated!=nullptr,"known task becomes a detached coordinated definition");
            check(SUCCEEDED(d->get_XmlText(&untouched.value))&&untouched.view()==before.view(),"source XML is unchanged");
            if(!migrated)continue;
            check(SUCCEEDED(classify(*migrated.Get(),slot,kind))&&kind==Action::Coordinated,"runtime recognizes coordinated definition");
            check(FAILED(classify(*migrated.Get(),slot^1u,kind)),"runtime refuses cross-slot aliases");
            TaskAction action;
            if(FAILED(validate(*migrated.Get(),slot,Action::Coordinated,&action)))throw std::runtime_error("invalid replacement");
            check(FAILED(validate(*migrated.Get(),slot,Action::Legacy)),"legacy Run path cannot run the worker definition");
            check(FAILED(validate(*migrated.Get(),slot^1u,Action::Coordinated)),"worker argument cannot address the other slot");
            check(!prepareReplacement(*service.Get(),*migrated.Get(),slot),"coordinated task cannot be re-converted");
            VARIANT_BOOL actual{};
            check(SUCCEEDED(action.settings->get_Enabled(&actual))&&(actual==VARIANT_TRUE)==enabled,"task enabled bit unchanged");
            Text projected;
            // Restore the one changed policy and the three action fields.
            check(SUCCEEDED(action.settings->put_AllowDemandStart(VARIANT_TRUE))&&
                FAILED(classify(*migrated.Get(),slot,kind)),"logon worker with manual Run enabled is refused");
            check(SUCCEEDED(action.exec->put_Path(image.value))&&SUCCEEDED(action.exec->put_Arguments(args.value))&&
               SUCCEEDED(action.exec->put_WorkingDirectory(cwd.value))&&SUCCEEDED(migrated->get_XmlText(&projected.value))&&
               projected.view()==before.view(),"only Exec and demand-start flag differ; trigger, principal and all other settings intact");
        }
        const auto reject=[&](std::wstring_view from,std::wstring_view to,const char* name) {
            auto d=load(replaceOne(source,from,to));
            check(!prepareReplacement(*service.Get(),*d.Get(),1),name);
        };
        reject(L"S-1-5-32-545",L"S-1-5-32-544","unrelated principal refuses conversion");
        reject(L"HighestAvailable",L"LeastPrivilege","different run level refuses conversion");
        reject(L"<WakeToRun>false",L"<WakeToRun>true","WakeToRun refuses conversion");
        reject(L"<StartWhenAvailable>false",L"<StartWhenAvailable>true","catch-up refuses conversion");
        reject(L"IgnoreNew",L"Parallel","parallel task refuses conversion");
        reject(L"<AllowStartOnDemand>true",L"<AllowStartOnDemand>false","no demand start refuses conversion");
        reject(L"<LogonTrigger>\r\n      <Enabled>true",L"<LogonTrigger>\r\n      <Enabled>false","disabled trigger refuses conversion");
        reject(L"</Command>",L"</Command><Arguments>--start-service</Arguments>","V15 parameters cannot qualify the old task");
        reject(L"steamcommunity_302.cli.exe",L"steamcommunity_302.proxy.exe","other CLI refuses conversion");
        auto foreignWorker=load(replaceOne(replaceOne(source,L"\"C:\\SOFT\\steamcommunity\\steamcommunity_302.cli.exe\"",workerImage),L"</Command>",L"</Command><Arguments>--network-logon-legacy</Arguments>"));
        // Start with the right action, then set a valid but unowned principal.
        TaskAction qualified;
        ComPtr<IActionCollection> workerActions;ComPtr<IAction> workerAction;ComPtr<IExecAction> workerExec;
        ComPtr<IPrincipal> foreignPrincipal;
        ComPtr<ITaskSettings> foreignSettings;
        Text dir{SysAllocString(ownerDirectory)}, admin{SysAllocString(L"S-1-5-32-544")};
        if(FAILED(foreignWorker->get_Actions(&workerActions))||FAILED(workerActions->get_Item(1,&workerAction))||
            FAILED(workerAction.As(&workerExec))||FAILED(workerExec->put_WorkingDirectory(dir.value))||
            FAILED(foreignWorker->get_Settings(&foreignSettings))||FAILED(foreignSettings->put_AllowDemandStart(VARIANT_FALSE))||
            FAILED(foreignWorker->get_Principal(&foreignPrincipal))||FAILED(foreignPrincipal->put_GroupId(admin.value)))return 7;
        Action spoofed{};
        check(SUCCEEDED(validate(*foreignWorker.Get(),1,Action::Coordinated,&qualified))&&
            FAILED(classify(*foreignWorker.Get(),1,spoofed)),"right executable under a foreign principal cannot be read or toggled as owned");
        auto embedded=load(source);
        TaskAction details;
        if(FAILED(validate(*embedded.Get(),1,Action::Legacy,&details)))return 5;
        auto foreign=std::wstring(cliImage);foreign.push_back(L'\0');foreign+=L"suffix";
        Text embeddedImage{SysAllocStringLen(foreign.data(),static_cast<UINT>(foreign.size()))};
        if(SUCCEEDED(details.exec->put_Path(embeddedImage.value))) {
            Text actualPath;
            check(SUCCEEDED(details.exec->get_Path(&actualPath.value))&&
                (actualPath.view().size()==std::wstring_view(cliImage).size()||FAILED(validate(*embedded.Get(),1,Action::Legacy))),
                "only an actually truncated COM path can validate, not an embedded NUL suffix");
        }
        check(!prepareReplacement(*service.Get(),*embedded.Get(),2),"out-of-range slot is not an action");
    }catch(const std::exception& e){std::fprintf(stderr,"%s\n",e.what());return 6;}
    std::printf("network logon definitions: %u checks, %u failures\n",checks,failures);
    return failures?1:0;
}
