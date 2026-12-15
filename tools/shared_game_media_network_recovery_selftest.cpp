#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "shared_game_media_video_request.h"
#include <iostream>

using namespace ymcc::media;
using namespace ymcc::media::downloads;

static void checkSelectedRetry(const fs::path& root, const std::string& reason, bool expected, bool transferred = true) {
  Store store(root);
  Queue queue(root);
  const auto entry = store.registerEntry({{"appId",3259780},{"verified",true}});
  const std::string key = "steam-3259780";
  const auto revision = entry.at("bindingRevision");
  atomicWrite(root/L"cache"/L"jobs"/L"media-video-search"/L"steam-3259780.json",
      {{"entryKey",key},{"appId",3259780},{"bindingRevision",revision},{"searchToken","original"},
       {"createdAt",now()},{"nativePowerPublication","fixture"},
       {"candidates",Json::array({{{"id","0"},{"url","https://video.akamai.steamstatic.com/store_trailers/3259780/trailer.m3u8"}}})}});
  selectVideoForDownload(root,{{"key",key},{"appId",3259780},{"bindingRevision",revision},
      {"searchToken","original"},{"candidateId","0"}},{},[]{return true;},"fixture");
  const auto token = queue.start();
  const auto claim = queue.claim(token);
  if (claim.is_null() || !queue.progress(token,key,transferred ? "downloading" : "resolving",1048576,0))
    throw std::runtime_error("could not report selected download progress");
  const auto before = queue.document();
  queue.recover(token,reason,key,&claim);
  const auto after = queue.document();
  const auto& job = after.at("jobs").at(key);
  if (job.at("attempts") != 1 || job.at("lastError") != reason ||
      after.at("manualRequestId") != before.at("manualRequestId") ||
      job.at("selectedVideo") != before.at("jobs").at(key).at("selectedVideo") ||
      after.at("manualUntil") != (expected ? before.at("manualUntil") : Json(0))) {
    std::cerr << reason << " before=" << before.at("manualUntil") << " after=" << after.at("manualUntil") << '\n';
    throw std::runtime_error("unexpected selected retry state");
  }
  if(reason=="media-http-425"){
    if(queue.delay()<=0||!queue.start().empty())throw std::runtime_error("425 bypassed retry delay");
    if(!queue.update(token,[&](Json& j){j["jobs"][key]["retryAt"]=now()-1;}))
      throw std::runtime_error("could not advance fixture deadline");
    Queue reopened(root);
    const auto next=reopened.start();
    if(next.empty()||next==token||!reopened.canLaunchSelectedVideoWithoutSteamSource(next))
      throw std::runtime_error("425 did not resume the scoped selection after restart");
    const auto retry=reopened.claim(next);
    if(stringField(retry,"key")!=key||retry.at("selectedVideo")!=claim.at("selectedVideo")||
       retry.at("attempts")!=1||reopened.document().at("manualUntil")!=before.at("manualUntil"))
      throw std::runtime_error("425 retry changed the video or refunded its budget");
    reopened.result(next,key,true);
    reopened.end(next,"completed");
    if(manualRun(reopened.document())||!reopened.start().empty())throw std::runtime_error("425 retry loop");
  }
}

static bool interruptedSibling(const fs::path& root,std::string_view scenario){
  const bool exhausted=scenario=="exhausted",transfer=scenario=="transfer";
  Store store(root);Queue q(root);q.configure(false,"");
  for(const int id:{3259780,3846830}){
    const auto key="steam-"+std::to_string(id);
    const auto entry=store.registerEntry({{"appId",id},{"verified",true}});
    const auto url="https://video.akamai.steamstatic.com/store_trailers/"+std::to_string(id)+"/trailer.m3u8";
    atomicWrite(root/L"cache"/L"jobs"/L"media-video-search"/wide(key+".json"),
      {{"entryKey",key},{"appId",id},{"bindingRevision",entry.at("bindingRevision")},{"searchToken",key},
       {"createdAt",now()},{"nativePowerPublication","fixture"},{"candidates",Json::array({{{"id","0"},{"url",url}}})}});
    selectVideoForDownload(root,{{"key",key},{"appId",id},{"bindingRevision",entry.at("bindingRevision")},
      {"searchToken",key},{"candidateId","0"}},{},[]{return true;},"fixture");
  }
  const auto session=q.start();const auto first=q.claim(session),second=q.claim(session);
  const auto bad=stringField(first,"key"),good=stringField(second,"key");
  if(good.empty()||bad.empty()||good==bad)throw std::runtime_error("pair not active");
  if(exhausted)q.update(session,[&](Json& j){j["jobs"][bad]["attempts"]=automaticAttemptLimit-1;});
  if(!q.progress(session,bad,exhausted||transfer?"downloading":"resolving",2048,0)||
     !q.progress(session,good,"downloading",1048576,0))throw std::runtime_error("pair progress");
  const auto before=q.document();
  auto expired=first;
  if(scenario=="cancelled")q.cancelManual(stringField(before,"manualRequestId"));
  if(scenario=="edited"){
    auto edit=store.resolve({{"key",good}});edit["action"]="rename";edit["name"]="changed binding";store.edit(edit);
  }
  if(scenario=="stale")expired["taskStartedAt"]=first.at("taskStartedAt").get<int64_t>()-1;
  q.recover(session,"worker-stalled",bad,&expired);
  const auto after=q.document();
  atomicWrite(root/L"watchdog.json",{{"before",before},{"after",after},{"failed",bad},{"interrupted",good}});
  if(scenario=="cancelled"||scenario=="edited"||scenario=="stale")
    return !manualRun(after)&&q.start().empty()&&after["jobs"][good]["attempts"]==0&&
           (scenario!="stale"||after["jobs"][bad]["attempts"]==0);
  if(after["jobs"][bad]["attempts"]!=(exhausted?automaticAttemptLimit:1)||
     after["jobs"][good]["attempts"]!=0||after["jobs"][good]["state"]!="pending"||
     after["manualUntil"]!=before["manualUntil"]||after["manualRequestId"]!=before["manualRequestId"]||
     !manualRun(after)||after["enabled"]!=false)return false;
  const auto next=q.start();
  if(next.empty()||!q.canLaunchSelectedVideoWithoutSteamSource(next)||stringField(q.claim(next),"key")!=good)return false;
  if(transfer&&(!manualTarget(after,bad)||after["jobs"][bad]["retryAt"].get<int64_t>()<=now()||!q.claim(next).is_null()))return false;
  q.update(next,[&](Json& j){j["jobs"][bad]["retryAt"]=now()-1;});
  if(transfer){
    if(stringField(q.claim(next),"key")!=bad)return false;
    q.result(next,bad,true);
  }else if(!q.claim(next).is_null())throw std::runtime_error("failed selection borrowed sibling's manual window");
  q.result(next,good,true);q.end(next,"completed");
  return !manualRun(q.document())&&q.start().empty();
}

static void interruptedSelection(const fs::path& root) {
  const std::string key="steam-524220";
  const Json choice={{"appId",524220},{"selectionToken","owned"},
    {"url","https://video.akamai.steamstatic.com/store_trailers/524220/trailer.m3u8"}};
  const Json target={{"appId",524220},{"verified",true},{"catalogSource","steam-native"},{"sourceTier",1}};
  const auto time=now();
  const Json entry={{"key",key},{"appId",524220},{"identityVerified",true},{"bindingRevision",5},
    {"refreshRequested",true},{"refreshSlot","dynamic"},{"selectedVideo",choice},{"error","media-task-time-budget"},
    {"updatedAt",time-networkRecoveryCooldownMs-1000},{"retryAt",time-1000}};
  auto job=target;
  job.update(Json{{"selectedVideo",choice},{"requestBindingRevision",5},{"state","unavailable"},{"autoStopped",true},
     {"attempts",2},{"automaticElapsedMs",702948},{"lastError","download-worker-exited-1073807364"},
     {"stopReason","download-worker-exited-1073807364"}});
  const auto reject=[&](Json changed,const char* name){
    auto row=job;
    if(recoverPendingSelection(key,row,changed,time)||row!=job)throw std::runtime_error(name);
  };
  auto changed=entry;changed["bindingRevision"]=6;reject(changed,"stale binding");
  changed=entry;changed["selectedVideo"]["selectionToken"]="other";reject(changed,"replaced selection");
  changed=entry;changed["manualSlots"]={{"dynamic",true}};reject(changed,"manual video");
  changed=entry;changed["deletedSlots"]={{"dynamic",true}};reject(changed,"deleted video");
  changed=entry;changed["leaseUntil"]=time+60000;reject(changed,"owned slot");
  changed=entry;changed["error"]="media-video-selection-expired";reject(changed,"terminal failure");
  changed=entry;changed["refreshSlot"]="static";reject(changed,"unrelated static change");
  changed=entry;changed["error"]="";reject(changed,"process exit alone");
  auto cooling=job;changed=entry;changed["retryAt"]=time+sessionMs;
  if(!recoverPendingSelection(key,cooling,changed,time)||cooling["retryAt"]!=changed["retryAt"])
    throw std::runtime_error("lost existing cooldown");
  atomicWrite(root/L"config"/L"game-media.json",{{"schemaVersion",1},{"entries",{{key,entry}}}});
  atomicWrite(root/L"config"/L"game-media-downloads.json",{{"schemaVersion",1},{"enabled",false},{"jobs",{{key,job}}}});
  const auto targets=Json::array({target});
  Queue q(root);q.enqueue(targets);
  if(q.document()["jobs"][key]["state"]!="unavailable")throw std::runtime_error("disabled auto rearmed");
  q.configure(true,"");q.enqueue(targets);
  const auto ready=q.document();const auto& pending=ready["jobs"][key];
  if(manualRun(ready)||pending.at("state")!="pending"||pending.at("networkRecoveryUsed")!=true||
     pending.at("selectedVideo")!=choice||q.delay()!=0)throw std::runtime_error("automatic selection recovery");
  const auto session=q.start();const auto claim=q.claim(session);
  if(claim.is_null()||claim.at("attemptBudgetMs")!=automaticAttemptMs||q.currentManualVideoSelection(session,claim))
    throw std::runtime_error("expired manual privileges reactivated");
  q.result(session,key,false,"media-http-503");q.end(session,"deferred");
  Queue restarted(root);restarted.enqueue(targets);restarted.enqueue(targets);
  const auto stopped=restarted.document()["jobs"][key];
  if(stopped.at("state")!="unavailable"||stopped.at("networkRecoveryUsed")!=true||restarted.delay()!=-1)
    throw std::runtime_error("selection recovery loop");
}

static int64_t failBackgroundLease(const fs::path& root,Json claim) {
  Store store(root);
  claim["demandConsumer"]="background";
  auto lease=store.begin(claim);
  if(!lease.value("acquired",false))throw std::runtime_error("missing background lease");
  lease["reason"]="media-network-request-failed-12002";
  const auto due=store.fail(lease).at("retryAt").get<int64_t>();
  if(due<=now())throw std::runtime_error("missing store cooldown");
  return due;
}

static void checkCacheDeadline(const fs::path& root,const std::string& key,int64_t due){
  Queue reopened(root);
  const auto job=reopened.document().at("jobs").at(key);
  if(job.at("state")!="pending"||job.at("retryAt")!=due||
     reopened.snapshot().at("nextDueAt")!=due||reopened.delay()<=0||!reopened.start().empty())
    throw std::runtime_error("recovery launched before the cache deadline: "+root.filename().string());
}

// Two games, two sessions. An explicit request may prove the local route
// works again, but only automatic admission may run the earlier game.
static void restoredRoute(const fs::path& root,const std::string& scenario,bool expected) {
  using Net=MediaNetworkObservation;
  const bool metadata=scenario.starts_with("metadata-");
  int64_t cacheDue=0;
  const std::string old="steam-1172470",other="steam-3259780";
  Json row={{"appId",1172470},{"verified",true},{"state","pending"},{"attempts",2},
            {"networkRecoveryUsed",true},{"catalogSource","steam-native"}};
  if(scenario=="selected")row["selectedVideo"]={{"appId",1172470},{"selectionToken","preserve"}};
  const auto path=root/L"config"/L"game-media-downloads.json";
  atomicWrite(path,{{"schemaVersion",1},{"enabled",true},{"jobs",{{old,row}}}});
  Queue queue(root);
  const auto fail=[&]{
    const auto token=queue.start();
    const auto claim=queue.claim(token);
    if(stringField(claim,"key")!=old||manualRun(queue.document()))throw std::runtime_error("expected ordinary claim");
    Net failed;failed.taskStartedAt=claim.at("taskStartedAt");
    auto& direct=failed.routes[metadata?Net::storeNative:Net::videoNative];
    direct.requests=1;
    direct.lastWin32=12002;
    if(scenario=="metadata-local")failed.routes[Net::storeLocal]={1,1,0,1000};
    if(scenario=="metadata-art")failed.routes[Net::artNative].requests=1;
    if(scenario=="already-local")failed.routes[Net::videoLocal]={1,1,0,100000};
    if(scenario=="native-loopback")failed.routes[Net::videoNative].loopbackPeers=1;
    const auto error=scenario=="rate-limit"?"media-http-429":"media-network-request-failed-12002";
    if(scenario.ends_with("-deadline"))cacheDue=failBackgroundLease(root,claim);
    queue.result(token,old,false,error,cacheDue,{}, {}, {},metadata?TimeoutStage::metadata:TimeoutStage::transfer,nullptr,{},&failed);
    queue.end(token,"completed");
    if(queue.delay()!=-1)throw std::runtime_error("stopped job woke without a new transfer");
  };
  const auto succeed=[&]{
    queue.enqueue(Json::array({{{"appId",3259780},{"verified",true},{"catalogSource","steam-native"}}}));
    if(scenario=="disabled")queue.configure(false,"");
    queue.requestSupplement(true,other);
    Sleep(16);
    const auto token=queue.start();
    const auto claim=queue.claim(token);
    if(stringField(claim,"key")!=other)throw std::runtime_error("missing scoped manual claim");
    Net ok;ok.taskStartedAt=claim.at("taskStartedAt");
    if(scenario=="stale")--ok.taskStartedAt;
    auto& stats=ok.routes[scenario=="store"||(metadata&&scenario!="metadata-video")?Net::storeLocal:Net::videoLocal];
    stats.requests=1;stats.loopbackPeers=scenario=="unknown"?0:1;stats.bytes=1048576;stats.lastStatus=200;
    if(scenario=="metadata-mixed")ok.routes[Net::storeNative]={1,0,1,100000};
    if(scenario=="metadata-empty")stats.bytes=0;
    if(scenario=="metadata-fallback")stats.lastWin32=12002;
    if(scenario=="mixed")ok.routes[Net::videoNative]={1,0,1,100000};
    if(scenario=="empty")stats.bytes=0;
    if(scenario.starts_with("alias-timeout-")){
      stats.requests=5;stats.loopbackPeers=4;stats.lastWin32=12002;
      stats.recoveredAliasTimeouts=1;
      if(scenario=="alias-timeout-no-proof")stats.recoveredAliasTimeouts=0;
      if(scenario=="alias-timeout-unknown")--stats.loopbackPeers;
      if(scenario=="alias-timeout-other")stats.otherPeers=1;
      if(scenario=="alias-timeout-mixed")ok.routes[Net::videoNative]={1,0,1,1000};
      if(scenario=="alias-timeout-probe")ok.probeAccepted=true;
      if(scenario=="alias-timeout-no-bytes")stats.bytes=0;
    }
    queue.result(token,other,true,{},0,{}, {}, {},TimeoutStage::publication,nullptr,{},&ok);
    if(!queue.claim(token).is_null()||queue.document()["manualTargets"]!=Json::array({other}))
      throw std::runtime_error("widened manual scope");
    queue.end(token,"completed");
  };
  fail();succeed();
  if(cacheDue){checkCacheDeadline(root,old,cacheDue);return;}
  Queue reopened(root);
  const auto doc=reopened.document();const auto& prior=doc["jobs"][old];
  if(expected){
    if(prior.at("state")!="pending"||manualRun(doc)||prior.at("attempts")!=automaticAttemptLimit-1||
       !prior.value("networkRecoveryUsed",false)||reopened.delay()!=0)
      throw std::runtime_error("confirmed loopback transfer did not revive old network failure: "+scenario);
    fail();succeed();
    if(Queue(root).delay()!=-1)throw std::runtime_error("repeated successful transfers revived the same job twice");
  }else if(prior.at("state")!="unavailable")throw std::runtime_error("unexpected recovery: "+scenario);
}

static void aliasHint(const fs::path& root,bool success,bool cooling=false,bool store=false,bool withCache=false){
  using Net=MediaNetworkObservation;
  const auto alias=store?Queue::Alias::store:Queue::Alias::video;
  const auto* waiting=store?"waitingStoreAlias":"waitingVideoAlias";
  const std::string first="steam-3259780",second="steam-3846830";
  Json jobs=Json::object();
  for(const auto id:{3259780,3846830}){
    jobs["steam-"+std::to_string(id)]={{"appId",id},{"verified",true},{"state","pending"},
        {"networkRecoveryUsed",true},{"attempts",2},{"lastPlayed",id},{"catalogSource","steam-native"}};
  }
  atomicWrite(root/L"config"/L"game-media-downloads.json",{{"schemaVersion",1},{"enabled",true},{"jobs",jobs}});
  Queue q(root);
  auto token=q.start();
  int64_t cacheDue=0;
  const auto finish=[&](const std::string& key,bool delivered){
    const auto claim=q.claim(token);
    if(stringField(claim,"key")!=key)throw std::runtime_error("unexpected alias probe order");
    Net receipt;receipt.taskStartedAt=claim.at("taskStartedAt");
    receipt.videoAliasAbsent=!store&&!delivered;receipt.storeAliasAbsent=store&&!delivered;
    if(delivered){
      auto& local=receipt.routes[store?Net::storeLocal:Net::videoLocal];
      local.requests=local.loopbackPeers=1;local.bytes=1048576;local.lastStatus=200;
    }else receipt.routes[store?Net::storeNative:Net::videoNative].requests=1;
    if(withCache&&key==second&&!delivered)cacheDue=failBackgroundLease(root,claim);
    q.result(token,key,delivered,delivered?"":withCache&&key==second?"media-network-request-failed-12002":"media-download-truncated",
             key==second?cacheDue:0,{}, {}, {},
             store?TimeoutStage::metadata:TimeoutStage::transfer,nullptr,{},&receipt);
  };
  finish(second,false);finish(first,false);
  q.end(token,"completed");
  const auto stalled=q.snapshot();
  if(stalled.value("waitingForAcceleration",0)!=2||stalled.at("unavailable")!=2||
     stalled.at("remaining")!=0||stalled.at("nextDueAt")!=-1)
    throw std::runtime_error("network waiters must be distinct from permanently skipped games");
  if(!q.snapshot().value(waiting,false)||q.delay()!=-1)
    throw std::runtime_error("inactive route change was not observable");
  const auto permit=[]{return true;};
  if(q.tryNewAlias(store?Queue::Alias::video:Queue::Alias::store,permit))
    throw std::runtime_error("unrelated route woke paused job");
  q.configure(false,"");
  if(q.tryNewAlias(alias,permit))throw std::runtime_error("disabled route probe");
  q.configure(true,"game-running");
  if(q.tryNewAlias(alias,permit))throw std::runtime_error("game pause bypass");
  q.configure(true,"");
  if(withCache){
    for(const bool dueNow:{true,false}){
      const auto dir=root/(dueNow?L"ordinary-ready":L"ordinary-cooling");
      auto state=q.document();
      const auto due=dueNow?int64_t{}:now()+60000;
      state["jobs"]["steam-524220"]={{"appId",524220},{"verified",true},{"state","pending"},
          {"attempts",1},{"retryAt",due},{"lastError","media-network-read-failed"}};
      atomicWrite(dir/L"config"/L"game-media-downloads.json",state);
      Queue mixed(dir);
      const auto before=mixed.document();
      const auto admitted=mixed.tryNewAlias(alias,permit);
      const auto after=mixed.document();
      atomicWrite(dir/L"admission.json",{{"before",before},{"after",after},{"admitted",admitted}});
      if(admitted==dueNow||before["jobs"]["steam-524220"]!=after["jobs"]["steam-524220"]||
         mixed.delay()!=0||mixed.tryNewAlias(alias,permit))
        throw std::runtime_error("ordinary cooldown blocked recovery or a ready job lost priority");
      const auto run=mixed.start();
      if(stringField(mixed.claim(run),"key")!=(dueNow?"steam-524220":first))
        throw std::runtime_error("wrong mixed queue owner");
    }
    const auto mixed=root/L"ready-first";
    const auto path=mixed/L"config"/L"game-media-downloads.json";
    atomicWrite(path,q.document());
    Queue probe(mixed);
    if(!probe.tryNewAlias(alias,permit))throw std::runtime_error("missed mixed alias hint");
    atomicWrite(mixed/L"admission.json",probe.document());
    if(probe.delay()!=0||probe.document()["jobs"][second]["state"]!="unavailable")
      throw std::runtime_error("cooling game blocked a ready probe");
    Sleep(16);
    const auto run=probe.start();
    const auto chosen=probe.claim(run);
    if(stringField(chosen,"key")!=first||probe.tryNewAlias(alias,permit))
      throw std::runtime_error("only the ready game should test the route");
    Net receipt;receipt.taskStartedAt=chosen.at("taskStartedAt");
    auto& local=receipt.routes[store?Net::storeLocal:Net::videoLocal];
    local.requests=local.loopbackPeers=1;local.bytes=1048576;local.lastStatus=200;
    probe.result(run,first,true,"",0,{}, {}, {},TimeoutStage::unreported,nullptr,{},&receipt);
    probe.end(run,"deferred");
    checkCacheDeadline(mixed,second,cacheDue);
    // Keep the all-cooling case separate from the mixed readiness probe.
    if(!q.update(token,[&](Json& doc){doc["jobs"][first]["loopbackCacheDueAt"]=cacheDue+1000;}))
      throw std::runtime_error("could not set second cache cooldown");
  }
  const auto deadline=now()+1200;
  if(cooling&&!q.update(token,[&](Json& doc){doc["cooldownUntil"]=deadline;}))
    throw std::runtime_error("could not set queue cooldown");
  if(!q.tryNewAlias(alias,permit)||q.tryNewAlias(alias,permit)||
     q.snapshot().value(waiting,false)||q.snapshot().value("waitingForAcceleration",0)!=1||
     q.document()["jobs"][first]["state"]!="unavailable")
    throw std::runtime_error("mapping alone must admit exactly one ordinary attempt");
  if(withCache){checkCacheDeadline(root,second,cacheDue);return;}
  if(cooling){
    Queue during(root);
    if(during.snapshot().at("nextDueAt")!=deadline||during.delay()<=0||!during.start().empty())
      throw std::runtime_error("mapping bypassed or lost the cooldown");
    const auto remaining=deadline-now();
    if(remaining>0)Sleep(static_cast<DWORD>(remaining+30));
  }
  if(q.delay()!=0)throw std::runtime_error("alias probe needs a second notification");
  Sleep(16);
  token=q.start();finish(second,success);
  q.end(token,"completed");
  Queue reopened(root);
  if(reopened.tryNewAlias(alias,permit)||reopened.delay()!=(success?0:-1)||
     reopened.snapshot().value("waitingForAcceleration",0)!=(success?0:1)||
     reopened.document()["jobs"][first]["state"]!=(success?"pending":"unavailable"))
    throw std::runtime_error("a failed probe must not release other jobs or loop");
}

int wmain(int argc, wchar_t** argv) {
  try {
    if (argc != 2 || fs::exists(argv[1])) return 2;
    const fs::path root = argv[1];
    fs::create_directories(root / L"config");
    const auto path = root / L"config" / L"game-media-downloads.json";
    Json exhausted = {{"appId",1172470},{"verified",true},{"attempts",3},
      {"automaticElapsedMs",360000},{"autoStopped",true},{"state","unavailable"},
      {"lastError","media-task-time-budget"},{"retryAt",0},{"stopReason","automatic-time-budget-exhausted"},
      {"lastTimeoutObservation",{{"source","worker"},{"workerStage","transfer"},{"lastReportedBytes",16727347}}}};
    auto permanent = exhausted; permanent["appId"] = 570; permanent["lastError"] = "no-dynamic-video";
    auto selection = exhausted; selection["appId"] = 3259780; selection["selectedVideo"] = {{"appId",3259780}};
    auto validation = exhausted; validation["appId"] = 730; validation["lastTimeoutObservation"]["workerStage"] = "validation";
    const Json jobs = {{"steam-1172470",exhausted},{"steam-570",permanent},{"steam-3259780",selection},{"steam-730",validation}};
    atomicWrite(path, {{"schemaVersion",1},{"jobs",jobs}});
    Queue queue(root);
    if (queue.delay() != 0 || !queue.recheck()) throw std::runtime_error("legacy queue does not wake and persist");
    auto durable = read(path);
    auto& apex = durable["jobs"]["steam-1172470"];
    if (apex.at("state") != "pending" || apex.at("attempts") != 0 || apex.at("networkRecoveryUsed") != true ||
        apex.at("lastTimeoutObservation") != exhausted.at("lastTimeoutObservation")) throw std::runtime_error("retry state lost");
    for (const auto* key : {"steam-570", "steam-3259780", "steam-730"})
      if (durable["jobs"][key] != jobs[key]) throw std::runtime_error("unrelated job changed");
    apex = exhausted; apex["networkRecoveryUsed"] = true;
    atomicWrite(path, durable);
    Queue restarted(root);
    if (restarted.document()["jobs"]["steam-1172470"].at("state") != "unavailable") throw std::runtime_error("retry loops after restart");
    checkSelectedRetry(root/L"task-timeout","task-timeout",true);
    checkSelectedRetry(root/L"worker-stalled","worker-stalled",true);
    checkSelectedRetry(root/L"http-503","media-http-503",true);
    checkSelectedRetry(root/L"http-404","media-http-404",false);
    checkSelectedRetry(root/L"http-425","media-http-425",true);
    checkSelectedRetry(root/L"wrong-selection","media-video-selection-expired",false);
    checkSelectedRetry(root/L"metadata-stall","worker-stalled",false,false);
    for(const auto* scenario:{"metadata","exhausted","transfer","cancelled","edited","stale"})
      if(!interruptedSibling(root/wide(std::string("sibling-")+scenario),scenario))
        throw std::runtime_error(std::string("unexpected sibling recovery: ")+scenario);
    interruptedSelection(root/L"interrupted-selection");
    aliasHint(root/L"alias-positive",true);
    aliasHint(root/L"alias-failed",false);
    aliasHint(root/L"alias-cooling",true,true);
    aliasHint(root/L"store-alias-positive",true,false,true);
    aliasHint(root/L"store-alias-failed",false,false,true);
    aliasHint(root/L"store-alias-cooling",true,true,true);
    aliasHint(root/L"store-cache-deadline",true,true,true,true);
    aliasHint(root/L"video-cache-deadline",true,true,false,true);
    restoredRoute(root/L"video-deadline","video-deadline",true);
    restoredRoute(root/L"metadata-deadline","metadata-deadline",true);
    for(const std::string mode:{"unknown","store","stale","mixed","already-local","native-loopback","empty",
                               "rate-limit","disabled","selected","restored"})
      restoredRoute(root/wide(mode),mode,mode=="restored");
    for(const std::string mode:{"metadata-video","metadata-local","metadata-mixed","metadata-empty",
                               "metadata-fallback","metadata-art","metadata-recovered"})
      restoredRoute(root/wide(mode),mode,mode=="metadata-recovered");
    for(const std::string mode:{"alias-timeout-no-proof","alias-timeout-unknown","alias-timeout-other",
                               "alias-timeout-mixed","alias-timeout-probe","alias-timeout-no-bytes","alias-timeout-replayed"})
      restoredRoute(root/wide(mode),mode,mode=="alias-timeout-replayed");
    std::cout << "PASS: legacy replay, bounded selected retry, terminal exclusions, confirmed 302 recovery and restart\n";
  } catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
}
