#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../native/shared_game_media.h"
#include "../native/recovery_power_projection.h"
#include <future>
#include <iostream>

using namespace ymcc::media;

static void check(bool value,const char* reason){if(!value)throw std::runtime_error(reason);}
static void rejected(const std::function<void()>& run,std::string_view reason){
    try{run();}catch(const std::runtime_error& error){if(std::string_view(error.what())==reason)return;throw;}
    throw std::runtime_error("superseded call returned success");
}
static void superseded(const std::function<void()>& run){rejected(run,"media-power-superseded");}

int wmain(int argc,wchar_t** argv){try{
    check(argc==2,"fresh fixture directory required");
    const auto root=fs::absolute(argv[1]);check(!fs::exists(root),"fixture directory exists");fs::create_directories(root);
    const auto source=root/L"sample.mp4";
    {std::ofstream out(source,std::ios::binary);const char bytes[]={0,0,0,24,'f','t','y','p','i','s','o','m',0,0,0,0};out.write(bytes,sizeof bytes);check(static_cast<bool>(out),"fixture write");}
    Store store(root);
    const auto allow=[] {return true;};
    const auto deny=[] {return false;};
    const auto target=[](int app){return Json{{"appId",app},{"verified",true}};};
    superseded([&]{store.importLegacy(target(101),root/L"absent.mp4",allow,deny);});
    check(!fs::exists(root/L"config"/L"game-media.json"),"stale admission touched the index");
    int checks=0;
    superseded([&]{store.importLegacy(target(102),source,allow,[&]{return ++checks<4;});});
    check(checks==4&&!fs::exists(root/L"config"/L"game-media.json"),"lease final replacement was not blocked");

    checks=0;
    superseded([&]{store.importLegacy(target(103),source,allow,[&]{return ++checks<8;});});
    auto retired=store.resolve(target(103));
    check(checks>=8&&retired.value("taskId",std::string{}).empty()&&retired.value("leaseUntil",int64_t{0})==0&&
          !retired.value("dynamicReady",false)&&retired.value("retryAt",int64_t{0})==0,"revoked own lease was not cleanly returned");

    auto lease=store.begin(target(104));check(lease.value("acquired",false),"fixture lease not acquired");
    checks=0;
    superseded([&]{store.importLegacy(lease,source,allow,[&]{return ++checks<5;});});
    const auto borrowed=store.resolve(target(104));
    check(borrowed["taskId"]==lease["taskId"]&&borrowed["leaseUntil"]==lease["leaseUntil"]&&
          borrowed["bindingRevision"]==lease["bindingRevision"]&&!borrowed.value("dynamicReady",false),"borrowed lease was changed");
    for(const auto& file:fs::recursive_directory_iterator(root))if(file.is_regular_file())
        check(file.path()==source||file.path()==root/L"config"/L"game-media.json","rejected commit left staged bytes");
    store.cancel(lease);

    const auto result=store.importLegacy(target(105),source,allow,allow);
    check(result.value("dynamicReady",false)&&store.resolve(target(105)).value("leaseUntil",int64_t{0})==0,"current migration did not commit and settle");
    const auto pending=store.begin(target(106),{},allow);
    check(pending.value("acquired",false),"install lease not acquired");
    checks=0;
    superseded([&]{store.publish(pending,source,false,[&]{return ++checks<4;});});
    check(store.resolve(target(106))["bindingRevision"]==pending["bindingRevision"],"revoked install changed the index");
    const auto published=store.publish(pending,source,false,allow);
    store.cancel(pending);
    check(store.resolve(target(106))["leaseUntil"]==published["leaseUntil"],"old revision cancelled a successor revision");
    store.cancel(published);
    const auto settled=store.resolve(target(106));
    check(settled.value("leaseUntil",int64_t{0})==0&&settled.value("dynamicReady",false),"cancel discarded committed asset or retained its lease");
    auto scoped=target(107);scoped["powerScope"]=Json::array({1,2,3});
    const auto offerEnd=now()+12000;
    const auto offered=store.begin(scoped,{},allow,"renderer-original",offerEnd);
    check(offered["leaseUntil"]==offerEnd&&!offered.at("rendererLeaseClaimed").get<bool>(),"lost offer has a full lease");
    auto claim=offered;claim["powerScope"]=scoped["powerScope"];
    check(store.claimRendererLease(claim,allow),"original claim refused");
    check(!store.claimRendererLease(claim,allow),"duplicate claim prolonged lease");
    const auto newerBinding=store.publish(offered,source,false,allow);
    store.cancel({{"appId",107},{"rendererLeaseId","renderer-original"}});
    const auto afterLoss=store.resolve(scoped);
    check(afterLoss["bindingRevision"]==newerBinding["bindingRevision"]&&afterLoss["dynamicReady"]==true&&afterLoss["leaseUntil"]==0,"abandon lost installed bytes or kept old lease");

    auto other=target(108);other["powerScope"]=Json::array({1,2,3});
    const auto expired=store.begin(other,{},allow,"renderer-expired",now()-1);
    auto expiredClaim=expired;expiredClaim["powerScope"]=other["powerScope"];
    check(!store.claimRendererLease(expiredClaim,allow),"expired offer became a full lease");
    const auto old=store.begin(other,{},allow,"renderer-old",now()+12000);
    check(old.value("acquired",false),"expired offer blocked successor");
    other["powerScope"]=Json::array({1,3,4});
    const auto fresh=store.begin(other,{},allow,"renderer-current",now()+12000);
    check(fresh.value("acquired",false),"retired scope blocked fresh lease");
    store.cancel({{"appId",108},{"rendererLeaseId","renderer-old"}});
    check(store.resolve(other)["taskId"]==fresh["taskId"],"lost old receipt cancelled successor");
    for(const bool failure:{false,true}){
        auto args=target(failure?110:109);args["powerScope"]=Json::array({1,2,3});
        const auto offer=store.begin(args,{},allow,"renderer-settle",now()+12000);
        auto settlement=offer;settlement["powerScope"]=args["powerScope"];settlement["videoUnavailable"]=true;
        const auto settle=[&](const Json& request,const std::function<bool()>& current){return failure?store.fail(request,current):store.finish(request,current);};
        rejected([&]{settle(settlement,allow);},"media-stale-settlement");
        check(store.claimRendererLease(settlement,allow),"settlement offer could not be claimed");
        auto forged=settlement;forged["powerScope"]=Json::array({1,3,4});
        superseded([&]{settle(forged,allow);});
        const auto index=root/L"config"/L"game-media.json";
        const auto readIndex=[&]{std::ifstream in(index,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
        const auto before=readIndex();check(!before.empty(),"index missing before settlement");
        checks=0;superseded([&]{settle(settlement,[&]{return ++checks<4;});});
        check(checks==4&&readIndex()==before,"last-moment revocation changed disk index");
        for(const auto& file:fs::directory_iterator(index.parent_path()))check(file.path()==index,"settlement left temporary index bytes");
        const auto completed=settle(settlement,allow);check(completed["leaseUntil"]==0&&completed.contains("videoUnavailableUntil"),"live settlement did not publish slot outcome");
        check((completed.value("retryAt",int64_t{0})>0)==failure,"incorrect retry budget");
        const auto after=readIndex();rejected([&]{settle(settlement,allow);},"media-stale-settlement");
        store.cancel(settlement);check(readIndex()==after,"duplicate settlement or cancellation changed committed outcome");
    }
    const auto manual=target(111);
    auto original=store.registerEntry(manual);
    const auto index=root/L"config"/L"game-media.json";
    const auto contents=[](const fs::path& path){std::ifstream in(path,std::ios::binary);return std::string(std::istreambuf_iterator<char>(in),{});};
    const auto files=[&]{std::set<fs::path> paths;for(const auto& file:fs::recursive_directory_iterator(root))if(file.is_regular_file())paths.insert(file.path());return paths;};
    const auto before=contents(index);
    const auto beforeFiles=files();
    const auto stagedIndex=[&]{for(const auto& file:fs::directory_iterator(index.parent_path()))if(file.path().filename().wstring().starts_with(L"game-media.json.tmp."))return true;return false;};
    std::future<void> retiredRegistration;
    bool rejectedWhileHeld=false;
    {
        Lock owner(root);
        retiredRegistration=std::async(std::launch::async,[&]{superseded([&]{store.registerEntry(target(112),deny);});});
        rejectedWhileHeld=retiredRegistration.wait_for(std::chrono::seconds(3))==std::future_status::ready;
    }
    retiredRegistration.get();
    check(rejectedWhileHeld&&contents(index)==before&&files()==beforeFiles,"retired registration waited for the Store lock or changed disk");
    std::cout<<"PASS retired registration rejects before Store lock\n";

    bool sawRegistrationStage=false;
    superseded([&]{store.registerEntry(target(112),[&]{sawRegistrationStage=stagedIndex();return !sawRegistrationStage;});});
    check(sawRegistrationStage&&contents(index)==before&&files()==beforeFiles,"revoked registration changed the index or left staged bytes");
    const auto registered=store.registerEntry(target(112),allow);
    check(registered.at("key")=="steam-112"&&store.snapshot().at("entries").contains("steam-112"),"live registration was not durable");
    std::cout<<"PASS registration final replacement fence and fresh retry\n";

    const auto beforeEdit=contents(index);
    auto edit=original;edit["action"]="mode";edit["mode"]="static";
    bool sawEditStage=false;
    superseded([&]{store.edit(edit,[&]{sawEditStage=stagedIndex();return !sawEditStage;});});
    check(sawEditStage&&contents(index)==beforeEdit&&files()==beforeFiles,"revoked manual edit changed the index or left staged bytes");
    const auto edited=store.edit(edit,allow);
    check(store.resolve(manual)["bindingRevision"]==edited["bindingRevision"]&&edited["wallpaperMode"]=="static","current manual edit was not durable");
    std::cout<<"PASS manual edit final replacement fence\n";

    const auto editedBytes=contents(index);
    bool sawAssetStage=false;
    superseded([&]{store.publish(edited,source,true,[&]{
        if(!stagedIndex())return true;
        for(const auto& path:files())if(!beforeFiles.contains(path)&&path.extension()==L".mp4")sawAssetStage=true;
        return false;
    });});
    check(sawAssetStage&&contents(index)==editedBytes&&files()==beforeFiles,"revoked manual import changed the index or left candidate bytes");
    const auto imported=store.publish(edited,source,true,allow);
    const auto asset=store.assetPath(imported.at("assets").at("dynamic"));
    check(imported["manualSlots"]["dynamic"]==true&&contents(asset)==contents(source)&&store.resolve(manual)["bindingRevision"]==imported["bindingRevision"],"current manual import was not durable");
    std::cout<<"PASS manual import final replacement fence and candidate cleanup\n";
    namespace power=ymcc::sleeppower;
    power::RecoveryBoundaryMirror mirror;
    power::RecoveryPowerBoundary record;
    alignas(8) volatile LONG64 liveRevision=0;
    std::atomic<uint64_t> revision{1};
    check(mirror.attach(&record,&liveRevision,&revision),"fixture Native mirror did not attach");
    const auto retiredView=std::make_shared<std::atomic<bool>>(false);
    const power::RecoveryBoundaryTicket boundary{&record.liveSerial,retiredView,mirror.sample(),true};
    power::RecoveryPowerProjection originalPower;
    originalPower.power.generation=1;
    originalPower.power.flags=power::kKnown|power::kHardwareAllowed;
    originalPower.power.publicationRevision=revision.load();
    const auto originalCurrent=[&,captured=originalPower]{return power::recoveryCommandPublicationCurrent(captured,boundary,&liveRevision);};
    check(originalCurrent(),"original command must be eligible before queueing");
    mirror.advancePublication(revision);
    check(boundary.current()&&!originalCurrent(),"new publication must retire the command but not the watchdog boundary");
    auto nextPower=originalPower;
    nextPower.power.publicationRevision=revision.load();
    const auto nextCurrent=[&,captured=nextPower]{return power::recoveryCommandPublicationCurrent(captured,boundary,&liveRevision);};
    check(nextCurrent()&&!originalCurrent(),"fresh Ready must not lend authority to an old command");
    auto queuedEdit=imported;queuedEdit["action"]="rename";queuedEdit["name"]="Fresh media name";
    const auto acceptedIndex=contents(index);
    const auto acceptedFiles=files();
    std::future<void> oldEdit;
    bool rejectedBeforeLock=false;
    {
        Lock owner(root);
        oldEdit=std::async(std::launch::async,[&]{superseded([&]{store.edit(queuedEdit,originalCurrent);});});
        rejectedBeforeLock=oldEdit.wait_for(std::chrono::seconds(3))==std::future_status::ready;
    }
    oldEdit.get();
    check(rejectedBeforeLock,"stale queued edit waited for the Store lock");
    superseded([&]{store.registerEntry(target(113),originalCurrent);});
    superseded([&]{store.publish(imported,source,true,originalCurrent);});
    check(contents(index)==acceptedIndex&&files()==acceptedFiles,"original queued command mutated Store or left files");
    std::cout<<"PASS strict original commands reject before Store writes\n";

    const auto freshCreated=store.registerEntry(target(113),nextCurrent);
    const auto freshEdited=store.edit(queuedEdit,nextCurrent);
    const auto freshImported=store.publish(freshCreated,source,true,nextCurrent);
    check(freshEdited.at("name")=="Fresh media name"&&freshImported["manualSlots"]["dynamic"]==true&&
        store.resolve(target(113)).at("bindingRevision")==freshImported.at("bindingRevision"),"fresh command did not commit");
    mirror.detach(&record);
    check(!nextCurrent(),"mapping retirement must retire the last strict command");
    std::cout<<"PASS fresh strict commands commit and mapping retirement cancels\n";
    std::cout<<"LEGACY_MEDIA_POWER_OK cases=16 storage=isolated-win32\n";
    return 0;
}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}}
