#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "shared_game_media_download_supervisor.h"
#include <winioctl.h>
#include "custom-steam-library/custom_steam_library_video_catalog.h"
#include "shared_game_media_video_request.h"
#include "custom-steam-library/custom_steam_library_network_policy.h"
#include "custom-steam-library/custom_steam_library_title_text.h"
#include <iostream>
using namespace ymcc::media;using namespace ymcc::media::downloads;
static int checks=0;static void check(bool result,const char* label){++checks;if(!result)throw std::runtime_error(label);}
static bool rejected(const std::function<void()>& fn){try{fn();return false;}catch(const std::exception&){return true;}}
static int selectedTimeoutRetry(const fs::path& base){
 if(fs::exists(base))throw std::runtime_error("fresh timeout retry root required");
 for(const auto* mode:{"timeout","deadline","exhausted","replaced","unsupported"}){
   const auto root=base/wide(mode);const auto timeLimited=std::string_view(mode)=="deadline";
   const auto exhausted=std::string_view(mode)=="exhausted", replaced=std::string_view(mode)=="replaced", unsupported=std::string_view(mode)=="unsupported";
   Store store(root);Queue queue(root);
   const Json target={{"appId",3259780},{"verified",true}},other={{"appId",570},{"verified",true}};
   const auto entry=store.registerEntry(target);
   atomicWrite(root/L"cache"/L"jobs"/L"media-video-search"/L"steam-3259780.json",{{"entryKey",entry["key"]},{"appId",3259780},
     {"bindingRevision",entry["bindingRevision"]},{"searchToken","fixture-catalog"},{"nativePowerPublication","fixture-ready"},
     {"createdAt",now()},{"candidates",Json::array({{{"id","0"},{"url","https://video.steamstatic.com/store_trailers/3259780/test/master.m3u8"}}})}});
   queue.configure(false,"");queue.enqueue(Json::array({other}));
   selectVideoForDownload(root,{{"key",entry["key"]},{"appId",3259780},{"bindingRevision",entry["bindingRevision"]},
     {"searchToken","fixture-catalog"},{"candidateId","0"}},{},[]{return true;},"fixture-ready");
   const auto token=queue.start();const auto claim=queue.claim(token);
   check(stringField(claim,"key")=="steam-3259780","only the explicit selection claimed with automatic mode off");
   if(timeLimited||exhausted)queue.update(token,[&](Json& j){
     if(timeLimited)j["manualUntil"]=now()+retryMs/2;
     if(exhausted)j["jobs"]["steam-3259780"]["attempts"]=automaticAttemptLimit-1;
   });
   queue.result(token,"steam-3259780",false,unsupported?"media-video-invalid":"media-task-time-budget");
   if(replaced){auto newer=store.resolve(target);newer["action"]="select-video";newer["slot"]="dynamic";newer["selectedVideo"]={{"appId",3259780},{"url","https://video.steamstatic.com/store_trailers/3259780/replaced.mp4"}};store.edit(newer);}
   const auto before=queue.document();
   queue.end(token,"deferred");
   const auto after=Queue(root).document();
   check(after["jobs"]==before["jobs"],"session end does not reset the original retry accounting");
   if(std::string_view(mode)=="timeout"){
     check(manualRun(after)&&after["manualUntil"]==before["manualUntil"]&&after["manualRequestId"]==before["manualRequestId"]&&after["manualTargetRevisions"]==before["manualTargetRevisions"],"current manual timeout retains its original request, binding and deadline for retry");
     auto retry=after;retry["jobs"]["steam-3259780"]["retryAt"]=now()-1;
     atomicWrite(root/L"config"/L"game-media-downloads.json",retry);
     const auto retryToken=queue.start();const auto next=queue.claim(retryToken);
     check(!retryToken.empty()&&stringField(next,"key")=="steam-3259780"&&next["selectedVideo"]==claim["selectedVideo"]&&next["attempts"]==1,"due retry reclaims the exact selected video without widening to other work");
   }else check(!manualRun(after)&&queue.start().empty(),"expired, exhausted, replaced or non-retryable selection does not continue with automatic mode off");
 }
 std::cout<<Json({{"ok",true},{"checks",checks},{"selection","selected-timeout-retry"}}).dump()<<'\n';return 0;
}
static int cacheExpansion(const fs::path& base){
 if(fs::exists(base))throw std::runtime_error("fresh cache expansion root required");
 fs::create_directories(base);
 Store store(base);Queue queue(base);
 const auto video=base/L"fixture.mp4";
 {std::ofstream out(video,std::ios::binary);out.write("\0\0\0\x18" "ftypisom",12);}
 const Json current={{"appId",570},{"verified",true}},pending={{"appId",3259780},{"verified",true}};
 auto old=store.registerEntry(current);old=store.publish(old,video,true);store.finish(old);
 const auto saved=store.resolve(current);
 const auto existing=store.assetPath(saved.at("assets").at("dynamic"));
 const auto marker=store.assetPath({{"id",std::string(32,'a')},{"extension","mp4"}});
 constexpr uint64_t legacyQuota=4ull*1024*1024*1024;
 {
   HANDLE file=CreateFileW(marker.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
   check(file!=INVALID_HANDLE_VALUE,"sparse fixture opened");
   DWORD ignored=0;LARGE_INTEGER size{};size.QuadPart=legacyQuota;
   const bool ok=DeviceIoControl(file,FSCTL_SET_SPARSE,nullptr,0,nullptr,0,&ignored,nullptr)&&
         SetFilePointerEx(file,size,nullptr,FILE_BEGIN)&&SetEndOfFile(file);
   CloseHandle(file);check(ok,"sparse cache fills the previous 4 GiB budget");
 }
 queue.configure(true,"media-cache-budget-full");queue.enqueue(Json::array({pending}));
 check(queue.start().empty(),"old pause prevents automatic launch");
 const auto before=queue.document().at("jobs").at("steam-3259780");
 auto space=capacity::inspect(base);
 check(space.diskKnown&&space.cacheKnown&&space.owned>=legacyQuota,"capacity inspection counts retained files");
 queue.configure(true,capacity::reason(space,1,true,capacity::admissionBytes));
 check(queue.document().at("jobs").at("steam-3259780")==before,"capacity refresh preserves the original job and retry state");
 const auto token=queue.start();check(!token.empty(),"automatic queue restarts without pruning the cache");
 const auto claim=queue.claim(token);check(stringField(claim,"key")=="steam-3259780","same pending job is claimed");
 auto lease=store.begin(claim);check(lease.value("acquired",false),"ordinary automatic lease acquired");
 const auto result=store.publish(lease,video,false);store.finish(result);
 queue.result(token,"steam-3259780",true);queue.end(token,"completed");
 check(store.resolve(pending).value("dynamicReady",false)&&queue.document().at("jobs").at("steam-3259780").at("state")=="done","normal publication completes the retained job");
 const auto after=store.resolve(current);
 check(after.at("assets")==saved.at("assets")&&after.at("bindingRevision")==saved.at("bindingRevision")&&fs::file_size(existing)==12&&fs::file_size(marker)==legacyQuota,"existing wallpaper binding and cache files are retained");
 fs::last_write_time(marker,fs::file_time_type::clock::now()-std::chrono::hours(48));
 const HANDLE held=CreateFileW(marker.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 check(held!=INVALID_HANDLE_VALUE,"orphan deletion fixture holds a real file without delete sharing");
 Json blocked;
 try{blocked=store.collectOrphans([]{return true;});}catch(...){CloseHandle(held);throw;}
 CloseHandle(held);
 check(!blocked.value("complete",true)&&blocked.value("removed",-1)==0&&fs::exists(marker),"locked orphan does not report completed cleanup");
 const auto recovered=store.collectOrphans([]{return true;});
 check(recovered.value("complete",false)&&recovered.value("removed",-1)==1&&!fs::exists(marker),"next sweep can reclaim the unlocked orphan");
 check(store.resolve(current).at("assets")==saved.at("assets")&&fs::file_size(existing)==12,"retry preserves the referenced wallpaper");
 check(Store(base/L"empty-media-root").collectOrphans([]{return true;}).value("complete",false),"missing cache is not a storage failure");
 space.owned=capacity::automaticCacheBytes-12;
 check(!*capacity::reason(space,12,true)&&std::string_view(capacity::reason(space,13,true))=="media-cache-budget-full","new automatic limit has an exact boundary");
 space.available=capacity::diskReserveBytes+capacity::admissionBytes-1;
 check(std::string_view(capacity::reason(space,1,true,capacity::admissionBytes))=="media-disk-space-low","available space must cover peak plus disk reserve");
 space.diskKnown=false;
 check(std::string_view(capacity::reason(space,1,true))=="media-storage-unavailable","unknown storage still blocks");
 space.available=capacity::diskReserveBytes+capacity::admissionBytes;space.diskKnown=true;space.cacheKnown=false;
 check(std::string_view(capacity::reason(space,1,true))=="media-cache-budget-unknown","unknown cache usage still blocks");
 const auto index=base/L"config"/L"game-media.json";
 const auto expire=[&]{auto data=read(index);data["entries"]["steam-570"]["retryAt"]=0;atomicWrite(index,data);};
 for(const auto* reason:{"media-network-read-failed","media-cache-budget-full","media-cache-budget-unknown","media-disk-space-low","media-storage-unavailable","media-network-read-failed"}){
   // Request a refresh of the published video so each error settles a real lease.
   auto request=store.resolve(current);request["slot"]="dynamic";request["action"]="redownload";store.edit(request);
   expire();const auto prior=store.resolve(current);auto claim=store.begin(current);
   check(claim.value("acquired",false),"storage retry fixture obtains a current media lease");
   claim["reason"]=reason;const auto issued=now();const auto failed=store.fail(claim);
   const bool network=std::string_view(reason)=="media-network-read-failed";
   check(failed.value("attempts",-1)==prior.value("attempts",0)+int(network)&&failed.at("error")==reason&&failed.at("leaseUntil")==0,
     "capacity pauses preserve media attempts while network failures charge their original retry");
   if(!network)check(failed.value("retryAt",int64_t{0})>=issued+20000&&failed.value("retryAt",int64_t{0})<=now()+20000,
     "capacity pause keeps a bounded retry rather than increasing foreground backoff");
   check(failed.at("assets")==saved.at("assets")&&fs::file_size(existing)==12,"settling failures keeps the currently published video");
 }
 std::cout<<Json({{"ok",true},{"checks",checks},{"selection","cache-expansion"}}).dump()<<'\n';return 0;
}
static int wallpaperIncidents(const fs::path& base){
 if(fs::exists(base))throw std::runtime_error("fresh wallpaper incident root required");
 fs::create_directories(base);
 using custom_steam_library::repairLegacyTitleText;
 check(repairLegacyTitleText(L"Pok\u00C3\u00A9mon Pokopia PC&#x20;")==L"Pok\u00E9mon Pokopia PC","legacy PE title and trailing entity repaired");
 check(repairLegacyTitleText(L"Pok\u00E9mon & \u6700\u7D42\u5E7B\u60F3")==L"Pok\u00E9mon & \u6700\u7D42\u5E7B\u60F3","valid accents and CJK preserved");
 check(repairLegacyTitleText(L"Literal &lt; &#x20; title")==L"Literal &lt; &#x20; title","non-padding entities not interpreted");
 Store store(base);const auto index=base/L"config"/L"game-media.json",overrides=base/L"config"/L"manual-overrides.json";
 const auto staticImage=base/L"artwork"/L"pokopia.jpg",otherImage=base/L"artwork"/L"racing.jpg",video=base/L"racing.mp4";
 fs::create_directories(staticImage.parent_path());
 for(const auto& path:{staticImage,otherImage}){std::ofstream out(path,std::ios::binary);out.write("\xff\xd8\xff\xe0",4);}
 {std::ofstream out(video,std::ios::binary);out.write("\0\0\0\x18" "ftypisom",12);}
 const auto exe=utf8(L"D:\\GAME\\Pok\u00E9mon Pokopia\\runtime\\pkp.exe");const std::string racingExe="D:\\GAME\\Racing\\game.exe";
 const auto localKey="exe-"+digestKey(normalized(exe));
 const Json racing={{"appId",4455590},{"verified",true},{"executable",racingExe}},local={{"executable",exe},{"currentGameWallpaper",true}};
 auto race=store.registerEntry(racing);race=store.publish(race,otherImage,true);race=store.publish(race,video,true);
 auto source=read(index);source["aliases"][localKey]="steam-4455590";atomicWrite(index,source);
 check(store.resolve(local)["asset"]["kind"]=="video","pre-clear alias reproduces wrong video");
 auto selected=source;selected["entries"]["steam-4455590"]["wallpaperMode"]="static";selected["entries"]["steam-4455590"]["modeExplicit"]=true;atomicWrite(index,selected);
 check(store.resolve(local)["asset"]["kind"]=="image","same alias also reproduces wrong static background");
 atomicWrite(index,source);
 const auto manifest=base/L"fixture-manifest.json";atomicWrite(manifest,{{"exe",exe},{"match",{{"appId",4455590},{"primaryProvider","steam"},{"identityStatus","verified"},{"steamVerificationStatus","steam-verified"},{"resolverVersion","steam-official-fuzzy-global-v4"}}}});
 check(store.rememberIdentity(exe,manifest,now()).value("verified",false),"pre-clear exact identity fixture admitted");
 {
   const auto absent=utf8((base/L"artwork"/L"unavailable-pokopia.jpg").wstring());
   atomicWrite(overrides,{{"items",{{normalized(exe),{{"idCleared",true},{"artworkProtection",{{"wallpaper","manual"}}},
     {"wallpaper",{{"portableFile",absent},{"file",absent}}}}}}}});
   const Json shortcut={{"appId",0},{"executable",exe},{"catalogSource","steam-shortcut"}},oldShortcut={{"appId",4455590},{"executable",exe},{"catalogSource","steam-shortcut"}};
   const auto direct=store.resolve(shortcut),current=store.resolve(local),batch=store.resolveMany(Json::array({shortcut,oldShortcut,racing}));
   const auto noArt=[](const Json& item){return !item.value("ready",false)&&!item.value("staticReady",false)&&!item.value("dynamicReady",false)&&!item.contains("asset");};
   check(direct.at("key")==localKey&&noArt(direct)&&noArt(current),"cleared shortcut with unavailable manual image cannot borrow the retained GT alias");
   check(batch.size()==3&&noArt(batch.at(0))&&noArt(batch.at(1))&&batch.at(2).at("assets")==race.at("assets"),"prewarm rejects both cleared and stale positive shortcuts while retaining GT's own media");
   check(read(index)==source,"missing artwork resolution does not rewrite the retained index");
 }
 atomicWrite(overrides,{{"items",{{normalized(exe),{{"idCleared",true},{"wallpaper",{{"portableFile",utf8(staticImage.wstring())}}}}}}}});
 check(store.shortcutWallpaperIdentity(exe).empty(),"shortcut ignores pre-clear exact cache");
 auto resolved=store.resolve(local);
 check(resolved["key"]==localKey&&resolved.value("staticReady",false)&&!resolved.value("dynamicReady",false)&&resolved["asset"]["storage"]=="artwork/pokopia.jpg","cleared shortcut gets only its saved static image");
 check(!store.resolve({{"key",localKey}}).value("ready",false),"explicit legacy key cannot bypass the clear");
 auto stale=racing;stale["executable"]=exe;
 check(!store.resolve(stale).value("ready",false)&&rejected([&]{store.registerEntry(stale);}),"stale AppID read and write rejected");
 check(read(index)==source,"reads and rejected writes do not modify the shared index");
 check(store.registerEntry(local)["key"]==localKey&&store.resolve(local)["asset"]["storage"]=="artwork/pokopia.jpg","local registration remains isolated");
 check(store.resolve(racing)["assets"]==race["assets"],"racing keeps both original assets");
 {
   const auto saved=read(overrides),isolated=read(index);
   atomicWrite(overrides,{{"items",Json::object()}});
   const auto restored=store.resolve(local);
   check(stringField(restored,"key")==localKey&&!restored.value("dynamicReady",false)&&
         restored.at("asset").at("storage")=="artwork/pokopia.jpg",
         "removing overrides must not replace a saved local wallpaper with a stale foreign alias");
   check(store.resolve({{"key",localKey}}).at("key")==localKey&&store.resolve(racing).at("assets")==race.at("assets")&&
         read(index)==isolated,"explicit local key stays local and both retained entries are untouched");
   const Json old={{"appId",4455590},{"executable",exe},{"catalogSource","steam-shortcut"},{"verified",true}};
   check(!store.resolve(old).value("ready",false)&&rejected([&]{store.registerEntry(old);})&&read(index)==isolated,
         "a stale shortcut cannot adopt the other game's video after overrides are removed");
   atomicWrite(base/L"state"/L"library-scan.json",{{"games",Json::array({{{"primaryExecutable",exe},{"contentType","game"},{"directoryName","Pokopia"}}})}});
   const auto inventory=store.inventory();
   check(inventory.size()==1&&stringField(inventory.at(0),"catalogSource")=="ymcc-confirmed"&&
         inventory.at(0).value("appId",0)==4455590,"local rescan reproduces the old cached AppID without a shortcut");
   const auto& scanned=inventory.at(0);
   const auto preview=store.resolve(scanned);
   const bool denied=rejected([&]{store.registerEntry(scanned);});
   atomicWrite(base/L"rescan-observation.json",{{"preview",preview},{"registrationDenied",denied},{"unchanged",read(index)==isolated}});
   check(!preview.value("ready",false)&&denied&&read(index)==isolated,
         "a stale local rescan must not display or merge a different game's assets");
   const auto pendingRoot=base/L"missing-poster";
   auto missing=isolated;
   auto& owner=missing["entries"]["steam-4455590"];
   owner["assets"].erase("static");owner["manualSlots"]["static"]=false;
   atomicWrite(pendingRoot/L"config"/L"game-media.json",missing);
   Store pendingStore(pendingRoot);Queue pending(pendingRoot);
   check(pendingStore.rememberIdentity(exe,manifest,now()).value("verified",false),"seed stale local cache");
   pending.enqueue(inventory);
   const auto attempted=pending.document();
   atomicWrite(pendingRoot/L"after-rescan.json",attempted);
   check(!attempted.at("jobs").contains("steam-4455590"),"a foreign EXE queued the missing racing poster");
   auto proof=read(manifest);proof["exe"]=racingExe;
   const auto ownerProof=pendingRoot/L"owner.json";atomicWrite(ownerProof,proof);
   check(pendingStore.rememberIdentity(racingExe,ownerProof,now()).value("verified",false),"seed real owner cache");
   auto proper=racing;proper["catalogSource"]="ymcc-confirmed";
   pending.enqueue(Json::array({proper}));
   const auto accepted=pending.document();
   check(stringField(accepted["jobs"].at("steam-4455590"),"executable")==racingExe,
         "the matching game can still repair its missing poster");
   pending.enqueue(inventory);
   check(pending.document()["jobs"]==accepted["jobs"],"a later stale scan must not replace the real queue owner");
   auto legacy=accepted;
   auto& wrong=legacy["jobs"]["steam-4455590"];
   wrong["executable"]=exe;wrong["name"]="Pokopia";wrong["gameDirectory"]="D:/GAME/Pokopia";
   wrong["attempts"]=1;wrong["lastError"]="media-network-read-failed";
   wrong["retryAt"]=now()+20000;wrong["automaticElapsedMs"]=1500;
   const auto queueFile=pendingRoot/L"config"/L"game-media-downloads.json";
   atomicWrite(queueFile,legacy);
   proper["sourceTier"]=2;proper["name"]="Racing";proper["gameDirectory"]="D:/GAME/Racing";
   pending.enqueue(Json::array({proper}));
   const auto repaired=pending.document();
   atomicWrite(pendingRoot/L"legacy-repair.json",{{"before",legacy},{"after",repaired}});
   const auto& fixed=repaired.at("jobs").at("steam-4455590");
   check(fixed.at("executable")==racingExe&&fixed.at("gameDirectory")==proper.at("gameDirectory")&&
         fixed.at("name")==proper.at("name"),"confirmed owner did not reclaim the old foreign job");
   check(fixed.at("retryAt")==wrong.at("retryAt")&&fixed.at("attempts")==1&&fixed.at("automaticElapsedMs")==1500&&
         fixed.at("provenanceRevision")==wrong.value("provenanceRevision",uint64_t{})+1,
         "owner correction lost retry debt or retained the old claim generation");
   pending.enqueue(Json::array({proper}));
   check(pending.document()["jobs"]==repaired["jobs"],"owner correction repeated on the next inventory");
   for(const auto* condition:{"manual","sleep","selected","running"}){
     auto held=legacy;auto& row=held["jobs"]["steam-4455590"];
     const std::string_view mode=condition;
     if(mode=="manual"){held["manualUntil"]=now()+60000;held["manualRequestId"]="in-progress";}
     if(mode=="sleep")row["sharedSleepWindow"]={{"version",1}};
     if(mode=="selected")row["selectedVideo"]={{"appId",4455590},{"selectionToken","held"}};
     if(mode=="running")row["retryAt"]=0;
     atomicWrite(queueFile,held);
     if(mode=="running"){
       const auto session=pending.start();
       check(!session.empty()&&stringField(pending.claim(session),"key")=="steam-4455590","claim protected queue fixture");
     }
     const auto before=pending.document();
     check(before["jobs"]["steam-4455590"]["executable"]==exe&&
           (mode!="running"||before["active"].contains("steam-4455590")),"missing protected queue fixture");
     pending.enqueue(Json::array({proper}));
     const auto after=pending.document();
     check(after["jobs"]["steam-4455590"]["executable"]==exe&&after["active"]==before["active"],
           "inventory correction replaced a protected owner");
   }
   atomicWrite(queueFile,repaired);
   atomicWrite(overrides,saved);
 }
 auto choice=read(overrides);auto& manual=choice["items"][normalized(exe)];manual.erase("idCleared");manual["steamId"]="570";atomicWrite(overrides,choice);
 check(store.shortcutWallpaperIdentity(exe).empty()&&store.resolve(local)["key"]==localKey,"changing the selected AppID cannot resurrect the old alias or exact cache");
 check(!store.resolve(stale).value("dynamicReady",false)&&rejected([&]{store.registerEntry(stale);}),"explicit old AppID is also fenced after switching ID");
 const Json newTarget={{"appId",570},{"verified",true},{"executable",exe}};
 check(rejected([&]{store.registerEntry(newTarget);}),"caller assertion cannot repoint an existing alias without exact proof");
 auto newProof=read(manifest);newProof["match"]["appId"]=570;atomicWrite(manifest,newProof);
 check(store.rememberIdentity(exe,manifest,now()).value("appId",0)==570,"fresh proof matches the new user choice");
 const auto beforeRebind=read(index);
 atomicWrite(overrides,{{"items",Json::object()}});
 const auto refreshed=store.resolve(local);
 check(refreshed["key"]==localKey&&!refreshed.value("dynamicReady",false),"verified exact EXE identity fences a contradictory saved alias even without a manual override");
 auto staleShortcut=stale;staleShortcut["catalogSource"]="steam-shortcut";
 check(!store.resolve(staleShortcut).value("ready",false),"stale positive shortcut AppID cannot display the other title");
 check(rejected([&]{store.registerEntry(staleShortcut);}),"stale positive shortcut AppID cannot register the other title");
 auto correctShortcut=racing;correctShortcut["catalogSource"]="steam-shortcut";
 check(store.resolve(correctShortcut).value("dynamicReady",false),"normal shortcut binding still displays its video");
 auto lateFailure=local;
 lateFailure["action"]="playback-failed";lateFailure["slot"]="dynamic";
 lateFailure["bindingRevision"]=race.at("bindingRevision");lateFailure["assetId"]=race.at("assets").at("dynamic").at("id");
 check(rejected([&]{store.edit(lateFailure);}),"late EXE playback failure cannot invalidate the other title through a contradicted alias");
 auto deliveredFailure=lateFailure;deliveredFailure.erase("executable");deliveredFailure["key"]=race.at("key");
 deliveredFailure["shortcutTarget"]={{"appId",0},{"executable",exe}};
 check(rejected([&]{store.edit(deliveredFailure);}),"Steam failure with resolved key must recheck the original shortcut binding");
 deliveredFailure["shortcutTarget"]["appId"]=4455590;
 check(rejected([&]{store.edit(deliveredFailure);}),"Steam failure with an old positive shortcut ID cannot defeat fresh exact EXE proof");
 check(read(index)==beforeRebind,"fenced read and rejected late edit leave the index unchanged");
 check(store.registerEntry(local)["key"]==localKey,"registration uses the same exact EXE fence as reads");
 const auto afterRegister=read(index);
 check(afterRegister.at("aliases")==beforeRebind.at("aliases")&&afterRegister.at("entries").at("steam-4455590")==beforeRebind.at("entries").at("steam-4455590"),"local registration preserves the old alias and the other title's complete record");
 atomicWrite(overrides,choice);
 check(store.registerEntry(newTarget)["key"]=="steam-570"&&store.resolve(local)["asset"]["storage"]=="artwork/pokopia.jpg","verified rebind carries the local image, not the old AppID assets");
 check(store.resolve(racing)["assets"]==race["assets"],"verified rebind leaves other game's artwork and video intact");
 deliveredFailure["shortcutTarget"]={{"appId",4455590},{"executable",racingExe}};
 check(!store.edit(deliveredFailure).value("dynamicReady",true),"a real playback failure on the matching shortcut still invalidates its exact video");
 capacity::Snapshot full{true,true,2*capacity::diskReserveBytes,capacity::automaticCacheBytes};
 check(std::string(capacity::reason(full,12,true))=="media-cache-budget-full"&&!*capacity::selectedDownloadReason(full,12),"only selected download can exceed the automatic quota");
 full.available=capacity::diskReserveBytes;
 check(std::string(capacity::selectedDownloadReason(full,12))=="media-disk-space-low","selected download still requires disk reserve");
 full.diskKnown=false;
 check(std::string(capacity::selectedDownloadReason(full,12))=="media-storage-unavailable","selected download still requires known storage");
 bool called=false;
 check(rejected([&]{store.publish(race,video,false,{},[&]{called=true;});})&&!called,"ordinary lease cannot claim selected capacity");
 const auto cappedFile=store.assetPath({{"id",std::string(32,'a')},{"extension","mp4"}});
 struct SparseHandle { HANDLE value; ~SparseHandle(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);} };
 {
   SparseHandle file{CreateFileW(cappedFile.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr)};
   DWORD ignored=0;LARGE_INTEGER logicalSize{};logicalSize.QuadPart=capacity::automaticCacheBytes;
   check(file.value!=INVALID_HANDLE_VALUE&&DeviceIoControl(file.value,FSCTL_SET_SPARSE,nullptr,0,nullptr,0,&ignored,nullptr)&&
         SetFilePointerEx(file.value,logicalSize,nullptr,FILE_BEGIN)&&SetEndOfFile(file.value),"owned sparse file fills automatic quota without allocating its logical size");
 }
 const Json ff={{"appId",3259780},{"verified",true}};
 auto ffEntry=store.registerEntry(ff);
 const auto request=Json{{"key",ffEntry["key"]},{"appId",3259780},{"bindingRevision",ffEntry["bindingRevision"]},{"searchToken","fixture-catalog"},{"candidateId","0"}};
 atomicWrite(base/L"cache"/L"jobs"/L"media-video-search"/L"steam-3259780.json",{
    {"entryKey",ffEntry["key"]},{"appId",3259780},{"bindingRevision",ffEntry["bindingRevision"]},{"createdAt",now()},
    {"searchToken","fixture-catalog"},{"nativePowerPublication","fixture-ready"},{"candidates",Json::array({
    {{"id","0"},{"url","https://video.steamstatic.com/store_trailers/3259780/test/master.m3u8"},{"title","Launch trailer"}}})}});
 Queue queue(base);queue.configure(false,"");
 selectVideoForDownload(base,request,{},[]{return true;},"fixture-ready");
 const auto token=queue.start();auto claim=queue.claim(token);
 check(!claim.is_null()&&queue.update(token,[](Json& j){j["workerPid"]=GetCurrentProcessId();j["workerBirth"]=processBirthToken(GetCurrentProcessId());}),"owned foreground selection claims the original queue");
 auto lease=store.begin(claim,queue.workerManualRequest(token,"steam-3259780"));
 const auto permit=[&]{if(!queue.currentManualVideoSelection(token,claim))throw std::runtime_error("media-stale-video-selection");};
 check(lease.value("acquired",false)&&queue.currentManualVideoSelection(token,claim),"permit binds original selection to live worker and revision");
 auto forged=claim;forged["requestBindingRevision"]=claim["requestBindingRevision"].get<uint64_t>()+1;
 check(!queue.currentManualVideoSelection(token,forged),"different revision cannot claim the exception");
 bool automaticQuota=false;try{store.publish(lease,video,false);}catch(const std::exception& e){automaticQuota=std::string_view(e.what())=="media-cache-budget-full";}
 check(automaticQuota&&!store.resolve(ff).value("dynamicReady",false),"normal publication at quota does not replace the wallpaper");
 const auto published=store.publish(lease,video,false,{},permit);
 check(published.value("dynamicReady",false)&&!published["manualSlots"].value("dynamic",false),"selected video publishes at quota without taking local-file ownership");
 check(!queue.currentManualVideoSelection(token,claim)&&rejected([&]{store.publish(lease,video,false,{},permit);}),"a retired claim cannot use the exception again");
 store.finish(published);queue.result(token,"steam-3259780",true);queue.end(token,"completed");
 fs::remove(cappedFile);
 std::cout<<Json({{"ok",true},{"checks",checks},{"selection","wallpaper-incidents"}}).dump()<<'\n';return 0;
}
static int refreshIntentProbe(const fs::path& base){
 if(fs::exists(base))throw std::runtime_error("fresh refresh-intent root required");fs::create_directories(base);
 const auto video=base/L"sample.mp4",poster=base/L"sample.jpg";
 {std::ofstream out(video,std::ios::binary);out.write("\0\0\0\x18" "ftypisom",12);}{std::ofstream out(poster,std::ios::binary);out.write("\xff\xd8\xff\xe0",4);}
 const Json target={{"appId",570},{"verified",true}},choice={{"appId",570},{"url","https://video.steamstatic.com/store_trailers/570/chosen/master.m3u8"}};
 const auto seed=[&](Store& store){auto e=store.registerEntry(target);e=store.publish(e,poster,true);e=store.publish(e,video,true);store.finish(e);return store.resolve(target);};
 const auto request=[&](Store& store,const std::string& action,const std::string& slot){auto e=store.resolve(target);e["action"]=action;e["slot"]=slot;if(action=="select-video")e["selectedVideo"]=choice;return store.edit(e);};
 const auto both=[](const Json& e){return pendingMediaRefresh(e,"dynamic")&&pendingMediaRefresh(e,"static");};
 const auto exactSlots=[](const Json& e,const Json& slots){return e.value("taskSlots",Json::array())==slots;};
 Store forward(base/L"a");auto original=seed(forward);request(forward,"select-video","dynamic");auto combined=request(forward,"redownload","static");atomicWrite(base/L"combined-before-claim.json",combined);
 check(both(combined),"static refresh must retain the pending selected dynamic video");
 check(!pendingMediaRefresh(combined,"unrecognized-slot"),"paired intent grants work only for the two existing media slots");
 check(combined["selectedVideo"]==choice&&combined["assets"]==original["assets"],"combined request retains exact chosen trailer and both playable fallback assets");
 check(both(Store(forward.root()).resolve(target)),"both independent refresh intents survive a cold Store read");
 Queue queue(forward.root());queue.enqueue(Json::array({target}));check(queue.document()["jobs"].contains("steam-570"),"combined refresh remains eligible despite both existing assets");
 auto lease=forward.begin(target);check(lease.value("acquired",false)&&exactSlots(lease,Json::array({"dynamic","static"})),"one original lease claims both requested slots");
 auto image=forward.publish(lease,poster,false);check(pendingMediaRefresh(image,"dynamic")&&!pendingMediaRefresh(image,"static")&&image["assets"]["dynamic"]==original["assets"]["dynamic"],"static completion clears only static intent and retains old video fallback");
 auto movie=forward.publish(image,video,false);forward.finish(movie);auto finished=forward.resolve(target);
 check(!pendingMediaRefresh(finished,"dynamic")&&!pendingMediaRefresh(finished,"static")&&complete(finished,now()),"only both successful publications complete the combined replacement");
 check(!forward.begin(target).value("acquired",false),"completed paired replacement does not create recurring background work");

 Store reverse(base/L"b");original=seed(reverse);request(reverse,"redownload","static");combined=request(reverse,"select-video","dynamic");check(both(combined),"selecting dynamic later preserves an earlier static refresh");
 lease=reverse.begin(target);movie=reverse.publish(lease,video,false);check(!pendingMediaRefresh(movie,"dynamic")&&pendingMediaRefresh(movie,"static")&&movie["assets"]["static"]==original["assets"]["static"],"dynamic completion clears only dynamic and retains old static fallback");
 reverse.finish(movie);lease=reverse.begin(target);check(lease.value("acquired",false)&&exactSlots(lease,Json::array({"static"})),"unfinished static work survives lease release without redownloading completed dynamic");
 image=reverse.publish(lease,poster,false);reverse.finish(image);check(complete(reverse.resolve(target),now())&&!reverse.begin(target).value("acquired",false),"reverse completion returns to an idle fully cached entry");

 Store deletion(base/L"c");seed(deletion);request(deletion,"select-video","dynamic");request(deletion,"redownload","static");auto removed=request(deletion,"delete","dynamic");
 check(!removed.contains("selectedVideo")&&!pendingMediaRefresh(removed,"dynamic")&&pendingMediaRefresh(removed,"static"),"deleting one slot cancels only its own intent");
 lease=deletion.begin(target);check(lease.value("acquired",false)&&exactSlots(lease,Json::array({"static"})),"deleted dynamic is never reclaimed by the surviving static request");
 image=deletion.publish(lease,poster,false);deletion.finish(image);check(deletion.resolve(target)["deletedSlots"].value("dynamic",false)&&!deletion.begin(target).value("acquired",false),"surviving static completion preserves the dynamic tombstone and goes idle");

 Store imported(base/L"d");seed(imported);request(imported,"select-video","dynamic");combined=request(imported,"redownload","static");image=imported.publish(combined,poster,true);
 check(pendingMediaRefresh(image,"dynamic")&&!pendingMediaRefresh(image,"static")&&image["selectedVideo"]==choice&&image["manualSlots"].value("static",false),"local static import preserves the pending online video and owns only static");
 lease=imported.begin(target);check(lease.value("acquired",false)&&exactSlots(lease,Json::array({"dynamic"})),"manual static replacement permits only outstanding dynamic work");
 const auto retainedStatic=image["assets"]["static"];movie=imported.publish(lease,video,false);imported.finish(movie);check(imported.resolve(target)["assets"]["static"]==retainedStatic,"later selected video publication preserves manually imported static bytes");

 Store stale(base/L"e");seed(stale);request(stale,"select-video","dynamic");const auto oldLease=stale.begin(target);combined=request(stale,"redownload","static");const auto retained=read(stale.root()/L"config"/L"game-media.json");
 check(rejected([&]{stale.publish(oldLease,video,false);})&&read(stale.root()/L"config"/L"game-media.json")==retained,"combined edit still fences old publication without changing current intent");
 lease=stale.begin(target);check(lease.value("acquired",false)&&exactSlots(lease,Json::array({"dynamic","static"})),"new combined revision owns both tasks after stale lease rejection");
 stale.cancel(lease);check(both(stale.resolve(target)),"cancelling a worker lease does not discard either accepted edit");

 Store unavailable(base/L"f");seed(unavailable);request(unavailable,"redownload","dynamic");combined=request(unavailable,"redownload","static");check(both(combined),"two ordinary redownloads also combine without a selected video");
 lease=unavailable.begin(target);lease["videoUnavailable"]=true;lease["staticUnavailable"]=true;unavailable.finish(lease);finished=unavailable.resolve(target);
 check(!pendingMediaRefresh(finished,"dynamic")&&!pendingMediaRefresh(finished,"static")&&!unavailable.begin(target).value("acquired",false),"explicit unavailable receipts settle both slots without an empty retry loop");

 Store legacy(base/L"g");seed(legacy);auto doc=read(legacy.root()/L"config"/L"game-media.json");auto& old=doc["entries"]["steam-570"];old["selectedVideo"]=choice;old["refreshRequested"]=false;old["taskSlots"]=Json::array({"dynamic"});old["status"]="error";atomicWrite(legacy.root()/L"config"/L"game-media.json",doc);
 check(pendingMediaRefresh(legacy.resolve(target),"dynamic"),"legacy selected task still recovers its singular dynamic intent");
 combined=request(legacy,"redownload","static");check(both(combined),"an edit of legacy pending media preserves both recovered and new requests");
 const Json inactive={{"refreshRequested",false},{"refreshSlot",42}};
 check(!pendingMediaRefresh(inactive,"dynamic")&&!pendingMediaRefresh(inactive,"static"),"inactive legacy refresh data keeps the original short-circuit and creates no work");
 std::cout<<Json({{"ok",true},{"checks",checks},{"selection","refresh-intent"},{"scope","original Store and Queue, real owned media files and cold reads; no HTTP, target/helper/installed process or Steam mutation"}}).dump()<<std::endl;return 0;
}
int wmain(int argc,wchar_t** argv){try{
 if(argc==3&&std::wstring_view(argv[1])==L"--selected-timeout-retry")return selectedTimeoutRetry(fs::absolute(argv[2]));
 if(argc==3&&std::wstring_view(argv[1])==L"--cache-expansion")return cacheExpansion(fs::absolute(argv[2]));
 if(argc==3&&std::wstring_view(argv[1])==L"--wallpaper-incidents")return wallpaperIncidents(fs::absolute(argv[2]));
 if(argc==3&&std::wstring_view(argv[1])==L"--refresh-intent")return refreshIntentProbe(fs::absolute(argv[2]));
 if(argc!=2)throw std::runtime_error("fresh evidence root required");const auto base=fs::absolute(argv[1]);if(fs::exists(base))throw std::runtime_error("fresh root required");fs::create_directories(base);
 const std::string url="https://video.steamstatic.com/store_trailers/570/a/master.m3u8";
 Json entry={{"key","steam-570"},{"appId",570},{"identityVerified",true},{"bindingRevision",9}};
 Json catalog={{"entryKey","steam-570"},{"appId",570},{"bindingRevision",9},{"createdAt",now()},{"searchToken","proof"},{"candidates",Json::array({{{"id","0"},{"url",url},{"title","chosen"}}})}};
 Json args={{"bindingRevision",9},{"searchToken","proof"},{"candidateId","0"}};
 const auto select=[&](const Json& e,const Json& c,const Json& a){return custom_steam_library::video_catalog::selection(e,c,a,now());};
 check(select(entry,catalog,args)["url"]==url,"same game/revision/catalog authorizes chosen video");
 check(select(entry,catalog,args).value("preferredHeight",0)==720,"manual candidate defaults to 720p");
 auto hd=args;hd["preferredHeight"]=1080;check(select(entry,catalog,hd).value("preferredHeight",0)==1080,"manual full HD preference survives the authenticated candidate selection");
 hd["preferredHeight"]=2160;check(rejected([&]{select(entry,catalog,hd);}),"unsupported requested quality is explicit rather than silently changing profile");
 auto direct=catalog;direct["candidates"][0]["url"]="https://video.steamstatic.com/movie480.mp4";direct["candidates"][0]["sources"]={{"480","https://video.steamstatic.com/movie480.mp4"},{"720","https://video.steamstatic.com/movie720.mp4"},{"max","https://video.steamstatic.com/movie_max.mp4"}};
 check(select(entry,direct,args)["url"]=="https://video.steamstatic.com/movie720.mp4","manual default direct source chooses 720p");hd=args;hd["preferredHeight"]=1080;check(select(entry,direct,hd)["url"]=="https://video.steamstatic.com/movie_max.mp4","explicit manual full HD chooses the catalog max source");

 auto changed=entry;changed["bindingRevision"]=10;check(rejected([&]{select(changed,catalog,args);}),"external wallpaper edit fences an old search result");
 auto old=args;old["bindingRevision"]=8;check(rejected([&]{select(entry,catalog,old);}),"client cannot select with an older entry revision");
 old=args;old.erase("bindingRevision");check(rejected([&]{select(entry,catalog,old);}),"unversioned candidate is not accepted");
 old=catalog;old["entryKey"]="steam-620";check(rejected([&]{select(entry,old,args);}),"catalog cannot move to another game");
 old=catalog;old["appId"]=620;check(rejected([&]{select(entry,old,args);}),"store identity must still match");
 old=args;old["searchToken"]="stale";check(rejected([&]{select(entry,catalog,old);}),"replaced search token rejected");
 old=catalog;old["createdAt"]=now()-600001;check(rejected([&]{select(entry,old,args);}),"expired catalog rejected");
 old=catalog;old["createdAt"]=now()+300000;check(rejected([&]{select(entry,old,args);}),"clock rollback cannot extend catalog validity");
 old=catalog;old["candidates"][0]["url"]="https://example.invalid/not-official.mp4";check(rejected([&]{select(entry,old,args);}),"candidate source is rechecked before persistence");
 old=args;old["candidateId"]="absent";check(rejected([&]{select(entry,catalog,old);}),"unknown candidate rejected");

 // The reported game has an old EXE identity cache, yet its current media
 // entry and official candidate catalog already agree on this Steam AppID.
 const std::string nobuExe="D:/Game/NOBU16/NOBU16.exe";
 const auto identityFile=[](const fs::path& root,const std::string& exe){auto segment=normalized(exe);for(auto& c:segment)if(!std::isalnum(static_cast<unsigned char>(c))&&c!='-'&&c!='_')c='_';return root/L"cache"/L"identity"/wide(segment+".json");};
 const auto selectedForFixture=[](const fs::path& root,const Json& request,const std::function<bool()>& cancelled={}){return selectVideoForDownload(root,request,cancelled,[]{return true;},"fixture-ready");};
 const auto makeRequest=[&](const fs::path& root){
   Store media(root);auto file=media.registerEntry({{"executable",nobuExe}});
   auto bound=media.registerEntry({{"appId",1336980},{"verified",true},{"executable",nobuExe},{"name","NOBUNAGA'S AMBITION: Awakening"}});
   const auto sample=root/L"old.jpg";{std::ofstream out(sample,std::ios::binary);out.write("\xff\xd8\xff\xe0",4);}bound=media.publish(bound,sample,true);
   bound["action"]="mode";bound["mode"]="dynamic";bound=media.edit(bound);
   atomicWrite(identityFile(root,nobuExe),{{"executable",nobuExe},{"steamAppId",1336980},{"formalName","NOBUNAGA'S AMBITION: Awakening"},{"manifestPath","missing-old-manifest.json"}});
   Json result={{"entryKey",bound["key"]},{"appId",1336980},{"bindingRevision",bound["bindingRevision"]},{"createdAt",now()},{"searchToken","nobu-official-catalog"},{"candidates",Json::array({{{"id","0"},{"url","https://video.akamai.steamstatic.com/store_trailers/1336980/580738/761be36be4793f63f54cb34deb2e8252ef00c304/1750674186/hls_264_master.m3u8?t=1687407694"},{"title","Overview Trailer"}}})}};
   result["nativePowerPublication"]="fixture-ready";
   atomicWrite(root/L"cache"/L"jobs"/L"media-video-search"/L"steam-1336980.json",result);
   return Json{{"key",file["key"]},{"appId",1336980},{"executable",nobuExe},{"bindingRevision",bound["bindingRevision"]},{"searchToken",result["searchToken"]},{"candidateId","0"},{"preferredHeight",720}};
 };
 const auto nobuRoot=base/L"nobu";auto nobu=makeRequest(nobuRoot);Store nobuStore(nobuRoot);Queue nobuQueue(nobuRoot);
 nobuQueue.enqueue(Json::array({{{"appId",1336980},{"verified",true},{"executable",nobuExe}}}));
 check(nobuQueue.document()["jobs"].empty(),"automatic EXE admission still rejects the legacy identity cache");
 const auto beforeIdentity=read(identityFile(nobuRoot,nobuExe)),beforeEntry=nobuStore.resolve(nobu);
 nobuQueue.configure(false,"game-running");auto chosen=selectedForFixture(nobuRoot,nobu);auto admitted=nobuQueue.document();
 check(chosen["key"]=="steam-1336980"&&chosen["bindingRevision"]==beforeEntry.value("bindingRevision",uint64_t{0})+1,"legacy EXE alias selects exact canonical Nobu entry once");
 check(admitted["jobs"].contains("steam-1336980")&&admitted["jobs"]["steam-1336980"]["selectedVideo"]==chosen["selectedVideo"],"accepted choice exists in the durable queue before the success receipt");
 check(!admitted["jobs"]["steam-1336980"].contains("executable"),"explicit media AppID does not manufacture EXE verification");
 check(read(identityFile(nobuRoot,nobuExe))==beforeIdentity&&!nobuStore.identity(nobuExe).value("verified",false),"legacy identity cache remains unchanged and unverified");
 check(chosen["assets"]["static"]==beforeEntry["assets"]["static"]&&chosen.value("staticReady",false),"old wallpaper remains available until the selected download publishes");
 check(scopedManual(admitted)&&admitted["manualTargets"]==Json::array({"steam-1336980"})&&!admitted.value("enabled",true),"explicit candidate runs once without enabling automatic downloads");
 const auto firstChoice=chosen;auto duplicate=selectedForFixture(nobuRoot,nobu);
 check(duplicate["bindingRevision"]==firstChoice["bindingRevision"]&&nobuQueue.document()==admitted,"lost acknowledgement retry neither edits nor extends/restarts queue ownership");
 const auto nobuSession=nobuQueue.start();auto nobuClaim=nobuQueue.claim(nobuSession);auto running=nobuQueue.document();selectedForFixture(nobuRoot,nobu);
 check(!nobuSession.empty()&&nobuClaim.value("appId",0)==1336980&&nobuQueue.document()==running,"duplicate click preserves an active selected worker and its session");
 nobuQueue.result(nobuSession,"steam-1336980",true);nobuQueue.end(nobuSession,"completed");const auto done=nobuQueue.document();selectedForFixture(nobuRoot,nobu);
 check(nobuQueue.document()==done&&!manualRun(done),"duplicate acknowledgement cannot restart completed scoped work");
 auto intervening=nobuStore.resolve(nobu);intervening["action"]="playback";intervening["start"]=0;intervening["end"]=30;nobuStore.edit(intervening);
 check(rejected([&]{selectedForFixture(nobuRoot,nobu);}),"an intervening real edit fences even an otherwise identical retry");
 for(const auto* fault:{"token","revision","appid","executable","candidate","cancel","identity-conflict","offline"}){
   const auto root=base/wide(std::string("selection-")+fault);auto request=makeRequest(root);Store media(root);Queue q(root);const auto original=media.resolve(request);
   if(std::string_view(fault)=="token")request["searchToken"]="wrong";
   if(std::string_view(fault)=="revision")request["bindingRevision"]=0;
   if(std::string_view(fault)=="appid")request["appId"]=570;
   if(std::string_view(fault)=="executable")request["executable"]="D:/other.exe";
   if(std::string_view(fault)=="candidate")request["candidateId"]="missing";
   if(std::string_view(fault)=="identity-conflict"||std::string_view(fault)=="offline"){
     Json match={{"appId",570},{"primaryProvider","steam"},{"identityStatus","verified"},{"steamVerificationStatus","steam-verified"},{"resolverVersion","steam-official-fuzzy-global-v4"}};
     if(std::string_view(fault)=="offline")match["source"]="local-install-metadata-offline";
     atomicWrite(identityFile(root,nobuExe),{{"executable",nobuExe},{"match",match}});
   }
   if(std::string_view(fault)=="offline"){
     auto selected=selectedForFixture(root,request);check(selected.value("appId",0)==1336980&&!media.identity(nobuExe).value("verified",false),"offline guess is ignored rather than promoted or allowed to redirect explicit media");
   }else{
     check(rejected([&]{selectedForFixture(root,request,[&]{return std::string_view(fault)=="cancel";});}),"invalid token/revision/AppID/EXE/candidate/cancellation/confirmed conflict is rejected");
     check(media.resolve(request.value("appId",0)==570?Json{{"appId",1336980}}:Json{{"key","steam-1336980"}})==original&&q.document()["jobs"].empty(),"rejected selection cannot mutate the saved wallpaper or queue");
   }
 }

 for(const bool afterEdit:{false,true}){
   const auto root=base/(afterEdit?L"cancel-after-edit":L"cancel-during-index-stage");
   const auto request=makeRequest(root);Store media(root);Queue queue(root);
   const auto original=media.resolve(request);const auto originalQueue=queue.document();
   const auto config=root/L"config";
   const auto staged=[&]{for(const auto& file:fs::directory_iterator(config))if(file.path().filename().wstring().starts_with(L"game-media.json.tmp."))return true;return false;};
   bool retired=false;
   try{
     selectedForFixture(root,request,[&]{return afterEdit?read(config/L"game-media.json")["entries"]["steam-1336980"]["bindingRevision"]!=original["bindingRevision"]:staged();});
   }catch(const std::runtime_error& error){retired=std::string_view(error.what())=="media-download-cancelled";}
   check(retired&&queue.document()==originalQueue&&!staged(),"cancelled selection neither queues nor leaves an index temporary");
   const auto settled=media.resolve(request);
   check(afterEdit?settled["bindingRevision"].get<uint64_t>()==original["bindingRevision"].get<uint64_t>()+1:settled==original,"cancellation preserves exactly the durable selection state");
   const auto retried=selectedForFixture(root,request);
   check(retried["bindingRevision"].get<uint64_t>()==original["bindingRevision"].get<uint64_t>()+1&&queue.document()["manualTargetRevisions"]["steam-1336980"]==retried["bindingRevision"],"exact retry admits the selection once");
 }
 const auto cancelledRoot=base/L"cancelled-receipt";auto cancelledRequest=makeRequest(cancelledRoot);Queue cancelledQueue(cancelledRoot);selectedForFixture(cancelledRoot,cancelledRequest);cancelledQueue.cancelManual();const auto cancelledState=cancelledQueue.document();
 check(rejected([&]{selectedForFixture(cancelledRoot,cancelledRequest);})&&cancelledQueue.document()==cancelledState,"a cancelled accepted request cannot return a false queued receipt or restart through retry");
 const auto supersededRoot=base/L"superseded-worker";auto oldRequest=makeRequest(supersededRoot);Store supersededStore(supersededRoot);Queue supersededQueue(supersededRoot);supersededQueue.configure(false,"");
 auto oldChoice=selectedForFixture(supersededRoot,oldRequest);const auto oldSession=supersededQueue.start();auto oldTarget=supersededQueue.claim(oldSession);auto oldLease=supersededStore.begin(oldTarget,supersededQueue.document().value("manualRequestId",std::string{}));
 check(oldLease.value("acquired",false),"old selected worker owns a real Store lease before concurrent selection");
 const auto supersededCatalog=supersededRoot/L"cache"/L"jobs"/L"media-video-search"/L"steam-1336980.json";auto nextCatalog=read(supersededCatalog);nextCatalog["bindingRevision"]=oldChoice["bindingRevision"];nextCatalog["searchToken"]="next-catalog";atomicWrite(supersededCatalog,nextCatalog);
 auto nextRequest=oldRequest;nextRequest["bindingRevision"]=oldChoice["bindingRevision"];nextRequest["searchToken"]="next-catalog";auto newChoice=selectedForFixture(supersededRoot,nextRequest);
 const auto lateVideo=supersededRoot/L"late.mp4";{std::ofstream out(lateVideo,std::ios::binary);out.write("\0\0\0\x18" "ftypisom",12);}
 check(rejected([&]{supersededStore.publish(oldLease,lateVideo,false);}),"a superseded download cannot publish into the newer selected binding");
 supersededStore.fail(oldLease);check(supersededStore.resolve(nextRequest)["bindingRevision"]==newChoice["bindingRevision"],"late old failure cannot replace the newer choice");
 supersededQueue.result(oldSession,"steam-1336980",true);
 check(supersededQueue.document()["jobs"]["steam-1336980"]["state"]=="pending"&&supersededQueue.document()["active"].empty(),"old worker success cannot complete or erase the replacement queued request");
 supersededQueue.end(oldSession,"completed");check(manualRun(supersededQueue.document()),"old worker exit preserves the replacement manual request");
 const auto nextSession=supersededQueue.start();auto nextTarget=supersededQueue.claim(nextSession);
 check(!nextSession.empty()&&nextTarget["requestBindingRevision"]==newChoice["bindingRevision"],"replacement worker claims the actual latest selection revision");
 auto newLease=supersededStore.begin(nextTarget,supersededQueue.document().value("manualRequestId",std::string{}));check(newLease.value("acquired",false),"replacement request reacquires the lease without waiting for an obsolete timeout");
 for(const auto* fault:{"queue-full","manual-limit"}){
   const auto root=base/wide(fault);auto request=makeRequest(root);Store media(root);Queue q(root);const auto original=media.resolve(request);auto doc=q.document();
   if(std::string_view(fault)=="queue-full")for(int i=1;i<=10000;++i)doc["jobs"]["steam-"+std::to_string(i)]={{"appId",i},{"verified",true},{"state","pending"}};
   else {Json targets=Json::array();for(int i=1;i<=24;++i)targets.push_back({{"appId",i},{"verified",true}});q.enqueue(targets);for(int i=1;i<=24;++i)q.requestSupplement(true,"steam-"+std::to_string(i));doc=q.document();}
   atomicWrite(root/L"config"/L"game-media-downloads.json",doc);
   check(rejected([&]{selectedForFixture(root,request);})&&media.resolve(request)==original,"known queue/manual capacity failure is checked before editing the wallpaper");
 }
 for(const auto* blocked:{L"game-media-downloads.json",L"game-media-download-progress.json"}){
   const auto root=base/(std::wstring(L"write-recovery-")+blocked);auto request=makeRequest(root);Store media(root);Queue q(root);q.configure(false,"");const auto original=media.resolve(request);
   HANDLE block=CreateFileW((root/L"config"/blocked).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,0,nullptr);check(block!=INVALID_HANDLE_VALUE,"fault injection owns an isolated queue file without delete sharing");
   const bool failed=rejected([&]{selectedForFixture(root,request);});CloseHandle(block);
   check(failed&&media.resolve(request).value("bindingRevision",uint64_t{0})==original.value("bindingRevision",uint64_t{0})+1,"Store-success/queue-write-failure preserves the exact durable selection receipt");
   auto recovered=selectedForFixture(root,request);auto doc=q.document();
   check(recovered["bindingRevision"]==media.resolve(request)["bindingRevision"]&&doc["jobs"].contains("steam-1336980")&&scopedManual(doc),"same candidate recovers queue/index/progress write failure without another edit");
 }
 Json target={{"appId",570},{"verified",true},{"sourceTier",3},{"name","chosen"}};
 Json other={{"appId",620},{"verified",true},{"sourceTier",1},{"catalogSource","steam-native"},{"name","other installed game"}};
 Queue retired(base/L"retired");retired.enqueue(Json::array({{{"appId",620},{"verified",true},{"catalogSource","popular"}}}));check(retired.document()["jobs"].empty(),"retired popular inventory cannot create background jobs");
 Queue queue(base/L"scoped");queue.enqueue(Json::array({target,other}));queue.configure(false,"game-running");queue.requestCatalog();queue.requestSupplement(true,"steam-570");
 const auto initial=queue.document();check(scopedManual(initial),"candidate creates scoped one-time request");
 check(!initial.contains("inventoryRequestId")&&initial.value("inventoryAwaitUntil",int64_t{0})==0,"known selected target does not start full inventory scan or ten second wait");
 check(queue.snapshot().value("manualTotal",0)==1&&queue.snapshot().value("manualCompleted",-1)==0,"scoped progress counts the chosen target only");
 const auto deadline=initial["manualUntil"];const auto request=initial["manualRequestId"];queue.requestSupplement(true,"steam-570");check(queue.document()["manualUntil"]==deadline&&queue.document()["manualRequestId"]==request,"duplicate selected request is inert and does not extend ownership");
 const auto token=queue.start();check(!token.empty(),"explicit selected target runs with auto off and game soft pause");check(!queue.catalogDue(token),"selected video skips unrelated popular-catalog network work");
 const auto claimed=queue.claim(token);check(claimed.value("appId",0)==570,"chosen video runs before unrelated installed backlog");check(queue.claim(token).is_null(),"unrelated backlog never fills scoped lanes");
 queue.result(token,"steam-570",true);check(manualTargetsComplete(queue.document()),"one chosen completion ends the scoped batch");check(queue.snapshot().value("manualCompleted",0)==1,"scoped completion count is returned to both UIs");queue.end(token,"completed");
 check(!manualRun(queue.snapshot())&&queue.snapshot()["enabled"]==false,"one selected completion restores automatic-off state");check(queue.document()["jobs"]["steam-620"]["state"]=="pending","unrelated installed backlog stays untouched");check(queue.delay()==-1,"auto-off selected completion has no parked restart timer");
 Queue race(base/L"late");race.enqueue(Json::array({target,other}));race.configure(false,"");race.requestSupplement(true,"steam-570");const auto first=race.start();race.claim(first);race.result(first,"steam-570",true);
 race.requestSupplement(true,"steam-620");check(race.document()["manualUntil"]>now(),"second choice joins bounded request without extending deadline");race.end(first,"completed");check(manualRun(race.snapshot()),"old worker cannot clear a newly accepted choice at completion boundary");
 const auto second=race.start();check(race.claim(second).value("appId",0)==620,"late selected target gets its own next claim");race.result(second,"steam-620",true);race.end(second,"completed");check(!manualRun(race.snapshot()),"last selected completion releases scoped request");
 Queue battery(base/L"battery");battery.enqueue(Json::array({target}));battery.configure(false,"on-battery");battery.requestSupplement(true,"steam-570");check(battery.start().empty(),"scoped video selection preserves power protection");
 Queue bulk(base/L"bulk");bulk.enqueue(Json::array({target,other}));bulk.configure(false,"");bulk.requestSupplement(true);bulk.inventoryReady(bulk.snapshot().value("inventoryRequestId",std::string{}));bulk.requestSupplement(true,"steam-570");check(!scopedManual(bulk.document()),"selection within an explicit bulk request preserves bulk scope");const auto b=bulk.start();check(bulk.claim(b).value("appId",0)==570,"selection is preferred within a bulk request");bulk.result(b,"steam-570",true);check(bulk.claim(b).value("appId",0)==620,"bulk request retains other intended work");bulk.result(b,"steam-620",true);bulk.catalogResult(b,true);bulk.end(b,"completed");check(!manualRun(bulk.snapshot()),"bulk completion clears ownership even after accepting a selected priority");
 Store store(base/L"store");auto saved=store.registerEntry(target);saved["action"]="select-video";saved["selectedVideo"]={{"appId",570},{"url",url}};saved=store.edit(saved);
 const auto sample=base/L"sample.mp4";{std::ofstream out(sample,std::ios::binary);out.write("\0\0\0\x18" "ftypisom",12);}saved=store.publish(saved,sample,true);check(!saved.contains("selectedVideo"),"local imported video clears an obsolete online selection");
 saved["action"]="select-video";saved["selectedVideo"]={{"appId",570},{"url",url}};saved=store.edit(saved);saved["action"]="delete";saved["slot"]="dynamic";saved=store.edit(saved);check(!saved.contains("selectedVideo"),"deleting dynamic slot clears an obsolete choice");

 // A cached wallpaper is a fallback, not a receipt for a replacement choice.
 Store replacement(base/L"cached-choice");auto cached=replacement.registerEntry(target);
 const auto poster=base/L"cached.jpg";{std::ofstream out(poster,std::ios::binary);out.write("\xff\xd8\xff\xe0",4);}
 cached=replacement.publish(cached,poster,true);cached=replacement.publish(cached,sample,true);
 const auto oldAsset=cached["assets"]["dynamic"];
 cached["action"]="select-video";cached["selectedVideo"]={{"appId",570},{"url",url}};cached=replacement.edit(cached);
 auto downloading=replacement.begin(target);check(downloading.value("acquired",false),"replacement choice acquires work while retaining an existing wallpaper");
 downloading["reason"]="media-network-request-failed";auto failedChoice=replacement.fail(downloading);
 atomicWrite(base/L"cached-choice-failure.json",failedChoice);
 check(failedChoice.value("dynamicReady",false)&&failedChoice["assets"]["dynamic"]==oldAsset,"network failure preserves the old playable wallpaper");
 check(!complete(failedChoice,now()),"old playable wallpaper cannot complete a failed replacement choice");
 check(!replacement.begin(target).value("acquired",false),"failed replacement honors Store retry backoff");
 Queue replacementQueue(replacement.root());replacementQueue.enqueue(Json::array({target}));
 check(replacementQueue.document()["jobs"].contains("steam-570"),"failed cached replacement remains eligible for durable queue admission");
 auto durable=read(replacement.root()/L"config"/L"game-media.json");durable["entries"]["steam-570"]["retryAt"]=0;atomicWrite(replacement.root()/L"config"/L"game-media.json",durable);
 auto retried=replacement.begin(target);check(retried.value("acquired",false)&&retried["selectedVideo"]["url"]==url,"next admitted retry reacquires the exact selected video");
 auto published=replacement.publish(retried,sample,false);replacement.finish(published);
 const auto finished=replacement.resolve(target);
 check(finished["assets"]["dynamic"]!=oldAsset&&complete(finished,now()),"only successful replacement publication completes cached choice");
 check(!replacement.begin(target).value("acquired",false),"published replacement does not keep downloading on subsequent scans");
 // Older failed records consumed refreshRequested before reporting failure.
 durable=read(replacement.root()/L"config"/L"game-media.json");auto &legacyFailed=durable["entries"]["steam-570"];
 legacyFailed["refreshRequested"]=false;legacyFailed["taskSlots"]=Json::array({"dynamic"});legacyFailed["status"]="error";legacyFailed["retryAt"]=now()+60000;
 atomicWrite(replacement.root()/L"config"/L"game-media.json",durable);
 const auto recoveredChoice=replacement.resolve(target);check(!complete(recoveredChoice,now()),"previous-version failed choice with outstanding slot is not a completed default asset");
 check(!replacement.begin(target).value("acquired",false),"previous-version failed choice retains its retry deadline");
 durable["entries"]["steam-570"]["retryAt"]=0;atomicWrite(replacement.root()/L"config"/L"game-media.json",durable);
 auto recoveredLease=replacement.begin(target);check(recoveredLease.value("acquired",false),"previous-version failed choice recovers on its next eligible retry");
 replacement.finish(recoveredLease);check(!complete(replacement.resolve(target),now()),"interrupted replacement remains pending across lease release");

 const auto localVideo=[](const std::string& host){return host=="video.st.dl.eccdnx.com";};
 check(custom_steam_library::network_policy::acceleratedUrl(url,localVideo)=="https://video.st.dl.eccdnx.com/store_trailers/570/a/master.m3u8","enabled modern video route preserves exact AppID and selected trailer path");
 check(custom_steam_library::network_policy::acceleratedUrl(url,[](const std::string&){return false;})==url,"without an enabled local alias the canonical video URL remains authoritative");
 check(custom_steam_library::network_policy::acceleratedUrl(url,[](const std::string& host){return host=="steamvideo-a.akamaihd.net";})==url,"legacy video alias never rewrites modern AppID trailer paths into false 404s");
 check(custom_steam_library::network_policy::acceleratedUrl("https://store.steampowered.com/api/appdetails?appids=570",[](const std::string& host){return host=="steamstore-a.akamaihd.net";})=="https://steamstore-a.akamaihd.net/api/appdetails?appids=570","metadata and media reuse the existing explicitly enabled Steam acceleration policy");

 // A real selected trailer can keep transferring beyond three minutes.
 // Only its active explicit request may consume the unchanged game budget.
 const Json timedTarget={{"appId",570},{"verified",true}};
 Store timedStore(base/L"manual-time-budget");auto timedEntry=timedStore.registerEntry(timedTarget);timedEntry["action"]="select-video";timedEntry["selectedVideo"]={{"appId",570},{"url",url}};timedStore.edit(timedEntry);
 Queue timedQueue(timedStore.root());timedQueue.configure(false,"");timedQueue.enqueue(Json::array({timedTarget}));timedQueue.requestSupplement(true,"steam-570");const auto timedToken=timedQueue.start();auto timedJob=timedQueue.claim(timedToken);
 check(timedJob.value("attemptBudgetMs",int64_t{0})==automaticGameMs,"explicit selected video gets six minutes in one serial attempt without expanding the total game budget");
 check((std::min)(Limits{}.attempt,timedJob.value("attemptBudgetMs",uint64_t{0}))==uint64_t(automaticGameMs),"worker and supervisor common ceiling permits the explicit per-claim budget");
 auto strict=Limits{};strict.attempt=123;check((std::min)(strict.attempt,timedJob.value("attemptBudgetMs",uint64_t{0}))==123,"explicit shorter consumer timeout remains authoritative");
 timedQueue.update(timedToken,[](Json& state){state["active"]["steam-570"]["taskStartedAt"]=now()-190000;});timedQueue.result(timedToken,"steam-570",false,"media-network-read-failed");
 auto spent=timedQueue.document()["jobs"]["steam-570"].value("automaticElapsedMs",int64_t{0});check(spent>=190000&&spent<195000,"a longer manual attempt charges its full actual elapsed time instead of clipping to three minutes");
 timedQueue.update(timedToken,[](Json& state){state["jobs"]["steam-570"]["retryAt"]=0;});timedJob=timedQueue.claim(timedToken);
 check(timedJob.value("attemptBudgetMs",int64_t{0})==automaticGameMs-spent,"retry receives only the remainder of the unchanged cumulative game allowance");
 Queue automaticBudget(base/L"automatic-time-budget");automaticBudget.configure(true,"");automaticBudget.enqueue(Json::array({timedTarget}));const auto autoToken=automaticBudget.start();auto autoJob=automaticBudget.claim(autoToken);
 check(autoJob.value("attemptBudgetMs",int64_t{0})==automaticAttemptMs,"ordinary automatic work retains the original three-minute attempt ceiling");
 Store unscopedStore(base/L"unscoped-choice");auto unscoped=unscopedStore.registerEntry(timedTarget);unscoped["action"]="select-video";unscoped["selectedVideo"]={{"appId",570},{"url",url}};unscopedStore.edit(unscoped);Queue unscopedQueue(unscopedStore.root());unscopedQueue.configure(true,"");unscopedQueue.enqueue(Json::array({timedTarget}));const auto unscopedToken=unscopedQueue.start();
 check(unscopedQueue.claim(unscopedToken).value("attemptBudgetMs",int64_t{0})==automaticAttemptMs,"persisted choice alone cannot extend an automatic transfer without a live manual request");
 // Let the original supervisor reach its protocol gate using a fixed Ready receipt.
 namespace power=ymcc::sleeppower;
 static power::RevocationMirrors mirrors;
 static const power::task::Access access{
   [](power::SharedPowerV1* value,uint32_t bytes)->int{
     if(!value||bytes!=sizeof(*value))return 0;
     *value=power::SharedPowerV1{};value->generation=1;value->publicationRevision=1;
     value->flags=power::kKnown|power::kHardwareAllowed;return 1;
   },&mirrors,[]()noexcept -> power::remote::NativeRemoteTransport* {return nullptr;}
 };
 check(power::task::bind(access),"fixture shared power reader bound");
 const auto legacy=base/L"legacy";fs::create_directories(legacy);fs::copy_file(fs::absolute(argv[0]),legacy/L"CustomSteamLibrary.exe");atomicWrite(legacy/L"package-manifest.json",{{"backgroundSharedSleepProtocol",1},{"backgroundSteamSourceProtocol",1},{"backgroundMediaProtocol",1},{"backgroundCatalogProtocol",1},{"backgroundIdentityProtocol",1},{"backgroundVideoQualityPolicy",videoQualityPolicy},{"backgroundManualProtocol",1}});Queue oldQueue(legacy);oldQueue.enqueue(Json::array({target}));oldQueue.requestSupplement(true,"steam-570");
 {Controller owner(legacy,legacy/L"CustomSteamLibrary.exe",[](const Json&){},Limits{5000,10000,20000,50,0},ResourcePorts{[]{return 1;},[](uint64_t){return std::optional<double>{0};}});owner.background({{"enabled",false},{"pauseReason",""}});const auto start=GetTickCount64();while(GetTickCount64()-start<3000&&oldQueue.snapshot().value("reason",std::string{})!="download-video-selection-worker-upgrade-required")Sleep(20);check(oldQueue.snapshot().value("reason",std::string{})=="download-video-selection-worker-upgrade-required","old manual-capable child is not allowed to expand a scoped selection to full batch");check(oldQueue.snapshot().value("workerPid",DWORD{0})==0,"incompatible child remains unlaunched");}
 std::cout<<Json({{"ok",true},{"checks",checks},{"scope","production catalog selection, durable Queue/Controller and real isolated child refusal; no live cache, Steam, input or network"}}).dump()<<std::endl;return 0;
}catch(const std::exception& error){std::cerr<<error.what()<<std::endl;return 2;}}
