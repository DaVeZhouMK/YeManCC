#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "shared_game_media_download_supervisor.h"
#include "custom-steam-library/custom_steam_library_video_catalog.h"
#include <iostream>
using namespace ymcc::media;using namespace ymcc::media::downloads;
static int checks=0;static void check(bool ok,const char* why){++checks;if(!ok)throw std::runtime_error(why);}
static bool wait(const std::function<bool()>& fn,int duration=6000){auto start=GetTickCount64();do{if(fn())return true;Sleep(25);}while(GetTickCount64()-start<uint64_t(duration));return false;}
static int catalogSelectionProbe(const fs::path& base,const fs::path& capture={},bool catalogOnly=false){
 Json target={{"appId",570},{"name","fixture"},{"verified",true}};
 const std::string host="https://video.steamstatic.com/store_trailers/570/";Json data={{"steam_appid",570},{"name","Fixture"},{"type","game"},{"movies",Json::array({{{"name","Trailer A"},{"hls_h264",host+"a/master.m3u8"},{"thumbnail",host+"a.jpg"}},{{"name","Trailer B"},{"mp4",{{"480",host+"b/movie480.mp4"},{"max",host+"b/movie_max.mp4"}}}},{{"name","duplicate"},{"hls_h264",host+"a/master.m3u8"}},{{"name","bad"},{"hls_h264","https://untrusted.example/bad.m3u8"}}})}};
 const auto result=custom_steam_library::video_catalog::candidates(570,data);check(result["candidates"].size()==2,"real video catalog yields one selectable candidate per distinct official trailer");check(result["candidates"][1]["url"]==host+"b/movie480.mp4","candidate follows current 720/480 direct preference");check(result["candidates"][0]["previewUrl"]==host+"a.jpg","candidate exposes thumbnail without video decode");bool rejected=false;try{custom_steam_library::video_catalog::candidates(620,data);}catch(...){rejected=true;}check(rejected,"wrong official AppID cannot supply candidate");data["movies"]=Json::array();check(custom_steam_library::video_catalog::candidates(570,data)["candidates"].empty(),"no movies yields explicit empty list");
 Store store(base/L"selection");auto entry=store.registerEntry(target);auto choice=entry;choice["action"]="select-video";choice["selectedVideo"]={{"appId",570},{"url",host+"a/master.m3u8"}};entry=store.edit(choice);check(entry.value("refreshRequested",false)&&entry["selectedVideo"]["url"]==host+"a/master.m3u8","selecting candidate stores durable targeted refresh");Queue selected(store.root());selected.enqueue(Json::array({target}));check(selected.document()["jobs"]["steam-570"]["selectedVideo"]["url"]==host+"a/master.m3u8","chosen trailer survives production queue admission");
 auto qualityCatalog=result;qualityCatalog["entryKey"]=entry["key"];qualityCatalog["bindingRevision"]=entry["bindingRevision"];qualityCatalog["searchToken"]="owned-quality-check";qualityCatalog["createdAt"]=now();
 const auto qualityChoice=custom_steam_library::video_catalog::selection(entry,qualityCatalog,{{"candidateId","1"},{"searchToken","owned-quality-check"},{"bindingRevision",entry["bindingRevision"]},{"preferredHeight",1080}},now());
 check(qualityChoice["url"]==host+"b/movie_max.mp4","explicit HD choice preserves original maximum-quality source");
 Json demo={{"steam_appid",570},{"name","Playable demo"},{"type","demo"},{"header_image",host+"demo.jpg"},{"movies",Json::array({{{"name","Demo trailer"},{"mp4",{{"720",host+"demo/movie720.mp4"},{"1080",host+"demo/movie1080.mp4"}}}}})}};
 Json rows=Json::array();bool demosAccepted=true;
 const auto probe=[&](const char* label,int id,const Json& value,size_t expected){try{const auto result=custom_steam_library::video_catalog::candidates(id,value);const bool ok=result.value("appId",0)==id&&result["candidates"].size()==expected;rows.push_back({{"case",label},{"passed",ok},{"catalog",result}});demosAccepted=demosAccepted&&ok;}catch(const std::exception& error){rows.push_back({{"case",label},{"passed",false},{"error",error.what()}});demosAccepted=false;}};
 probe("demo-with-movies",570,demo,1);auto empty=demo;empty["movies"]=Json::array();probe("demo-empty",570,empty,0);
 if(!capture.empty()){const auto document=read(capture);probe("captured-demo-empty",3551360,document.at("3551360").at("data"),0);}
 Json controls=Json::array();for(const auto* kind:{"music","dlc","application","unknown"}){auto denied=demo;denied["type"]=kind;bool refused=false;try{custom_steam_library::video_catalog::candidates(570,denied);}catch(...){refused=true;}controls.push_back({{"type",kind},{"passed",refused}});}
 bool wrongId=false;try{custom_steam_library::video_catalog::candidates(620,demo);}catch(...){wrongId=true;}controls.push_back({{"case","wrong-demo-id"},{"passed",wrongId}});
 auto malformed=demo;malformed["movies"]=Json::object();bool badMovies=false;try{custom_steam_library::video_catalog::candidates(570,malformed);}catch(...){badMovies=true;}controls.push_back({{"case","invalid-movies"},{"passed",badMovies}});
 atomicWrite(base/L"demo-catalog-observations.json",{{"rows",rows},{"controls",controls},{"originalChecksBeforeDemo",checks}});
 check(controls.size()==6&&std::all_of(controls.begin(),controls.end(),[](const Json& x){return x.value("passed",false);}),"Demo catalog relaxed non-game AppID or malformed-movie gates");
 check(demosAccepted,"Demo video catalog rejects playable demo metadata");
 Store demoStore(base/L"demo-selection");auto demoEntry=demoStore.registerEntry(target);auto catalog=rows[0]["catalog"];catalog["entryKey"]=demoEntry["key"];catalog["bindingRevision"]=demoEntry["bindingRevision"];catalog["searchToken"]="owned-demo-search";catalog["createdAt"]=now();
 const Json request={{"candidateId","0"},{"searchToken","owned-demo-search"},{"bindingRevision",demoEntry["bindingRevision"]},{"preferredHeight",1080}};
 const auto chosen=custom_steam_library::video_catalog::selection(demoEntry,catalog,request,now());check(chosen["appId"]==570&&chosen["url"]==host+"demo/movie1080.mp4","Demo catalog loses exact AppID or requested direct quality");
 auto saved=demoEntry;saved["action"]="select-video";saved["selectedVideo"]=chosen;saved["selectedVideo"]["selectionToken"]="owned-demo-budget-selection";demoEntry=demoStore.edit(saved);Queue demoQueue(demoStore.root());demoQueue.enqueue(Json::array({target}));
 check(demoEntry.value("refreshRequested",false)&&demoQueue.document()["jobs"]["steam-570"]["selectedVideo"]["url"]==chosen["url"],"Demo catalog choice fails durable Store/Queue admission");
 const std::string key="steam-570";
 check(downloadGameBudget(demoQueue.document(),key,demoQueue.document()["jobs"][key])==automaticGameMs,"automatic selected source keeps ordinary total budget");
 demoQueue.requestSupplement(true,key);
 auto token=demoQueue.start();
 demoQueue.update(token,[](Json& j){j["workerPid"]=GetCurrentProcessId();j["workerBirth"]=processBirthToken(GetCurrentProcessId());});
 auto claim=demoQueue.claim(token);
 check(claim.value("attemptBudgetMs",int64_t{0})==manualVideoAttemptMs,"bound manual video keeps six-minute per-attempt limit");
 auto budgetState=demoQueue.document();++budgetState["manualTargetRevisions"][key].get_ref<Json::number_unsigned_t&>();
 check(downloadGameBudget(budgetState,key,budgetState["jobs"][key])==automaticGameMs,"obsolete selection revision cannot extend retry budget");
 const auto exhaustAttempt=[&](const std::string& session){
  demoQueue.update(session,[&](Json& j){j["active"][key]["taskStartedAt"]=now()-manualVideoAttemptMs;});
  demoQueue.result(session,key,false,"media-task-time-budget");
 };
 demoQueue.update(token,[&](Json& j){j["active"][key]["taskStartedAt"]=now()-manualVideoAttemptMs;});
 const auto expiredClaim=demoQueue.document()["active"][key];
 demoQueue.recover(token,"media-task-time-budget",key,&expiredClaim);
 auto job=demoQueue.document()["jobs"][key];
 check(job.value("automaticElapsedMs",int64_t{0})==manualVideoAttemptMs&&!job.value("autoStopped",true),"supervisor timeout keeps the selected retry pending");
 check(manualRun(demoQueue.document()),"supervisor recovery preserves the same manual request");
 check(demoQueue.update(token,[&](Json& j){j["jobs"][key]["retryAt"]=now();}),"fixture advances the persisted backoff clock");
 token=demoQueue.start();
 check(!token.empty(),"due selected retry starts the next worker session");
 demoQueue.update(token,[&](Json& j){j["workerPid"]=GetCurrentProcessId();j["workerBirth"]=processBirthToken(GetCurrentProcessId());});
 check(demoQueue.claim(token).value("attemptBudgetMs",int64_t{0})==manualVideoAttemptMs,"second session can claim the same exact selection after its backoff");
 exhaustAttempt(token);
 job=demoQueue.document()["jobs"][key];
 check(job.value("automaticElapsedMs",int64_t{0})==manualSelectedVideoTotalMs&&job.value("autoStopped",false),"second complete timeout exhausts the bounded selected budget");
 demoQueue.end(token,"deferred");
 auto retired=request;retired["searchToken"]="retired";bool stale=false;try{custom_steam_library::video_catalog::selection(demoEntry,catalog,retired,now());}catch(...){stale=true;}check(stale,"Demo catalog accepted retired search or stale entry revision");
 Json catalogReport={{"ok",true},{"checks",checks},{"selection",catalogOnly?"catalog-only":"full-manual"},{"demoCases",rows},{"controls",controls},{"selectedVideo",chosen},{"scope",catalogOnly?"original candidate parser/selection/Store/Queue; no Controller child loop, HTTP or installed state":"production Queue/Controller/Supervisor with real isolated owned children; official candidate parser and durable selection, no live cache/Steam/network mutation"}};atomicWrite(base/L"catalog-result.json",catalogReport);std::cout<<catalogReport.dump()<<std::endl;return 0;
}
static int manualReceiptProbe(const fs::path& base){
 Queue q(base);
 Controller owner(base,base/L"no-worker.exe",[](const Json&){});
 const auto receipt=[](const Json& reply,const char* action,const std::string& id){
  return !id.empty()&&reply.value("manualReceipt",Json{})==Json{{"action",action},{"requestId",id}};
 };
 const auto stop=[&](const Json& id){return owner.background({{"cancelManual",true},{"expectedManualRequestId",id}});};
 const auto policy=owner.background({{"enabled",false},{"pauseReason","fixture-hard-pause"}});
 check(!policy.contains("manualReceipt"),"policy reply has no manual receipt");
 check(!stop("not-running").contains("manualReceipt"),"idle stop has no receipt");

 const auto first=owner.background({{"manual",true}});
 const auto id=stringField(first,"manualRequestId");
 const auto durable=q.document();
 check(receipt(first,"start",id)&&manualRun(durable)&&stringField(durable,"manualRequestId")==id,
       "start acknowledges the exact durable manual request exposed by status");
 const auto duplicate=owner.background({{"manual",true}});
 check(!duplicate.contains("manualReceipt")&&duplicate.at("manualRequestId")==id&&
       duplicate.at("manualUntil")==durable.at("manualUntil")&&duplicate.at("inventoryRequestId")==durable.at("inventoryRequestId"),
       "duplicate start cannot acknowledge or extend the existing request");
 check(receipt(stop(id),"cancel",id)&&q.document().at("manualState")=="cancelled"&&q.document().at("manualUntil")==0,
       "matching stop acknowledges a durable cancellation");
 check(!stop(id).contains("manualReceipt"),"duplicate matched stop has no receipt");

 const auto next=owner.background({{"manual",true}});
 const auto nextId=stringField(next,"manualRequestId");
 check(nextId!=id&&receipt(next,"start",nextId),"successor owns a different receipt ID");
 for(const auto& stale:{Json(id),Json(""),Json(12),Json(nullptr)}){
  const auto reply=stop(stale);
  const auto unchanged=q.document();
  check(!reply.contains("manualReceipt")&&unchanged.at("manualRequestId")==nextId&&
        unchanged.at("manualUntil")==next.at("manualUntil")&&unchanged.at("manualState")=="requested",
        "stale or invalid expected ID neither acknowledges nor cancels the successor");
 }
 const auto legacy=owner.background({{"cancelManual",true}});
 check(receipt(legacy,"cancel",nextId)&&q.document().at("manualUntil")==0,
       "omitting the expected ID retains legacy cancellation");

 // Simulate a separate queue writer at the existing post-operation demand gate.
 // The status and receipt in one reply must then refer to different requests.
 int demandReads=0;
 std::string acceptedId,successorId;
 steamDemand::setForegroundReader([&]{
  if(++demandReads==3){
   acceptedId=stringField(q.document(),"manualRequestId");
   q.cancelManual();
   successorId=q.requestSupplement(true);
  }
  return Json{{"source","native-steam-bigpicture-foreground"},{"known",true},{"foreground",true},
              {"current",true},{"mode","bigpicture"},{"pid",1},{"birth","1"},{"window","1"},
              {"ownerEpoch","fixture"},{"revision",1}};
 });
 const auto raced=owner.background({{"manual",true},{"demandConsumer","steam"},{"demandEpoch","fixture"},{"demandRevision",1}});
 steamDemand::setForegroundReader({});
 check(demandReads==3&&acceptedId!=successorId&&receipt(raced,"start",acceptedId)&&
       !successorId.empty()&&raced.at("manualRequestId")==successorId,
       "reply acknowledges this command even when its status already belongs to a successor");
 check(receipt(stop(successorId),"cancel",successorId),"successor can be cancelled by its own exact ID");
 const auto snapshot=owner.snapshot();
 check(!snapshot.contains("manualReceipt")&&snapshot.at("manualRequestId")==successorId&&
       !q.document().contains("manualReceipt")&&!read(base/L"config"/L"game-media-download-progress.json").contains("manualReceipt"),
       "snapshots and both durable files never carry command receipts");
 check(snapshot.value("workerPid",DWORD{0})==0&&!snapshot.value("enabled",true),
       "fixture remains paused without a worker or a changed automatic switch");
 Json result={{"ok",true},{"checks",checks},{"selection","manual-receipt-only"},{"firstRequestId",id},
              {"retiredRequestId",nextId},{"racedReply",raced.at("manualReceipt")},{"racedStatusRequestId",successorId}};
 atomicWrite(base/L"manual-receipt-result.json",result);std::cout<<result.dump()<<std::endl;return 0;
}
int wmain(int argc,wchar_t**argv){try{
 if(argc==5&&std::wstring_view(argv[1])==L"--media-background"){
  Queue q(custom_steam_library::configuredDataRoot());const auto token=utf8(argv[4]);q.update(token,[](Json& j){j["workerPid"]=GetCurrentProcessId();j["workerBirth"]=processBirthToken(GetCurrentProcessId());});
  const auto job=q.claim(token);if(job.is_null())return 10;const auto mode=read(q.root()/L"fixture.json").value("mode",std::string{});if(mode=="stall")Sleep(INFINITE);
  q.result(token,job["key"],true);q.catalogResult(token,true,{},0);q.end(token,"completed");return 0;
 }
 const bool catalogOnly=(argc==3||argc==4)&&std::wstring_view(argv[2])==L"--catalog-only";
 const bool receiptOnly=argc==3&&std::wstring_view(argv[2])==L"--manual-receipt-only";
 if(argc!=2&&!catalogOnly&&!receiptOnly)throw std::runtime_error("fresh root required");const auto base=fs::absolute(argv[1]);if(fs::exists(base))throw std::runtime_error("exists");fs::create_directories(base);const auto self=fs::absolute(argv[0]);
 if(catalogOnly)return catalogSelectionProbe(base,argc==4?fs::absolute(argv[3]):fs::path{},true);
 if(receiptOnly)return manualReceiptProbe(base);
 Json target={{"appId",570},{"name","fixture"},{"verified",true}};
 for(const auto* mode:{"manual","battery","startup","cancel","legacy"}){
  const auto root=base/wide(mode);Queue q(root);q.enqueue(Json::array({target}));q.configure(false,"game-running",15);fs::copy_file(self,root/L"CustomSteamLibrary.exe");atomicWrite(root/L"fixture.json",{{"mode",std::string(mode)=="cancel"?"stall":"complete"}});atomicWrite(root/L"package-manifest.json",{{"backgroundMediaProtocol",1},{"backgroundCatalogProtocol",1},{"backgroundIdentityProtocol",1},{"backgroundVideoQualityPolicy",2},{"backgroundManualProtocol",std::string(mode)=="legacy"?0:1}});
  SetEnvironmentVariableW(L"YEMAN_STEAM_BIG_PICTURE_DATA_ROOT",root.c_str());std::atomic<int> cpuReads{0};
  {Controller owner(root,root/L"CustomSteamLibrary.exe",[](const Json&){},Limits{5000,10000,20000,50,std::string(mode)=="startup"?uint64_t{3600000}:uint64_t{0}},ResourcePorts{[&]{return std::string(mode)=="battery"?0:1;},[&](uint64_t){++cpuReads;return std::optional<double>{100};}});
   owner.background({{"enabled",false},{"pauseReason","game-running"}});Sleep(100);check(q.snapshot().value("workerPid",DWORD{0})==0,"automatic-off/game-running creates no helper");
   owner.background({{"manual",true}});check(q.snapshot().value("workerPid",DWORD{0})==0,"manual request waits for one inventory return before claiming old queue");owner.background({{"targets",Json::array()},{"inventoryRequestId",q.snapshot()["inventoryRequestId"]}});const auto request=q.snapshot().value("manualRequestId",std::string{});check(!request.empty(),"button creates bounded explicit request");
   if(std::string(mode)=="manual"){
    check(wait([&]{return q.snapshot().value("manualState",std::string{})=="completed";}),"manual request bypasses game/CPU and completes through real owned child");check(!q.snapshot().value("enabled",true),"one-time request never enables automatic downloads");check(!manualRun(q.snapshot()),"manual privilege ends with completed batch");check(q.snapshot().value("workerPid",DWORD{1})==0,"completed request parks no child");check(cpuReads==0,"manual run does not sample CPU repeatedly");
   }else if(std::string(mode)=="battery"||std::string(mode)=="startup"){
    check(wait([&]{return q.snapshot().value("resourcePauseReason",std::string{})==(std::string(mode)=="battery"?"on-battery":"startup-protection");}),"hard power/startup gate stays enforced for manual mode");check(q.snapshot().value("workerPid",DWORD{0})==0,"protected manual request creates no child");check(cpuReads==0,"hard-gated request consumes no CPU polling");owner.background({{"cancelManual",true}});
   }else if(std::string(mode)=="cancel"){
    check(wait([&]{return q.snapshot().value("workerPid",DWORD{0})>0;}),"manual worker starts");const auto pid=q.snapshot().value("workerPid",DWORD{0});HANDLE child=OpenProcess(SYNCHRONIZE,FALSE,pid);owner.background({{"cancelManual",true}});check(child&&WaitForSingleObject(child,3000)==WAIT_OBJECT_0,"cancel kills exactly the owned worker");if(child)CloseHandle(child);check(!manualRun(q.snapshot()),"cancel revokes manual gates");
   }else{check(wait([&]{return q.snapshot().value("manualState",std::string{})=="component-upgrade-required";}),"old worker receives explicit upgrade result instead of unsupported manual run");check(q.snapshot().value("workerPid",DWORD{0})==0,"old manual-incompatible worker never launched");}
  }
 }
 // Manual repeat is idempotent and retains configured protection/preferences.
 Queue q(base/L"idempotent");q.configure(false,"game-running");q.requestSupplement(true);auto s=q.snapshot();auto rev=s.value("statusRevision",uint64_t{0});for(int n=0;n<100;n++)q.requestSupplement(true);check(q.snapshot().value("statusRevision",uint64_t{0})==rev,"repeated request does not rewrite queue or extend expiry");check(!q.snapshot().value("enabled",true),"manual leaves saved switch untouched");q.cancelManual();check(q.delay()==-1,"cancel restores original automatic-off sleep");
 Json ordered={{"confirmed",{{"sourceTier",2},{"catalogSource","ymcc-confirmed"}}},{"added",{{"sourceTier",2},{"catalogSource","steam-shortcut"},{"identityPending",true}}}};Json active={{"added-active",{{"sourceTier",2},{"catalogSource","steam-shortcut"},{"identityPending",true}}}};check(nextKey(ordered,now(),&active).empty(),"unadded confirmed games wait while added-Steam identity is in progress");ordered["added"]["retryAt"]=now()+60000;active=Json::object();check(nextKey(ordered,now(),&active)=="confirmed","deferred/unavailable higher tier does not starve lower tier forever");
 return catalogSelectionProbe(base);
}catch(const std::exception&e){std::cerr<<e.what()<<std::endl;return 2;}}
