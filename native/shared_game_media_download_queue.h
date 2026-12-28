#pragma once
#include "shared_game_media_shortcut.h"
#include <algorithm>
#include <array>
#include <cstdio>
#include <memory>
#include <share.h>
#include <optional>
#include <string_view>
#include <vector>

namespace ymcc::media::downloads {
// The queue outlives either UI. Only the short-lived library worker owns a
// download; the main program owns its process HANDLE and bounded restart
// policy.
inline constexpr uint64_t stallMs = 90000, taskMs = 240000, sessionMs = 900000;
inline constexpr const char* sharedSleepPause="media-shared-power-paused";
inline constexpr int maxRecoveryAttempts = 2, automaticAttemptLimit = 3, maximumParallel = 10;
inline constexpr int64_t retryMs = 20000, automaticAttemptMs = 180000, automaticGameMs = 360000;
inline constexpr int64_t networkRecoveryCooldownMs = 5 * 60 * 1000;
// Explicit video choice may use the existing six-minute game budget in one
// serial transfer; automatic attempts retain their original three-minute cap.
inline constexpr int64_t manualVideoAttemptMs = automaticGameMs;
// A bound manual selection has room for a second attempt with its checkpoints.
inline constexpr int64_t manualSelectedVideoTotalMs = 2 * manualVideoAttemptMs;
// Match the program itself, not game shortcuts which share an emulator.
// Never suppress a verified game or a manually selected clip.
inline bool bareFrontendShortcut(const Json& job){
  if(!job.is_object()||job.value("identityPending",Json{})!=true||job.value("verified",Json{})!=false||
     job.value("appId",Json{})!=0||
     job.contains("selectedVideo")||stringField(job,"catalogSource")!="steam-shortcut")return false;
  const auto title=stringField(job,"name");
  if(title!="pegasus-frontend"&&title!="yuzu")return false;
  const auto exe=normalized(stringField(job,"executable"));
  return title=="yuzu"?exe.ends_with("\\yuzu.exe"):
      exe.ends_with("\\pegasus g\\天马g 极速版.exe")||exe.ends_with("\\pegasus-fe.exe");
}
inline bool excludedQueueTool(const Json& job){
  const auto id=job.find("appId");
  return (id!=job.end()&&id->is_number_integer()&&custom_steam_library::builtinExcludedSteamAppId(*id))||
      bareFrontendShortcut(job);
}
inline bool inactiveExcludedQueueTool(const Json& state,const std::string& key,const Json& job){
  const auto active=state.find("active");return excludedQueueTool(job)&&(active==state.end()||(active->is_object()&&!active->contains(key)));
}
inline bool sameQueuePath(const std::string& left, const std::string& right) {
  if (left != right) return normalized(left) == normalized(right);
  // Identical bytes only need the same UTF-8 validation as wide().
  if (!left.empty() && MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS,
      left.data(), static_cast<int>(left.size()), nullptr, 0) <= 0)
    throw std::runtime_error("media-invalid-utf8");
  return true;
}
inline bool itemStopped(const Json& job){return excludedQueueTool(job)||job.value("autoStopped",false)||job.value("retiredPopular",false);}
inline void clearLoopbackRetry(Json& job){
  job.erase("loopbackRetryAfter");job.erase("waitForVideoAlias");
  job.erase("storeLoopbackRetry");job.erase("waitForStoreAlias");
  job.erase("loopbackCacheDueAt");
}
inline void resetAutomaticBudget(Json& job){
  job.erase("sharedSleepWindow");job.erase("lastTimeoutObservation");job.erase("networkRecoveryUsed");
  clearLoopbackRetry(job);
  job["autoStopped"]=false;job["automaticElapsedMs"]=0;job["attempts"]=0;job["retryAt"]=0;
  job.erase("stopReason");if(job.value("state",std::string{})=="unavailable")job["state"]="pending";
}

// Durable continuation of an already admitted attempt,not a new allowance.
// Identity is business provenance only;Native public current is still required.
inline bool sameSleepWork(const Json& job,const Json& window){
  if(!window.is_object()||window.value("version",0)!=1)return false;
  for(const auto* f:{"requestBindingRevision","provenanceRevision","selectedVideo"})if(window.value(f,Json{})!=job.value(f,Json{}))return false;
  return true;
}
inline int64_t downloadGameBudget(const Json& state,const std::string& key,const Json& job);
inline void chargeSleepWall(Json& job,Json& window,int64_t time,int64_t gameBudget){
  const auto issued=window.value("attemptIssuedAt",int64_t{0}),deadline=window.value("attemptDeadlineAt",int64_t{0}),charged=window.value("chargedAt",int64_t{0});
  const auto sessionStart=window.value("sessionIssuedAt",int64_t{0}),sessionEnd=window.value("sessionDeadlineAt",int64_t{0});
  if(issued<=0||deadline<issued||deadline-issued>manualVideoAttemptMs||charged<issued||charged>deadline||sessionStart<=0||sessionEnd<sessionStart||sessionEnd-sessionStart>int64_t(sessionMs)||time<charged)throw std::runtime_error("media-sleep-continuation-unconfirmed");
  // A historical checkpoint may already carry a charge beyond the session end.
  // Keep that debt, but never extend it beyond the earlier deadline.
  const auto until=(std::max)(charged,(std::min)({time,deadline,sessionEnd})),elapsed=until-charged;
  job["automaticElapsedMs"]=(std::min)(gameBudget,job.value("automaticElapsedMs",int64_t{0})+elapsed);window["chargedAt"]=until;
}
inline Json sleepWindowFor(const Json& state,const Json& active){
  Json w=active.value("sharedSleepWindow",Json::object());
  if(!sameSleepWork(active,w)){
    const auto began=active.value("taskStartedAt",now());const auto budget=(std::clamp)(active.value("attemptBudgetMs",automaticAttemptMs),int64_t{1},manualVideoAttemptMs);
    w={{"version",1},{"attemptIssuedAt",began},{"attemptDeadlineAt",began+budget},{"chargedAt",began},
       {"sessionIssuedAt",active.value("sessionIssuedAt",state.value("sessionIssuedAt",began))},
       {"sessionDeadlineAt",active.value("sessionDeadlineAt",state.value("sessionDeadlineAt",began+int64_t(sessionMs)))}};
    for(const auto* f:{"requestBindingRevision","provenanceRevision","selectedVideo"})if(active.contains(f))w[f]=active[f];
  }
  return w;
}


inline void markSleepActive(Json& state,const std::string& token,int64_t time){
  state["sharedSleepCancelledSession"]=token;
  state["sharedSleepSession"]={{"version",1},{"sessionIssuedAt",state.value("sessionIssuedAt",time)},{"sessionDeadlineAt",state.value("sessionDeadlineAt",time+int64_t(sessionMs))},{"manualRequestId",state.value("manualRequestId",std::string{})},{"manualUntil",state.value("manualUntil",int64_t{0})}};
  for(auto it=state["active"].begin();it!=state["active"].end();++it){
    if(!state["jobs"].contains(it.key()))continue;auto& job=state["jobs"][it.key()];auto& active=it.value();
    if(stringField(active,"session")!=token)continue;bool same=true;
    for(const auto* field:{"requestBindingRevision","provenanceRevision","selectedVideo"})if(job.value(field,Json{})!=active.value(field,Json{}))same=false;
    if(!same)continue;auto window=sleepWindowFor(state,active);chargeSleepWall(job,window,time,downloadGameBudget(state,it.key(),job));job["sharedSleepWindow"]=window;active["sharedSleepWindow"]=std::move(window);
  }
}

inline bool sharedFailure(const std::string& reason){return reason=="media-shared-power-unavailable"||reason==sharedSleepPause||reason.find("media-disk-")==0||reason.find("media-cache-")==0||reason.find("media-staging-")==0||reason=="media-storage-unavailable"||reason=="media-identity-network-unavailable"||reason=="media-steam-facts-unavailable"||reason=="download-source-cleanup-incomplete"||reason.find("upgrade-required")!=std::string::npos||reason.find("power-paused")!=std::string::npos||reason.find("cancelled")!=std::string::npos;}
struct Limits {
  uint64_t stall = stallMs, task = taskMs, session = sessionMs;
  DWORD monitor = 5000;
  uint64_t startup = 30000;
  DWORD recheck = static_cast<DWORD>(retryMs);
  uint64_t attempt = manualVideoAttemptMs; // Per-claim budget below still limits automatic work.
};
inline std::wstring eventName(const fs::path &root, const std::wstring &role) {
  return L"Local\\YMCC-MediaDownloads-" +
         wide(digestKey(normalized(utf8(fs::absolute(root).wstring())))) +
         L"-" + role;
}
inline void notify(const fs::path &root, bool wakeOwner = true) {
  for (const auto *role : {L"main", L"library", L"owner"}) {
    if (!wakeOwner && std::wstring_view(role) == L"owner")
      continue;
    HANDLE e =
        OpenEventW(EVENT_MODIFY_STATE, FALSE, eventName(root, role).c_str());
    if (e) {
      SetEvent(e);
      CloseHandle(e);
    }
  }
}
// Focus/visibility changes only invalidate resource admission. Queue state
// publications use notify() so both UI observers receive actual changes.
inline void notifyOwner(const fs::path &root) {
  HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,eventName(root,L"owner").c_str());
  if(event){SetEvent(event);CloseHandle(event);}
}
inline std::wstring appendEventName(const fs::path& root,const std::string& session){
  return eventName(root,L"video-append-"+wide(digestKey(session)));
}
inline void notifyVideoAppend(const fs::path& root,const std::string& session) noexcept {
  try{
    HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,appendEventName(root,session).c_str());
    if(event){SetEvent(event);CloseHandle(event);}
  }catch(...){/* Already committed. The next progress report also checks demand. */}
}
// Preserve the saved 0/1/2/3 tiers. Shortcut provenance splits tier 2
// without reinterpreting a pre-upgrade confirmed-game queue.
inline int sourcePriority(int tier, std::string_view catalogSource) {
  return tier < 2 ? tier : catalogSource == "steam-shortcut" ? 2 : tier == 2 ? 3 : 4;
}
inline int sourcePriority(const Json &target) {
  const auto tier=(std::clamp)(target.value("sourceTier",3),0,3);
  return tier < 2 ? tier : sourcePriority(tier, stringField(target,"catalogSource"));
}
inline bool pendingShortcut(const Json &target) {
  if(stringField(target,"catalogSource")!="steam-shortcut")return false;
  const auto exe=stringField(target,"executable"),account=stringField(target,"steamAccount");
  if(exe.empty()||account.empty()||account.size()>10||account.find_first_not_of("0123456789")!=std::string::npos)return false;
  try{const auto id=std::stoull(account);if(!id||id>UINT32_MAX)return false;shortcutAppId(stringField(target,"shortcutAppId"));
    const auto file=fs::path(wide(exe));return file.is_absolute()&&normalized(utf8(file.extension().wstring()))==".exe";
  }catch(...){return false;}
}
inline bool pendingLocalConsole(const Json& target){
  return stringField(target,"catalogSource")=="local-console"&&stringField(target,"steamAccount").empty()&&
      stringField(target,"shortcutAppId").empty()&&localConsoleOffer(target);
}
inline std::string targetKey(const Json &target) {
  const auto id = target.value("appId", int64_t{0});
  return id > 0 && id <= 2147483647 ? "steam-" + std::to_string(id)
      :target.value("identityPending",false)&&(pendingShortcut(target)||pendingLocalConsole(target))?"file-"+digestKey(normalized(stringField(target,"executable"))):std::string{};
}
inline bool unavailableResult(const std::string& reason){return reason=="no-dynamic-video"||reason=="store-unavailable"||reason=="not-game-or-no-video";}
inline constexpr std::array<const char*,2> mediaSlots{"static","dynamic"};
inline bool complete(const Json &e, int64_t time,const std::array<bool,2>* observed=nullptr) {
  if(pendingMediaRefresh(e,"dynamic")||pendingMediaRefresh(e,"static"))return false;
  constexpr std::array<const char*,2> readyFields{"staticReady","dynamicReady"};
  constexpr std::array<const char*,2> unavailableFields{"staticUnavailableUntil","videoUnavailableUntil"};
  const auto slotSet=[&](const char* field,const char* slot){
    const auto flags=e.find(field);
    return flags!=e.end()&&flags->value(slot,false);
  };
  for (size_t i=0;i<mediaSlots.size();++i){
    const auto* slot=mediaSlots[i];
    if (!(observed?(*observed)[i]:e.value(readyFields[i], false)) &&
        !slotSet("deletedSlots",slot) &&
        !slotSet("manualSlots",slot) &&
        e.value(unavailableFields[i], int64_t{0}) <= time)
      return false;
  }
  return true;
}
// A user request is a bounded run, independent from the automatic switch.
// Only CPU/game soft gates may be bypassed; power/startup/storage stay intact.
inline bool manualRun(const Json& j){const auto until=j.value("manualUntil",int64_t{0});return until>now()&&until<=now()+int64_t(sessionMs);}
inline bool currentManualInventory(const Json& j,const std::string& id){return manualRun(j)&&stringField(j,"inventoryRequestId")==id&&stringField(j,"inventoryReadyId")!=id;}
inline bool automaticCachePause(std::string_view reason){return reason=="media-cache-budget-full"||reason=="media-cache-budget-unknown";}
inline bool boundManualVideo(const Json& revisions,const std::string& key,const Json& row){
  if(!revisions.is_object()||!row.is_object()||!row.value("verified",false)||row.value("identityPending",false))return false;
  const auto id=row.value("appId",int64_t{0});const auto revision=row.value("requestBindingRevision",uint64_t{0});
  const auto selected=row.value("selectedVideo",Json::object());
  return id>0&&id<=2147483647&&key=="steam-"+std::to_string(id)&&revision&&revisions.value(key,uint64_t{0})==revision&&
    selected.is_object()&&selected.value("appId",int64_t{0})==id&&!stringField(selected,"selectionToken").empty();
}
inline bool selectedCacheScope(const Json& j,const Json& jobs){
  const auto targets=j.find("manualTargets"),revisions=j.find("manualTargetRevisions");
  if(!manualRun(j)||stringField(j,"manualRequestId").empty()||targets==j.end()||!targets->is_array()||targets->empty()||targets->size()>24||revisions==j.end()||!revisions->is_object())return false;
  for(const auto& target:*targets){
    if(!target.is_string())return false;
    const auto& key=target.get_ref<const std::string&>();const auto row=jobs.find(key);
    if(row==jobs.end()||!boundManualVideo(*revisions,key,*row))return false;
  }
  if(const auto active=j.find("active");active!=j.end()&&active->is_object())
    for(auto it=active->begin();it!=active->end();++it)
      if(std::find(targets->begin(),targets->end(),it.key())==targets->end())return false;
  return true;
}
inline bool policyBlocked(const Json& j){
  if(powerPolicy::blocked())return true;
  const auto pause=stringField(j,"pauseReason");
  if(pause.empty()||(pause=="game-running"&&manualRun(j)))return false;
  if(!automaticCachePause(pause)||!manualRun(j))return true;
  // Only a scoped choice can pass the automatic quota; the worker still
  // proves the live binding and checks disk space before transfer/publication.
  const auto jobs=j.find("jobs");
  return jobs==j.end()?j.value("manualSelectedCacheOverride",Json{})!=Json(true):!selectedCacheScope(j,*jobs);
}
inline bool downloadsEnabled(const Json& j){return j.value("enabled",true)||manualRun(j);}
inline bool runnable(const Json &job, int64_t time) {
  return !job.value("recoveryUnconfirmed",false) && !itemStopped(job) && job.value("state", std::string{"pending"}) != "done" &&
         job.value("state", std::string{}) != "running" &&
         job.value("retryAt", int64_t{0}) <= time;
}
inline bool scopedManual(const Json& j){return manualRun(j)&&j.contains("manualTargets")&&j["manualTargets"].is_array()&&!j["manualTargets"].empty();}
inline int permittedDownloadLanes(const Json& j,const std::string& token){
  // An automatic session must stay serial even on a checkpoint written by a parallel worker.
  const auto request=stringField(j,"manualRequestId");
  if(token.empty()||!manualRun(j)||request.empty()||stringField(j,"manualSession")!=token||stringField(j,"manualSessionRequest")!=request)return 1;
  const auto configured=(std::clamp)(j.value("maxParallel",maximumParallel),1,maximumParallel);
  return scopedManual(j)?static_cast<int>((std::min)(size_t(configured),j["manualTargets"].size())):configured;
}
inline bool manualTarget(const Json& j,const std::string& key){return !scopedManual(j)||std::find(j["manualTargets"].begin(),j["manualTargets"].end(),key)!=j["manualTargets"].end();}
inline int64_t downloadGameBudget(const Json& state,const std::string& key,const Json& job){
  const auto revisions=state.find("manualTargetRevisions");
  if(!scopedManual(state)||!manualTarget(state,key)||stringField(state,"manualRequestId").empty()||
     revisions==state.end()||!boundManualVideo(*revisions,key,job))return automaticGameMs;
  return manualSelectedVideoTotalMs;
}
// A read-only scope is shared by multiple membership checks in one pass.
// Keep small scopes allocation-free. The JSON array remains the source of truth.
class ManualTargetLookup {
  const Json& targets_;
  std::vector<std::string_view> sorted_;

public:
  ManualTargetLookup(const Json& targets, size_t jobCount) : targets_(targets) {
    if (targets.size() < 32 || jobCount < 32) return;
    sorted_.reserve(targets.size());
    for (const auto& target : targets) {
      if (const auto* key = target.get_ptr<const std::string*>()) sorted_.emplace_back(*key);
    }
    std::sort(sorted_.begin(), sorted_.end());
  }

  bool contains(std::string_view key) const {
    if (!sorted_.empty()) return std::binary_search(sorted_.begin(), sorted_.end(), key);
    return std::any_of(targets_.begin(), targets_.end(), [&](const Json& target) {
      const auto* stored = target.get_ptr<const std::string*>();
      return stored && *stored == key;
    });
  }
};
inline std::string nextKey(const Json &jobs, int64_t time, const Json *active = nullptr,const Json *scope = nullptr,const std::string& preferred = {}) {
  std::string best;
  int64_t played = -1, added = INT64_MAX;
  const bool identifying=active&&std::any_of(active->begin(),active->end(),[](const auto& row){return row.value("identityPending",false);});
  std::optional<ManualTargetLookup> targets;
  if (scope) targets.emplace(*scope, jobs.size());
  const auto included = [&](const std::string& key) { return !targets || targets->contains(key); };
  if(!preferred.empty()&&included(preferred)&&jobs.contains(preferred)&&runnable(jobs[preferred],time)&&(!active||!active->contains(preferred)))return preferred;
  // One recency order for native Steam, added shortcuts and confirmed games.
  // Source provenance remains available for identity checks, never admission.
  for (auto it=jobs.begin();it!=jobs.end();++it) {
    const auto& j=it.value();
    if(!included(it.key())||(active&&active->contains(it.key()))||!runnable(j,time)||(identifying&&j.value("identityPending",false)))continue;
    const auto recent=j.value("lastPlayed",int64_t{0}),created=j.value("addedAt",int64_t{0});
    if(best.empty()||recent>played||(recent==played&&(created<added||(created==added&&it.key()<best)))){best=it.key();played=recent;added=created;}
  }
  return best;
}
inline std::string nextQueueKey(const Json& j,int64_t time,const Json* active=nullptr){
 return nextKey(j["jobs"],time,active,scopedManual(j)?&j["manualTargets"]:nullptr,manualRun(j)?stringField(j,"manualPriorityKey"):std::string{});
}
inline bool manualTargetsComplete(const Json& j){
 if(!scopedManual(j))return false;
 for(const auto& key:j["manualTargets"]){const auto job=j["jobs"].value(key.get<std::string>(),Json::object());if(inactiveExcludedQueueTool(j,key.get<std::string>(),job))continue;const auto state=stringField(job,"state");if(state!="done"&&state!="unavailable")return false;}
 return true;
}
inline bool manualWorkComplete(const Json& j){
 if(!manualRun(j))return false;
 if(scopedManual(j))return manualTargetsComplete(j);
 if(j.value("catalogPending",false))return false;
 for(auto it=j["jobs"].begin();it!=j["jobs"].end();++it){if(inactiveExcludedQueueTool(j,it.key(),it.value()))continue;const auto state=stringField(it.value(),"state");if(state!="done"&&state!="unavailable")return false;}
 return true;
}
inline const char *expiry(uint64_t time, uint64_t started, uint64_t activity,
                          uint64_t taskStarted, Limits limits = {}) {
  if (time - started >= limits.session)
    return "session-timeout";
  if (taskStarted && time - taskStarted >= limits.task)
    return "task-timeout";
  if (time - activity >= limits.stall)
    return "worker-stalled";
  return "";
}
enum class TimeoutStage { unreported, metadata, transfer, assembly, validation, publication, supervisor };
// Per claim. The serialized diagnostic summary is not a scheduling input.
struct MediaNetworkObservation {
  enum Route { storeLocal,storeNative,artLocal,artNative,videoLocal,videoNative,videoAlternate,probe,count };
  struct Totals {
    uint64_t requests=0,loopbackPeers=0,otherPeers=0,bytes=0,waitMs=0,firstAtMs=0;
    uint64_t aheadSent=0,aheadReceived=0;
    DWORD lastStatus=0,lastWin32=0;
    uint64_t recoveredAliasTimeouts=0;
  };
  std::array<Totals,count> routes{};
  int64_t taskStartedAt=0;
  uint64_t elapsedMs=0;
  // Monotonic offsets for the last dynamic install in this claim. Missing
  // stages were not reached (direct MP4, for example, has no assembly).
  struct VideoStages {
    std::optional<uint64_t> start,transfer,assembly,validation,publication,committed;
  } videoStages;
  bool probeAccepted=false,videoAliasAbsent=false,storeAliasAbsent=false;
  bool deliveredLoopbackStore() const {
    const auto& local=routes[storeLocal];
    return local.requests&&local.loopbackPeers==local.requests&&!local.otherPeers&&
        local.bytes&&local.lastStatus==200&&!local.lastWin32&&!routes[storeNative].requests;
  }
  bool missedLoopbackStore() const {
    // Only the initial metadata request. Artwork, streams and their playlists
    // can fail later in the same task and need their own recovery evidence.
    return routes[storeNative].requests&&!routes[storeLocal].loopbackPeers&&!routes[storeNative].loopbackPeers&&
        std::none_of(routes.begin()+artLocal,routes.end(),[](const auto& route){return route.requests;});
  }
  bool deliveredLoopbackVideo() const {
    const auto& local=routes[videoLocal];
    // A timed-out header has no peer receipt. Only a verified local replay of
    // that same HLS request can account for it, never a missing peer alone.
    return local.loopbackPeers&&local.loopbackPeers<=local.requests&&
        local.requests-local.loopbackPeers==local.recoveredAliasTimeouts&&
        local.recoveredAliasTimeouts<=local.loopbackPeers&&!local.otherPeers&&local.bytes&&
        (local.lastStatus==200||local.lastStatus==206)&&!routes[videoNative].bytes&&
        !routes[videoAlternate].bytes&&!probeAccepted;
  }
  bool missedLoopbackVideo() const {
    return (routes[videoNative].requests||routes[videoAlternate].requests)&&
        !routes[videoLocal].loopbackPeers&&!routes[videoNative].loopbackPeers&&
        !routes[videoAlternate].loopbackPeers&&!routes[probe].loopbackPeers;
  }
  Json summary() const {
    constexpr std::array<const char*,count> names={"storeLocal","storeNative","artLocal","artNative",
        "videoLocal","videoNative","videoAlternate","probe"};
    Json detail=Json::object();
    for(size_t i=0;i<routes.size();++i){
      const auto& r=routes[i];
      if(!r.requests)continue;
      auto& entry=detail[names[i]];
      entry={{"requests",r.requests},{"firstAtMs",r.firstAtMs},{"waitMs",r.waitMs},{"readBytes",r.bytes},
             {"loopbackPeers",r.loopbackPeers},{"otherPeers",r.otherPeers}};
      if(r.lastStatus)entry["lastHttp"]=r.lastStatus;
      if(r.lastWin32)entry["lastWin32"]=r.lastWin32;
      if(r.recoveredAliasTimeouts)entry["recoveredAliasTimeouts"]=r.recoveredAliasTimeouts;
      if(r.aheadSent){entry["aheadSent"]=r.aheadSent;entry["aheadReceived"]=r.aheadReceived;}
      if(i==probe)entry["accepted"]=probeAccepted;
    }
    if(detail.empty())return {};
    Json result={{"taskStartedAt",taskStartedAt},{"elapsedMs",elapsedMs},{"routes",std::move(detail)}};
    const auto& v=videoStages;
    if(v.start){
      auto& stages=result["videoStageAtMs"];
      stages["start"]=*v.start;
      if(v.transfer)stages["transfer"]=*v.transfer;
      if(v.assembly)stages["assembly"]=*v.assembly;
      if(v.validation)stages["validation"]=*v.validation;
      if(v.publication)stages["publication"]=*v.publication;
      if(v.committed)stages["committed"]=*v.committed;
    }
    return result;
  }
};
inline bool workerTaskTimeout(std::string_view reason) {
  return reason=="media-task-time-budget" || reason=="media-task-timeout";
}
inline bool retryableVideoTransferFailure(std::string_view error, const Json& observation) {
  const auto stage = stringField(observation, "workerStage");
  const bool downloading = stringField(observation, "lastReportedPhase") == "downloading";
  if (error == "task-timeout" || error == "worker-stalled" || error == "session-timeout")
    return downloading && observation.value("lastReportedBytes", uint64_t{0}) > 0;
  if (workerTaskTimeout(error))
    return (stage.empty() || stage == "metadata" || stage == "transfer") &&
        stringField(observation, "source") != "continuation";
  return error.starts_with("media-network-") || error == "media-download-truncated" ||
      error == "media-download-empty" || error == "media-http-408" || error == "media-http-425" ||
      error == "media-http-429" ||
      (error.size() == 14 && error.starts_with("media-http-5") &&
       error[12] >= '0' && error[12] <= '9' && error[13] >= '0' && error[13] <= '9');
}
inline bool exhaustedNetworkTransfer(const std::string& key,const Json& job) {
  if (stringField(job, "state") != "unavailable" || !job.value("autoStopped", false) ||
      job.value("recoveryUnconfirmed", false) ||
      job.value("retiredPopular", false) || excludedQueueTool(job) ||
      !job.value("verified", false) || job.value("identityPending", false) ||
      !job.value("selectedVideo", Json::object()).empty()) return false;
  const auto id = job.value("appId", int64_t{0});
  if (id <= 0 || key != "steam-" + std::to_string(id)) return false;
  const auto stop = stringField(job, "stopReason");
  if (stop != "automatic-time-budget-exhausted" && stop != "automatic-attempt-budget-exhausted") return false;
  const auto error = stringField(job, "lastError");
  const auto observation = job.value("lastTimeoutObservation", Json::object());
  return retryableVideoTransferFailure(error, observation);
}
// Recover one exhausted automatic network window, including old queue receipts.
// A selected video requires its original live manual scope and binding checks.
inline bool rearmAutomaticNetworkFailure(const std::string& key, Json& job, int64_t due) {
  if(job.value("networkRecoveryUsed",false)||!exhaustedNetworkTransfer(key,job))return false;
  job["networkRecoveryUsed"] = true;
  job["state"] = "pending";
  job["autoStopped"] = false;
  job["attempts"] = 0;
  job["automaticElapsedMs"] = 0;
  job["retryAt"] = due;
  job.erase("stopReason");
  return true;
}
inline bool waitingForLoopback(const std::string& key,const Json& job) {
  return job.value("loopbackRetryAfter",int64_t{0})>0&&!job.contains("sharedSleepWindow")&&
      job.value("networkRecoveryUsed",false)&&stringField(job,"lastError")!="media-http-429"&&
      exhaustedNetworkTransfer(key,job);
}
inline void retryOnLoopback(Json& job) {
  // A stopped row has retryAt=0, but Store::fail still owns its original
  // deadline. An early worker would be denied and start another full backoff.
  job["retryAt"]=(std::max)(job.value("retryAt",int64_t{0}),job.value("loopbackCacheDueAt",int64_t{0}));
  // Zero consumes this opportunity until success or an explicit budget reset.
  clearLoopbackRetry(job);
  job["loopbackRetryAfter"]=0;
  job["state"]="pending";
  job["autoStopped"]=false;
  job["attempts"]=automaticAttemptLimit-1;
  job["automaticElapsedMs"]=0;
  job.erase("stopReason");
}
// A different, later claim proved that the accelerator is now usable.
inline void wakeAfterLoopback(Json& queue,const std::string& completed,int64_t started,const MediaNetworkObservation& receipt) {
  const bool store=receipt.deliveredLoopbackStore(),video=receipt.deliveredLoopbackVideo();
  if(!store&&!video)return;
  if(!queue.value("enabled",true)||queue.value("recoveryRequired",false)||
     (manualRun(queue)&&!scopedManual(queue)))return;
  for(auto it=queue["jobs"].begin();it!=queue["jobs"].end();++it) {
    auto& job=it.value();
    const auto failedAt=job.value("loopbackRetryAfter",int64_t{0});
    if(failedAt<=0||failedAt>=started||it.key()==completed||queue["active"].contains(it.key())||
       !(job.value("storeLoopbackRetry",false)?store:video)||
       (scopedManual(queue)&&manualTarget(queue,it.key()))||
       !waitingForLoopback(it.key(),job))continue;
    retryOnLoopback(job);
  }
}
inline const char* timeoutStageName(TimeoutStage stage) {
  switch (stage) {
  case TimeoutStage::metadata: return "metadata";
  case TimeoutStage::transfer: return "transfer";
  case TimeoutStage::assembly: return "assembly";
  case TimeoutStage::validation: return "validation";
  case TimeoutStage::publication: return "publication";
  default: return nullptr;
  }
}
// An expired manual window can leave a pending Store selection over the
// automatic budget. Only a new inventory with the exact live selection may
// give it one ordinary attempt. Never recreate manual scope or its overrides.
inline bool recoverPendingSelection(const std::string& key, Json& job, const Json& entry, int64_t time) {
  if(stringField(job,"state")!="unavailable"||!job.value("autoStopped",false)||
     job.value("networkRecoveryUsed",false)||job.value("recoveryUnconfirmed",false)||
     job.value("retiredPopular",false)||excludedQueueTool(job)||job.contains("sharedSleepWindow")||
     !job.value("verified",false)||job.value("identityPending",false)||job.value("attempts",0)<1)return false;
  const auto id=job.value("appId",int64_t{0});
  const auto revision=job.value("requestBindingRevision",uint64_t{0});
  const auto selected=job.find("selectedVideo");
  if(id<=0||id>2147483647||key!="steam-"+std::to_string(id)||!revision||
     selected==job.end()||!selected->is_object()||selected->value("appId",int64_t{0})!=id||
     stringField(*selected,"selectionToken").empty()||stringField(*selected,"url").empty()||
     !entry.value("identityVerified",false)||entry.value("appId",int64_t{0})!=id||
     entry.value("bindingRevision",uint64_t{0})!=revision||entry.value("selectedVideo",Json{})!=*selected||
     !entry.value("refreshRequested",false)||!pendingMediaRefresh(entry,"dynamic")||
     entry.value("manualSlots",Json::object()).value("dynamic",false)||
     entry.value("leaseUntil",int64_t{0})>time||entry.value("videoUnavailableUntil",int64_t{0})>time)return false;
  const auto reason=stringField(job,"lastError"),stop=stringField(job,"stopReason");
  if(stop!=reason&&stop!="automatic-attempt-budget-exhausted"&&stop!="automatic-time-budget-exhausted")return false;
  const auto error=stringField(entry,"error");
  const auto observation=job.value("lastTimeoutObservation",Json::object());
  // A process exit alone cannot establish that a transfer failed.
  if(!retryableVideoTransferFailure(error,observation)||
     (!retryableVideoTransferFailure(reason,observation)&&!reason.starts_with("download-worker-exited-")))return false;
  const auto updated=entry.value("updatedAt",int64_t{0});
  if(updated<=0||updated>time)return false;
  job["networkRecoveryUsed"]=true;
  job["state"]="pending";job["autoStopped"]=false;
  job["automaticElapsedMs"]=0;job["attempts"]=automaticAttemptLimit-1;
  job["retryAt"]=(std::max)({job.value("retryAt",int64_t{0}),entry.value("retryAt",int64_t{0}),
                             updated+networkRecoveryCooldownMs});
  job.erase("stopReason");
  return true;
}
// These files are independent checkpoints. Never turn a failed read into
// evidence that work completed or a failed replacement into a saved request.
namespace checkpoint {
// Keep the existing error text for queue consumers; resume owners also need
// to distinguish a failed IO observation from readable malformed bytes.
struct ReadUnavailable : std::runtime_error {explicit ReadUnavailable(const char* reason):std::runtime_error(reason){} };
struct UpgradeRequired : std::runtime_error { UpgradeRequired():std::runtime_error("media-download-checkpoint-upgrade-required"){} };
// Build the ordinary DOM directly. The old callback kept every value and
// used the open container count only to enforce the checkpoint depth limit.
class BoundedCheckpointDom final : public nlohmann::detail::json_sax_dom_parser<Json> {
  using Base=nlohmann::detail::json_sax_dom_parser<Json>;
  unsigned depth_=0;
  void checkDepth() const {
    if(depth_>64)throw std::runtime_error("media-checkpoint-depth-invalid");
  }
public:
  using Base::Base;
  bool null(){checkDepth();return Base::null();}
  bool boolean(bool value){checkDepth();return Base::boolean(value);}
  bool number_integer(number_integer_t value){checkDepth();return Base::number_integer(value);}
  bool number_unsigned(number_unsigned_t value){checkDepth();return Base::number_unsigned(value);}
  bool number_float(number_float_t value,const string_t& raw){checkDepth();return Base::number_float(value,raw);}
  bool string(string_t& value){checkDepth();return Base::string(value);}
  bool binary(binary_t& value){checkDepth();return Base::binary(value);}
  bool key(string_t& value){checkDepth();return Base::key(value);}
  bool start_object(size_t size){checkDepth();++depth_;return Base::start_object(size);}
  bool start_array(size_t size){checkDepth();++depth_;return Base::start_array(size);}
  bool end_object(){--depth_;return Base::end_object();}
  bool end_array(){--depth_;return Base::end_array();}
};
inline std::optional<std::string> readBytes(const fs::path& path,size_t limit) {
  const auto disk=custom_steam_library::ioPath(path);
  std::error_code ec;const auto status=fs::symlink_status(disk,ec);
  if(status.type()==fs::file_type::not_found||ec==std::errc::no_such_file_or_directory)return std::nullopt;
  if(ec)throw ReadUnavailable("media-cache-file-unsafe");
  if(!fs::is_regular_file(status)||fs::is_symlink(status))throw std::runtime_error("media-cache-file-unsafe");
  const auto size=fs::file_size(disk,ec);if(ec)throw ReadUnavailable("media-checkpoint-size-invalid");
  if(size>limit)throw std::runtime_error("media-checkpoint-size-invalid");
  std::unique_ptr<FILE,decltype(&std::fclose)> in(_wfsopen(disk.c_str(),L"rb",_SH_DENYNO),std::fclose);
  if(!in)throw ReadUnavailable("media-checkpoint-unreadable");
  std::string text(static_cast<size_t>(size),'\0');
  if(std::fread(text.data(),1,text.size(),in.get())!=text.size() ||
     std::fgetc(in.get())!=EOF || std::ferror(in.get()))
    throw ReadUnavailable("media-checkpoint-unreadable");
  return text;
}
inline Json parseBytes(const std::string& text,int version,const char* field) {
  // JSON text cannot contain literal NUL bytes. The vendored lexer treats
  // NUL as EOF, which could otherwise hide trailing checkpoint contents.
  if(text.find('\0')!=std::string::npos)throw std::runtime_error("media-checkpoint-content-invalid");
  Json j;
  BoundedCheckpointDom dom(j);
  if(!Json::sax_parse(text,&dom))throw std::runtime_error("media-checkpoint-content-invalid");
  if(!j.is_object())throw std::runtime_error("media-checkpoint-root-invalid");
  if(j.contains(field)) {
    const auto& v=j[field];if(!v.is_number_integer()||(v.is_number_integer()&&!v.is_number_unsigned()&&v.get<int64_t>()<0))throw std::runtime_error("media-checkpoint-version-invalid");
    if(v.get<uint64_t>()>static_cast<uint64_t>(version))throw UpgradeRequired();
  }
  return j;
}
inline Json read(const fs::path& path,size_t limit=16*1024*1024,int version=1,const char* field="schemaVersion") {
  const auto text=readBytes(path,limit);
  return text?parseBytes(*text,version,field):Json::object();
}
inline void preserve(const fs::path& path) {
  const auto disk=custom_steam_library::ioPath(path);
  std::error_code ec;if(!fs::exists(disk,ec)&&!ec)return;
  if(ec||!fs::is_regular_file(fs::symlink_status(disk,ec))||ec||fs::is_symlink(fs::symlink_status(disk,ec)))throw std::runtime_error("media-cache-file-unsafe");
  auto backup=path;backup+=L".corrupt."+wide(randomId());
  if(!CopyFileW(disk.c_str(),custom_steam_library::ioPath(backup).c_str(),TRUE))throw std::runtime_error("media-cache-checkpoint-preserve-failed");
}
inline void write(const fs::path& path,const Json& j,const std::function<bool()>& current={}) {
  fs::create_directories(custom_steam_library::ioPath(path.parent_path()));auto tmp=path;tmp+=L".tmp."+wide(randomId());
  const auto temporary=custom_steam_library::ioPath(tmp),disk=custom_steam_library::ioPath(path);
  HANDLE h=CreateFileW(temporary.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
  if(h==INVALID_HANDLE_VALUE)throw std::runtime_error("media-cache-checkpoint-write-failed");
  try {
    const auto text=j.dump(2);DWORD count=0;
    if(text.size()>MAXDWORD||!WriteFile(h,text.data(),static_cast<DWORD>(text.size()),&count,nullptr)||count!=text.size()||!FlushFileBuffers(h))throw std::runtime_error("media-cache-checkpoint-write-failed");
    CloseHandle(h);h=INVALID_HANDLE_VALUE;
    if(current&&!current())throw std::runtime_error("media-power-transition");
    if(!MoveFileExW(temporary.c_str(),disk.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))throw std::runtime_error("media-cache-checkpoint-replace-failed");
  } catch(...) {if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);std::error_code ec;fs::remove(temporary,ec);throw;}
}
enum class FieldCheck { boolean, rowBoolean, text, number, intMax, pidMax, appMax, object, array };
struct FieldRule { std::string_view name; FieldCheck check; size_t order; };
template<size_t... N>
consteval auto makeFieldRules(const std::pair<FieldCheck,std::array<std::string_view,N>>&... groups) {
  std::array<FieldRule,(N+...)> rules{};
  size_t index=0;
  const auto add=[&](const auto& group){for(auto name:group.second){rules[index]={name,group.first,index};++index;}};
  (add(groups),...);
  std::sort(rules.begin(),rules.end(),[](const auto& a,const auto& b){return a.name==b.name?a.order<b.order:a.name<b.name;});
  return rules;
}
inline constexpr auto fieldRules=makeFieldRules(
  std::pair{FieldCheck::boolean,std::to_array<std::string_view>({"enabled","wallpaperPauseOnBattery","sessionClaimed","resourceChecked","catalogPending","identityPending","verified","retiredPopular","refreshRequested","recoveryRequired","recoveryUnconfirmed"})},
  std::pair{FieldCheck::rowBoolean,std::to_array<std::string_view>({"autoStopped","networkRecoveryUsed","waitForVideoAlias","storeLoopbackRetry","waitForStoreAlias"})},
  std::pair{FieldCheck::number,std::to_array<std::string_view>({"loopbackRetryAfter","loopbackCacheDueAt"})},
  std::pair{FieldCheck::text,std::to_array<std::string_view>({"sharedSleepCancelledSession","wallpaperPowerCancelledSession","session","phase","reason","pauseReason","resourcePauseReason","workerBirth","ownerProtocolSession","launchTarget","inventoryReadyId","inventoryRequestId","manualRequestId","manualSession","manualSessionRequest","manualState","manualPriorityKey","catalogStatus","catalogError","queuePolicy","pendingReason","key","name","state","lastError","stopReason","identityPrerequisiteStamp","identityRecoveryReason","catalogSource","localCatalogSource","executable","steamAccount","shortcutAppId","recoveryReason"})},
  std::pair{FieldCheck::number,std::to_array<std::string_view>({"sessionIssuedAt","sessionDeadlineAt","statusRevision","queueRevision","updatedAt","workerPid","ownerProtocol","maxParallel","parallelSlots","cpuThreshold","startupProtectionUntil","heartbeatAt","taskStartedAt","manualUntil","inventoryAwaitUntil","inventoryRequestedAt","cooldownUntil","catalogRetryAt","progressNotifiedAt","bytes","totalBytes","resumedBytes","sessionResumedBytes","activeCount","appId","addedAt","lastPlayed","attempts","automaticElapsedMs","retryAt","requestBindingRevision","provenanceRevision","admissionRevision","qualityUpgradeRevision","videoQualityPolicy","sourceTier","localSourceTier","chartRank","attemptBudgetMs","total","completed","remaining","failed","unavailable","manualTotal","manualCompleted","nextDueAt"})},
  std::pair{FieldCheck::intMax,std::to_array<std::string_view>({"attempts","maxParallel","parallelSlots","cpuThreshold","ownerProtocol","videoQualityPolicy","sourceTier","localSourceTier","chartRank"})},
  std::pair{FieldCheck::pidMax,std::to_array<std::string_view>({"workerPid"})},
  std::pair{FieldCheck::appMax,std::to_array<std::string_view>({"appId"})},
  std::pair{FieldCheck::object,std::to_array<std::string_view>({"sharedSleepSession","sharedSleepWindow","jobs","active","current","localShortcut","selectedVideo","manualTargetRevisions","sourceCounts"})},
  std::pair{FieldCheck::array,std::to_array<std::string_view>({"history","admissionHistory","manualTargets","recoveryBlockedKeys"})});
inline bool fieldValid(const FieldRule& rule,const Json& v,bool row) {
  switch(rule.check){
    case FieldCheck::boolean:return v.is_boolean();
    case FieldCheck::rowBoolean:return !row||v.is_boolean();
    case FieldCheck::text:return v.is_string();
    case FieldCheck::number:return v.is_number_integer()&&(!v.is_number_unsigned()||v.get<uint64_t>()<=INT64_MAX)&&
      (v.get<int64_t>()>=0||(rule.name=="nextDueAt"&&v.get<int64_t>()==-1));
    case FieldCheck::intMax:return v.get<int64_t>()<=INT_MAX;
    case FieldCheck::pidMax:return v.get<uint64_t>()<=MAXDWORD;
    case FieldCheck::appMax:return v.get<uint64_t>()<=2147483647;
    case FieldCheck::object:return v.is_object();
    case FieldCheck::array:return v.is_array();
  }
  return false;
}
inline void fields(const Json& j,bool row=false) {
  if(!j.is_object())throw std::runtime_error("media-queue-fields-invalid");
  // Sparse jobs contain only a fraction of the schema. Scan present fields,
  // but keep the original first error when several fields are malformed.
  const FieldRule* failed=nullptr;
  for(auto it=j.begin();it!=j.end();++it){
    const std::string_view name=it.key();
    for(auto rule=std::lower_bound(fieldRules.begin(),fieldRules.end(),name,[](const auto& r,auto key){return r.name<key;});
        rule!=fieldRules.end()&&rule->name==name&&(!failed||rule->order<failed->order);++rule){
      if(!fieldValid(*rule,it.value(),row)){failed=&*rule;break;}
    }
  }
  if(failed)throw std::runtime_error("media-queue-field-invalid:"+std::string(failed->name));
  for(const auto* name:{"manualTargets","recoveryBlockedKeys"})if(j.contains(name))for(const auto& key:j[name])if(!key.is_string())throw std::runtime_error("media-queue-scope-invalid");
  if(j.value("workerPid",DWORD{0})) {
    const auto birth=stringField(j,"workerBirth");if(birth.empty()||birth.size()>20||birth.find_first_not_of("0123456789")!=std::string::npos||birth.find_first_not_of('0')==std::string::npos||stringField(j,"session").empty())throw std::runtime_error("media-queue-owner-unconfirmed");
  }
  if(!row&&j.contains("autoStopped")&&(!j["autoStopped"].is_number_integer()||j["autoStopped"].get<int64_t>()<0))throw std::runtime_error("media-queue-count-invalid");
  for(const auto* name:{"history","admissionHistory"})if(j.contains(name))for(const auto& entry:j[name])fields(entry);
  if(j.contains("localShortcut"))fields(j["localShortcut"],true);
  if(j.contains("selectedVideo")) {
    const auto& v=j["selectedVideo"];fields(v,true);
    for(const auto* key:{"url"})if(v.contains(key)&&!v[key].is_string())throw std::runtime_error("media-queue-video-invalid");
    for(const auto* key:{"preferredHeight","selectedHeight"})if(v.contains(key)&&(!v[key].is_number_integer()||v[key].get<int64_t>()<0||v[key].get<uint64_t>()>INT_MAX))throw std::runtime_error("media-queue-video-invalid");
  }
}
inline void validateQueue(const Json& j) {
  fields(j);
  for(const auto* name:{"jobs","active"})if(j.contains(name)) {
    if(j[name].size()>10000)throw std::runtime_error("media-queue-count-invalid");
    for(auto it=j[name].begin();it!=j[name].end();++it) {
      fields(it.value(),true);
      if(!safeKey(it.key())||targetKey(it.value())!=it.key()||(!it.value().value("verified",false)&&!it.value().value("identityPending",false)))throw std::runtime_error("media-queue-identity-unconfirmed");
    }
  }
  if(j.contains("current"))fields(j["current"],true);
}
struct QueueValidation {
  // Proof for one save; it never replaces a fresh file observation.
  std::optional<std::string> bytes;
};
inline Json validateQueueBytes(std::string&& text,QueueValidation* proof) {
  auto j=parseBytes(text,1,"schemaVersion");validateQueue(j);
  if(proof&&text.size()<=64*1024)proof->bytes=std::move(text);
  return j;
}
inline Json queue(const fs::path& path,QueueValidation* proof=nullptr) {
  auto text=readBytes(path,16*1024*1024);
  return text?validateQueueBytes(std::move(*text),proof):Json::object();
}
inline Json durableQueue(const fs::path& path,QueueValidation* proof=nullptr) {
  auto text=readBytes(path,16*1024*1024);
  if(!text)return Json::object();
  const auto parse=[](const std::string& bytes){auto j=parseBytes(bytes,1,"schemaVersion");validateQueue(j);return j;};
  // A hundred-game queue with network receipts can exceed 64 KiB. Keep
  // repeated segment checks on the single-entry, byte-exact path.
  constexpr size_t cacheLimit = 128 * 1024;
  constexpr size_t saveProofLimit = 1024 * 1024;
  if (text->size() > cacheLimit) {
    auto parsed = parse(*text);
    // Keep bytes for this transaction only. The write guard still reopens and
    // compares the entire file before reusing validation.
    if (proof && text->size() <= saveProofLimit) proof->bytes = std::move(*text);
    return parsed;
  }
  // A complete fresh read is still required. Only the validated DOM is shared;
  // manual deadlines, progress and normalization are evaluated by the caller.
  struct Entry{std::string bytes;std::shared_ptr<const Json> document;};
  static std::mutex mutex;
  static Entry cached;
  bool repeated=false;
  std::shared_ptr<const Json> hit;
  {
    std::lock_guard lock(mutex);
    repeated=cached.bytes==*text;
    if(repeated)hit=cached.document;
  }
  if(hit){if(proof)proof->bytes=std::move(*text);return *hit;}
  auto parsed=parse(*text);
  if(proof)proof->bytes=*text;
  // Do not copy the parsed tree for a checkpoint that is still changing.
  auto document=repeated?std::make_shared<const Json>(parsed):nullptr;
  Entry next{std::move(*text),std::move(document)};
  {std::lock_guard lock(mutex);std::swap(cached,next);}
  return parsed;
}
inline void guardQueue(const fs::path& path,QueueValidation* proof=nullptr){
  try{
    auto text=readBytes(path,16*1024*1024);
    if(text&&(!proof||proof->bytes!=text))validateQueueBytes(std::move(*text),proof);
  }catch(const UpgradeRequired&){throw;}catch(...){preserve(path);}
}
} // namespace checkpoint

// Retry eligibility is based on a repaired file environment, never on an
// application version, wall-clock expiry or a guessed Steam identity.
inline std::string identityFileStamp(const fs::path& path) {
  HANDLE file=CreateFileW(path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
      nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
  if(file==INVALID_HANDLE_VALUE)return "unavailable";
  BY_HANDLE_FILE_INFORMATION info{};
  const bool known=GetFileInformationByHandle(file,&info)&&GetFileType(file)==FILE_TYPE_DISK&&
      !(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT));
  CloseHandle(file);if(!known)return "unavailable";
  return normalized(utf8(path.wstring()))+":"+std::to_string(info.dwVolumeSerialNumber)+":"+
      std::to_string(info.nFileIndexHigh)+":"+std::to_string(info.nFileIndexLow)+":"+
      std::to_string(info.ftCreationTime.dwHighDateTime)+":"+std::to_string(info.ftCreationTime.dwLowDateTime)+":"+
      std::to_string(info.ftLastWriteTime.dwHighDateTime)+":"+std::to_string(info.ftLastWriteTime.dwLowDateTime)+":"+
      std::to_string(info.nFileSizeHigh)+":"+std::to_string(info.nFileSizeLow);
}
struct IdentityPrerequisites {
  bool ready=false;
  std::string stamp;
};
inline IdentityPrerequisites identityPrerequisites(const fs::path& helper,const std::string& executable) {
  const auto tool=identityFileStamp(helper),target=identityFileStamp(fs::path(wide(executable)));
  // This worker can now consume the helper's transient-network receipt. The
  // existing one-shot prerequisite recovery must also recognize that repaired
  // behavior when an older worker already exhausted an unconfirmed identity.
  return {tool!="unavailable"&&target!="unavailable",digestKey("identity-worker-manifest-v2\n"+tool+"\n"+target)};
}
inline bool recoverableIdentityFailure(const std::string& reason) {
  return reason=="media-identity-worker-unavailable"||reason=="media-identity-helper-unavailable"||
      reason=="media-identity-target-unavailable"||reason=="media-identity-launch-failed"||
      reason=="media-identity-timeout"||reason=="media-identity-unconfirmed";
}
class Queue {
  fs::path root_;
  static Json normalizedDocument(Json j, bool *invalidatesStatus = nullptr) {
    if (invalidatesStatus) *invalidatesStatus = false;
    if(j.contains("wallpaperPauseOnBattery")&&j["wallpaperPauseOnBattery"].is_boolean())powerPolicy::consume(j["wallpaperPauseOnBattery"].get<bool>());
    const auto changed = [&] { if (invalidatesStatus) *invalidatesStatus = true; };
    if (!j.contains("jobs")) { j["jobs"] = Json::object(); changed(); }
    if (!j.contains("enabled")) j["enabled"] = true;
    // Eligibility changes at this deadline even when no writer publishes a
    // new queue revision. Expired manual scope cannot keep a cached due time.
    const auto manualUntil=j.value("manualUntil",int64_t{0}),manualCheckedAt=now();
    if(manualUntil>0&&(manualUntil<=manualCheckedAt||manualUntil-manualCheckedAt>int64_t(sessionMs))){j["manualUntil"]=0;j["manualState"]="expired";changed();}
    if (!j.contains("active") || !j["active"].is_object()) { j["active"] = Json::object(); changed(); }
    if (invalidatesStatus && (j.value("maxParallel", maximumParallel) != maximumParallel ||
        stringField(j,"queuePolicy","recent-only-v1") != "recent-only-v1" ||
        j.value("catalogPending",false) || stringField(j,"catalogStatus","disabled") != "disabled" ||
        j.value("catalogRetryAt",int64_t{0}) != 0 || !stringField(j,"catalogError").empty())) changed();
    j["maxParallel"] = maximumParallel;
    j["queuePolicy"] = "recent-only-v1";
    j["catalogPending"]=false;j["catalogStatus"]="disabled";j["catalogRetryAt"]=0;j["catalogError"]="";
    // Remove only queue work introduced solely by the retired popular feed.
    // Existing media files and real local/shortcut provenance stay intact.
    for(auto it=j["jobs"].begin();it!=j["jobs"].end();) {
      auto& job=it.value();
      if(stringField(job,"catalogSource")=="popular") {
        const bool local=job.value("localSourceTier",0)==1||!stringField(job,"executable").empty()||!stringField(job.value("localShortcut",Json::object()),"executable").empty()||job.value("requestBindingRevision",uint64_t{0})>0;
        if(local){changed();job["sourceTier"]=job.value("localSourceTier",2);job["catalogSource"]=stringField(job,"localCatalogSource",!stringField(job,"executable").empty()?"ymcc-confirmed":"manual");if(stringField(job,"catalogSource")=="steam-shortcut"&&job.contains("localShortcut"))for(const auto* field:{"executable","steamAccount","shortcutAppId"})job[field]=job["localShortcut"][field];job.erase("chartRank");job.erase("retiredPopular");}
        else if(!j["active"].contains(it.key())){changed();it=j["jobs"].erase(it);continue;}
        else { if(!job.value("retiredPopular",false))changed();job["retiredPopular"]=true; }
      }
      if(job.value("state",std::string{})=="unavailable"||job.value("attempts",0)>=automaticAttemptLimit||job.value("automaticElapsedMs",int64_t{0})>=downloadGameBudget(j,it.key(),job)){
        if(invalidatesStatus&&!(*invalidatesStatus)&&(!job.value("autoStopped",false)||job.value("state",std::string{})!="unavailable"||job.value("retryAt",int64_t{0})!=0||!job.contains("stopReason")))changed();
        job["autoStopped"]=true;job["state"]="unavailable";job["retryAt"]=0;if(!job.contains("stopReason"))job["stopReason"]=stringField(job,"lastError","automatic-budget-exhausted");}
      if (!j["active"].contains(it.key()) && rearmAutomaticNetworkFailure(it.key(), job, manualCheckedAt)) changed();
      ++it;
    }
    const auto session=j.value("session",std::string{});
    for(auto it=j["active"].begin();it!=j["active"].end();) {
      if(stringField(it.value(),"session")!=session) {
        changed();
        if(j["jobs"].contains(it.key())&&j["jobs"][it.key()].value("state",std::string{})=="running")j["jobs"][it.key()]["state"]="pending";
        it=j["active"].erase(it);
      } else ++it;
    }
    return j;
  }
  // Bounded transition evidence; byte progress and no-op checks add nothing.
  // Ordinary exports already include this queue and its progress snapshot.
  static void recordAdmission(Json& j) {
    Json entry={{"enabled",j.value("enabled",true)},
                {"pauseReason",j.value("pauseReason",std::string{})},
                {"resourcePauseReason",j.value("resourcePauseReason",std::string{})},
                {"startupProtectionUntil",j.value("startupProtectionUntil",int64_t{0})},
                {"cpuThreshold",j.value("cpuThreshold",15)}};
    auto& history=j["admissionHistory"];
    if(!history.is_array())history=Json::array();
    if(!history.empty()){auto last=history.back();last.erase("time");if(last==entry)return;}
    entry["time"]=now();history.push_back(std::move(entry));
    while(history.size()>12)history.erase(history.begin());
  }
  struct StatusReadRetired : std::runtime_error { StatusReadRetired():std::runtime_error("media-power-transition"){} };
  static void checkStatusRead(const std::function<bool()>& current){if(current&&!current())throw StatusReadRetired();}
  Json storedQueue(bool* readable=nullptr,checkpoint::QueueValidation* proof=nullptr,const std::function<bool()>& current={}) const {
    checkStatusRead(current);
    if(readable)*readable=false;
    const auto path=root_/L"config"/L"game-media-downloads.json";
    try{auto state=checkpoint::durableQueue(path,proof);if(readable)*readable=true;return state;}
    catch(const checkpoint::UpgradeRequired&){throw;}
    catch(const std::exception& e){
      Json safe={{"enabled",false},{"recoveryRequired",true},{"recoveryReason",e.what()},{"phase","deferred"},{"reason","queue-recovery-required"},{"jobs",Json::object()},{"recoveryBlockedKeys",Json::array()}};
      // Recover only independently valid rows. They remain ineligible until a
      // real inventory confirms them; retry counters/deadlines are not reset.
      checkStatusRead(current);
      try {
        const auto raw=checkpoint::read(path);
        for(auto it=raw.begin();it!=raw.end();++it) {
          const auto& key=it.key();
          if(key=="jobs"||key=="active"||key=="current"||key=="enabled"||key=="workerPid"||key=="workerBirth"||key=="session"||key=="ownerProtocolSession"||key=="sessionClaimed"||key=="phase"||key=="reason"||key=="manualUntil"||key=="manualTargets"||key=="manualTargetRevisions"||key=="recoveryRequired"||key=="recoveryReason"||key=="recoveryBlockedKeys")continue;
          try{checkpoint::fields(Json{{key,it.value()}});safe[key]=it.value();}catch(...){}
        }
        if(raw.contains("jobs")&&raw["jobs"].is_object())for(auto it=raw["jobs"].begin();it!=raw["jobs"].end();++it) {
          bool valid=false;
          try{checkpoint::fields(it.value(),true);valid=targetKey(it.value())==it.key()&&(it.value().value("verified",false)||it.value().value("identityPending",false));}catch(...){}
          if(valid) {auto job=it.value();job["recoveryUnconfirmed"]=true;if(stringField(job,"state")=="running"||stringField(job,"state")=="done")job["state"]="pending";safe["jobs"][it.key()]=std::move(job);}
          else safe["recoveryBlockedKeys"].push_back(it.key());
        }
      }catch(const checkpoint::UpgradeRequired&){throw;}catch(...){}
      return safe;
    }
  }
  Json load(bool *invalidatesStatus = nullptr,bool* readable=nullptr,const std::function<bool()>& current={}) const {return normalizedDocument(storedQueue(readable,nullptr,current),invalidatesStatus);}
  Json readStatus(checkpoint::QueueValidation* proof=nullptr) const {
    try{return checkpoint::queue(statusPath(),proof);}catch(const checkpoint::UpgradeRequired&){throw;}catch(...){return Json::object();}
  }
  static bool statusMatches(const Json& status,const Json& durable) {
    if(status.empty()||stringField(status,"session")!=stringField(durable,"session")||
      status.value("statusRevision",uint64_t{0})<durable.value("statusRevision",uint64_t{0})||
      (status.contains("queueRevision")&&status["queueRevision"]!=durable.value("statusRevision",uint64_t{0})))return false;
    const Json null;
    for(const auto* key:{"enabled","pauseReason","resourcePauseReason","cpuThreshold","startupProtectionUntil","workerPid","workerBirth","manualUntil","manualRequestId","ownerProtocolSession"}) {
      const auto observed = status.find(key), expected = durable.find(key);
      if ((observed == status.end() ? null : *observed) !=
          (expected == durable.end() ? null : *expected)) return false;
    }
    const Json empty = Json::object();
    const auto durableActive = durable.find("active"), statusActive = status.find("active");
    const auto& active = durableActive == durable.end() ? empty : *durableActive;
    const auto& progress = statusActive == status.end() ? empty : *statusActive;
    if (active.size() != progress.size()) return false;
    for (auto it = active.begin(); it != active.end(); ++it) {
      const auto observed = progress.find(it.key());
      if (observed == progress.end() ||
          observed->value("taskStartedAt", int64_t{0}) != it.value().value("taskStartedAt", int64_t{0})) return false;
    }
    return true;
  }
  static bool currentSummaryPolicy(const Json& status) {
    return status.value("summaryPolicyVersion",Json{})==Json(4);
  }
  Json liveStatus(const Json& durable, bool invalidated = false) const {
    auto status=readStatus();
    if(!statusMatches(status,durable))return summary(durable);
    if(!invalidated&&currentSummaryPolicy(status))return status;
    // Normalization or summary policy changes scheduling, not owned progress. Rebuild
    // counts/deadlines from the current jobs while retaining only live fields.
    auto current=summaryFields(durable);
    for(const auto* field:{"active","current","bytes","totalBytes","resumedBytes",
                          "sessionResumedBytes","heartbeatAt","taskStartedAt",
                          "statusRevision","updatedAt","progressNotifiedAt","queueRevision"})
      if(status.contains(field))current[field]=status[field];
    return summary(std::move(current),durable.at("jobs"));
  }
  Json liveStatus() const {
    bool invalidated=false;const auto durable=load(&invalidated);
    return liveStatus(durable,invalidated);
  }
  void writeStatus(const Json& j,checkpoint::QueueValidation* proof=nullptr) const {checkpoint::guardQueue(statusPath(),proof);checkpoint::write(statusPath(),j);}

  fs::path statusPath() const {
    return root_ / L"config" / L"game-media-download-progress.json";
  }
  static void activeSummary(Json &j) {
    if (!j.contains("active") || !j["active"].is_object()) return;
    auto &active = j["active"];
    j["activeCount"] = active.size();
    j["resumedBytes"]=j.value("sessionResumedBytes",uint64_t{0});
    if (active.empty()) return;
    uint64_t bytes = 0, total = 0, resumed = 0; bool known = true;
    int64_t oldest = INT64_MAX, heartbeat = j.value("heartbeatAt",int64_t{0});
    std::string phase = "resolving";
    for (const auto &item : active) {
      bytes += item.value("bytes",uint64_t{0});
      const auto laneTotal=item.value("totalBytes",uint64_t{0});
      total+=laneTotal;
      resumed += item.value("resumedBytes",uint64_t{0});
      known = known && laneTotal > 0;
      oldest = (std::min)(oldest,item.value("taskStartedAt",INT64_MAX));
      heartbeat = (std::max)(heartbeat,item.value("heartbeatAt",int64_t{0}));
      const auto lanePhase=item.value("phase",std::string{});
      if (lanePhase == "downloading") phase = "downloading";
      else if (phase != "downloading" && lanePhase == "publishing") phase = "publishing";
    }
    const auto current=j.find("current");
    const auto key=current==j.end()?std::string{}:current->value("key",std::string{});
    const auto selected=active.find(key);
    j["current"] = selected==active.end()?active.begin().value():*selected;
    if(active.size()==1){
      const auto lanePhase=stringField(j["current"],"phase");
      if(lanePhase=="retrying"||lanePhase=="requesting")phase=lanePhase;
    }
    j["bytes"] = bytes; j["totalBytes"] = known ? total : 0;j["resumedBytes"]=j.value("sessionResumedBytes",resumed);
    j["taskStartedAt"] = oldest == INT64_MAX ? 0 : oldest;
    j["heartbeatAt"] = heartbeat;
    if (downloadsEnabled(j) && !policyBlocked(j) &&
        j.value("resourcePauseReason",std::string{}).empty() &&
        j.value("phase",std::string{}) != "paused") j["phase"] = phase;
  }
  static bool reclaimExited(Json &j) {
    const auto pid = j.value("workerPid",DWORD{0});
    const bool running=std::any_of(j["jobs"].begin(),j["jobs"].end(),[](const Json& row){return row.value("state",std::string{})=="running";});
    if(j.value("active",Json::object()).empty()&&!running&&!pid)return false;
    if (pid && !leaseOwnerGone({{"leasePid",pid},{"leaseBirth",j.value("workerBirth",std::string{})}})) return false;
    for (auto &job:j["jobs"]) if (job.value("state",std::string{}) == "running") job["state"]="pending";
    j["active"]=Json::object();j["activeCount"]=0;j["current"]=Json::object();
    j["taskStartedAt"]=0;j["workerPid"]=0;j["workerBirth"]="";return true;
  }
  static Json summaryFields(const Json& durable) {
    Json result=Json::object();
    for(auto item=durable.begin();item!=durable.end();++item)
      if(item.key()!="jobs")result[item.key()]=item.value();
    return result;
  }
  static Json summary(const Json& durable) {
    return summary(summaryFields(durable),durable.at("jobs"));
  }
  static Json summary(Json j,const Json& jobs) {
    j["summaryPolicyVersion"]=4;
    j["manualSelectedCacheOverride"]=automaticCachePause(stringField(j,"pauseReason"))&&selectedCacheScope(j,jobs);
    size_t done = 0, waiting = 0, failed = 0, unavailable = 0, stopped = 0, excluded = 0;
    std::array<size_t,5> sources{};size_t identifying=0;std::string pendingReason;
    int64_t nextDue = -1;
    bool waitForAlias=false,waitForStore=false;
    size_t waitingForAcceleration=0;
    std::optional<ManualTargetLookup> targets;
    const auto included = [&](const std::string& key) {
      // Scope can expire during this pass, so recheck its time as before.
      if (!scopedManual(j)) return true;
      if (!targets) targets.emplace(j.at("manualTargets"), jobs.size());
      return targets->contains(key);
    };
    for (auto item=jobs.begin();item!=jobs.end();++item) {
      const auto& job=item.value();
      if(inactiveExcludedQueueTool(j,item.key(),job)){++excluded;continue;}
      if(job.value("autoStopped",false))++stopped;
      ++sources[sourcePriority(job)];if(job.value("identityPending",false))++identifying;
      const auto state = job.value("state", std::string{});
      if (included(item.key()) && !itemStopped(job) && state != "done" && state != "running") {
        const auto due =
            (std::max)(int64_t{0}, job.value("retryAt", int64_t{0}));
        if (nextDue < 0 || due < nextDue)
          nextDue = due;
      }
      if (state == "done" || state == "unavailable") {
        ++done;
        if (state == "unavailable") {
          ++unavailable;
          if(waitingForLoopback(item.key(),job)){
            // No work is due until a route recovers. Keep scheduling counters
            // unchanged while distinguishing these jobs from permanent skips.
            ++waitingForAcceleration;
            if(job.value("storeLoopbackRetry",false))waitForStore|=job.value("waitForStoreAlias",false);
            else waitForAlias|=job.value("waitForVideoAlias",false);
          }
        }
      } else {
        ++waiting;if(pendingReason.empty())pendingReason=stringField(job,"lastError");
        if (job.value("attempts", 0) > 0)
          ++failed;
      }
    }
    activeSummary(j);
    if(!scopedManual(j)&&j.value("catalogPending",false)) {
      const auto catalogDue=j.value("catalogRetryAt",int64_t{0});
      if(nextDue<0||catalogDue<nextDue)nextDue=catalogDue;
    }
    if(nextDue>=0) nextDue=(std::max)(nextDue,j.value("cooldownUntil",int64_t{0}));
    size_t manualTotal = 0, manualCompleted = 0;
    Json manualItems = Json::object();
    if (const auto targets = j.find("manualTargets"); targets != j.end() && targets->is_array()) {
      const auto emptyJob = Json::object();
      for (const auto& value : *targets) {
        const auto& key = value.get_ref<const std::string&>();
        const auto found = jobs.find(key);
        const auto& job = found == jobs.end() ? emptyJob : *found;
        if (!inactiveExcludedQueueTool(j, key, job)) {
          ++manualTotal;
          const auto state = stringField(job, "state");
          if (state == "done" || state == "unavailable") ++manualCompleted;
        }
        if (manualItems.size() >= 24) continue;
        Json item = Json::object();
        for (const auto* field : {"state", "lastError", "retryAt", "requestBindingRevision", "autoStopped", "stopReason"}) {
          const auto member = job.find(field);
          if (member != job.end()) item[field] = *member;
        }
        manualItems[key] = std::move(item);
      }
    }
    j["manualItems"]=std::move(manualItems);
    j["manualTotal"]=manualTotal;j["manualCompleted"]=manualCompleted;
    j["nextDueAt"] = nextDue;
    if(waitForAlias)j["waitingVideoAlias"]=true;else j.erase("waitingVideoAlias");
    if(waitForStore)j["waitingStoreAlias"]=true;else j.erase("waitingStoreAlias");
    if(waitingForAcceleration)j["waitingForAcceleration"]=waitingForAcceleration;else j.erase("waitingForAcceleration");
    j["completed"] = done;
    j["remaining"] = waiting;
    j["failed"] = failed;j["pendingReason"]=pendingReason;
    j["unavailable"] = unavailable;j["autoStopped"] = stopped;
    j["total"] = jobs.size()-excluded;
    j["sourceCounts"]={{"popular",sources[0]},{"steamNative",sources[1]},{"steamShortcuts",sources[2]},{"ymccConfirmed",sources[3]},{"other",sources[4]},{"identifying",identifying}};
    return j;
  }
  void save(Json &j, bool wakeOwner = true,
            const Json *validatedPrevious = nullptr,
            checkpoint::QueueValidation* durableProof = nullptr, const Json* unchangedDurable = nullptr,
            const std::function<bool()>& current = {},
            checkpoint::QueueValidation* validatedStatusProof = nullptr) const {
    // The optional status was validated under this same root lock. Resource
    // publication does not yield or invoke callbacks before this save; guards
    // still validate both files immediately before their atomic replacements.
    checkpoint::QueueValidation localStatusProof, localDurableProof;
    auto* statusProof = validatedStatusProof ? validatedStatusProof : &localStatusProof;
    auto previous = validatedPrevious ? *validatedPrevious : readStatus(statusProof);
    if(!validatedPrevious){
      bool same=false;
      if(unchangedDurable&&durableProof&&durableProof->bytes){
        try{
          const auto bytes=checkpoint::readBytes(root_/L"config"/L"game-media-downloads.json",16*1024*1024);
          same=bytes==durableProof->bytes;
          if(bytes&&!same)checkpoint::parseBytes(*bytes,1,"schemaVersion");
        }catch(const checkpoint::UpgradeRequired&){throw;}
        catch(const std::exception&){}
      }
      // The status comparison already validates the durable bytes. Retain
      // that proof only until guardQueue reopens the file below. Never reuse
      // the normalized state or skip the final check for a changed schema.
      const bool matched = same ? statusMatches(previous, *unchangedDurable)
          : statusMatches(previous, durableProof ? load()
              : normalizedDocument(storedQueue(nullptr, &localDurableProof)));
      if (!durableProof) durableProof = &localDurableProof;
      if(!matched)previous=Json::object();
    }
    if (!previous.empty() &&
        previous.value("session", std::string{}) ==
            j.value("session", std::string{}) &&
        previous.value("current", Json::object()) ==
            j.value("current", Json::object()) &&
        previous.value("taskStartedAt", int64_t{0}) ==
            j.value("taskStartedAt", int64_t{0}) &&
        previous.value("heartbeatAt", int64_t{0}) >
            j.value("heartbeatAt", int64_t{0})) {
      for (const auto *field : {"bytes", "totalBytes", "heartbeatAt"})
        if (previous.contains(field))
          j[field] = previous[field];
      const auto active = [](const std::string &phase) {
        return phase == "starting" || phase == "resolving" ||
               phase == "downloading" || phase == "publishing";
      };
      if (downloadsEnabled(j) && !policyBlocked(j) &&
          j.value("resourcePauseReason", std::string{}).empty() &&
          active(j.value("phase", std::string{})) &&
          active(previous.value("phase", std::string{})))
        j["phase"] = previous["phase"];
    }
    if (previous.value("session",std::string{}) == j.value("session",std::string{}) &&
        j.contains("active") && previous.contains("active")) {
      for (auto item=j["active"].begin();item!=j["active"].end();++item) {
        const auto old = previous["active"].value(item.key(),Json::object());
        if (old.value("taskStartedAt",int64_t{-1}) == item.value().value("taskStartedAt",int64_t{0}) &&
            old.value("heartbeatAt",int64_t{0}) > item.value().value("heartbeatAt",int64_t{0}))
          for (const auto *field:{"bytes","totalBytes","heartbeatAt","phase","resumedBytes"})
            if (old.contains(field)) item.value()[field]=old[field];
      }
    }
    if(previous.value("session",std::string{})==j.value("session",std::string{}))
      j["sessionResumedBytes"]=(std::max)(j.value("sessionResumedBytes",uint64_t{0}),previous.value("sessionResumedBytes",uint64_t{0}));
    activeSummary(j);
    j["statusRevision"] = (std::max)(previous.value("statusRevision",uint64_t{0}),j.value("statusRevision",uint64_t{0})) + 1;
    j["updatedAt"] = now();
    j["schemaVersion"] = 1;
    const auto path=root_/L"config"/L"game-media-downloads.json";
    checkpoint::guardQueue(path,durableProof);checkpoint::guardQueue(statusPath(),statusProof);
    if(current&&!current())throw std::runtime_error("media-power-transition");
    checkpoint::write(path,j,current);
    auto status=summary(j);status["queueRevision"]=j["statusRevision"];writeStatus(status,statusProof);
    notify(root_, wakeOwner);
  }

public:
  explicit Queue(fs::path root) : root_(std::move(root)) {}
  const fs::path &root() const { return root_; }
  Json snapshot(const std::function<bool()>& current={}) const {
    checkStatusRead(current);
    try {
      Lock lock(root_);
      bool invalidated=false,readable=false;const auto durable=load(&invalidated,&readable,current);
      checkStatusRead(current);
      auto status=liveStatus(durable,invalidated);status["checkpointReadable"]=readable;
      checkStatusRead(current);
      return status;
    } catch (const StatusReadRetired&) {
      throw;
    } catch (const checkpoint::UpgradeRequired&) {
      checkStatusRead(current);
      return {{"enabled",false},{"phase","deferred"},{"reason","media-download-checkpoint-upgrade-required"},{"workerPid",0},{"checkpointReadable",false}};
    } catch (...) {
      checkStatusRead(current);
      return {{"enabled",false},{"phase", "deferred"},
              {"reason", "queue-unreadable"},{"checkpointReadable",false},
              {"workerPid", 0}};
    }
  }
  std::string workerManualRequest(const std::string& token,const std::string& key) const {
    try {
      Lock lock(root_);
      bool invalidated=false;
      const auto durable=load(&invalidated);
      // Matching progress cannot create a manual window missing from the queue.
      if(durable.value("manualUntil",int64_t{0})<=0)return {};
      const auto intent=liveStatus(durable,invalidated);
      if(stringField(intent,"session")==token&&manualRun(intent)&&manualTarget(intent,key))
        return stringField(intent,"manualRequestId");
    }catch(...){ /* An unreadable snapshot cannot authorize manual work. */ }
    return {};
  }
  bool progress(const std::string &token,const std::string &phase,uint64_t bytes,uint64_t total) {
    return progress(token,"",phase,bytes,total);
  }
  bool progress(const std::string &token,const std::string &key,const std::string &phase,
                uint64_t bytes,uint64_t total,int* requestedLanes=nullptr) {
    Lock lock(root_);bool invalidated=false;const auto durable=load(&invalidated);
    auto j=liveStatus(durable,invalidated);
    if (!policyAllowed(j,token) || !j.value("resourcePauseReason",std::string{}).empty()) return false;
    const auto priorPhase=j.value("phase",std::string{});
    const auto selected=key.empty()?j.value("current",Json::object()).value("key",std::string{}):key;
    // j stays local and unchanged through the manual admission checks.
    const auto active=j.find("active");
    Json* lane=nullptr;
    if(active!=j.end()&&active->is_object()){
      const auto found=active->find(selected);
      if(found!=active->end())lane=&*found;
    }
    if(!key.empty()&&!lane)return false;
    // Check the existing progress read, not every network chunk. A different
    // game joining the manual batch must not interrupt a current transfer.
    if(!key.empty()&&manualRun(durable)&&manualTarget(durable,key)&&
       durable.contains("manualTargetRevisions")&&durable.at("jobs").contains(key)&&durable.at("active").contains(key)){
      const auto& job=durable.at("jobs").at(key);
      const auto& claim=durable.at("active").at(key);
      if(stringField(claim,"session")==token&&stringField(claim,"key")==key&&
         job.value("requestBindingRevision",uint64_t{0})>claim.value("requestBindingRevision",uint64_t{0})&&
         boundManualVideo(durable.at("manualTargetRevisions"),key,job))
        throw std::runtime_error("media-stale-video-choice");
      if(requestedLanes&&scopedManual(durable)&&durable.value("workerPid",DWORD{})==GetCurrentProcessId()&&
         stringField(claim,"session")==token&&durable["manualTargets"].size()>size_t(durable.value("parallelSlots",1))&&
         selectedCacheScope(durable,durable.at("jobs")))
        *requestedLanes=permittedDownloadLanes(durable,token);
    }
    if(lane){
      auto &item=*lane;item["phase"]=phase;item["bytes"]=bytes;item["totalBytes"]=total;item["heartbeatAt"]=now();
      activeSummary(j);
    } else {j["phase"]=phase;j["bytes"]=bytes;j["totalBytes"]=total;}
    j["statusRevision"]=j.value("statusRevision",uint64_t{0})+1;
    j["heartbeatAt"]=now();j["updatedAt"]=now();
    const bool emit=priorPhase!=j.value("phase",std::string{}) || now()-j.value("progressNotifiedAt",int64_t{0})>=1000;
    if (emit) j["progressNotifiedAt"]=now();
    writeStatus(j);if (emit) notify(root_,false);return true;
  }
  void resumed(const std::string &token,const std::string &key,uint64_t bytes) {
    if(!bytes) return;
    Lock lock(root_);auto j=liveStatus();
    if(token.empty()||j.value("session",std::string{})!=token)return;
    const auto active=j.find("active");
    if(active==j.end()||!active->is_object())return;
    const auto lane=active->find(key);
    if(lane==active->end())return;
    auto &item=*lane;item["resumedBytes"]=bytes+item.value("resumedBytes",uint64_t{0});
    j["sessionResumedBytes"]=bytes+j.value("sessionResumedBytes",uint64_t{0});
    j["statusRevision"]=j.value("statusRevision",uint64_t{0})+1;activeSummary(j);writeStatus(j);notify(root_,false);
  }
  Json document() const {
    Lock lock(root_);
    return load();
  }
  // A new Hosts mapping is only a hint. Admit one ordinary job and leave all
  // others stopped until an actual transfer proves the corresponding route.
  enum class Alias { video, store };
  bool tryNewAlias(Alias alias,const std::function<bool()>& current) {
    Lock lock(root_);requireCommitCurrent(current);
    bool readable=false;
    auto j=load(nullptr,&readable);
    // This only queues work. Preserve the cooldown in nextDueAt and let
    // start() enforce it; the Hosts change may be the only notification.
    if(!readable||!j.value("enabled",true)||manualRun(j)||policyBlocked(j)||
       j.value("recoveryRequired",false)||j.value("workerPid",DWORD{})||
       !j["active"].empty()||!stringField(j,"resourcePauseReason").empty())return false;
    Json* candidate=nullptr;
    // A single probe gates all other waiters. Prefer the earliest usable
    // slot, retaining recency when both would start at the same time.
    const auto earliest=(std::max)(now(),j.value("cooldownUntil",int64_t{}));
    int64_t candidateDue=0;
    int64_t ordinaryDue=INT64_MAX;
    const auto* waiting=alias==Alias::store?"waitForStoreAlias":"waitForVideoAlias";
    for(auto it=j["jobs"].begin();it!=j["jobs"].end();++it){
      auto& job=it.value();
      if(!itemStopped(job)&&stringField(job,"state")!="done"){
        const auto due=job.value("retryAt",int64_t{});
        if(stringField(job,"state")!="pending"||due<=earliest||job.contains("sharedSleepWindow")||
           job.value("recoveryUnconfirmed",false)||stringField(job,"lastError")=="media-http-429")return false;
        ordinaryDue=(std::min)(ordinaryDue,due);
        continue;
      }
      if(job.value("storeLoopbackRetry",false)!=(alias==Alias::store)||
         !job.value(waiting,false)||!waitingForLoopback(it.key(),job))continue;
      job.erase(waiting);
      const auto due=(std::max)({earliest,job.value("retryAt",int64_t{}),job.value("loopbackCacheDueAt",int64_t{})});
      if(!candidate||due<candidateDue||
         (due==candidateDue&&job.value("lastPlayed",int64_t{})>candidate->value("lastPlayed",int64_t{}))){
        candidate=&job;
        candidateDue=due;
      }
    }
    if(!candidate||candidateDue>=ordinaryDue)return false;
    retryOnLoopback(*candidate);
    save(j,false,nullptr,nullptr,nullptr,current);
    return true;
  }
  bool recheck(const std::function<bool()>& current={}) {
    Lock lock(root_);const auto stored=storedQueue();auto j=normalizedDocument(stored);
    // Only a proved-exited PID/birth lease may be reclaimed. No live worker,
    // completed job, retry deadline or saved user setting is changed.
    const bool reclaimed=reclaimExited(j);
    const auto status=readStatus();
    if(!reclaimed&&j==stored&&statusMatches(status,j)&&currentSummaryPolicy(status))return false;
    save(j,true,nullptr,nullptr,nullptr,current);return true;
  }
  bool configureWallpaperPower(bool enabled){
    const bool changed=powerPolicy::own(enabled);
    Lock lock(root_,200);auto j=load();
    if(j.value("wallpaperPauseOnBattery",false)==enabled)return changed;
    j["wallpaperPauseOnBattery"]=enabled;save(j);return true;
  }
  void configure(bool enabled, const std::string &pause,
                 int cpuThreshold = 15,const std::function<bool()>& current={}) {
    Lock lock(root_);
    checkpoint::QueueValidation durableProof;
    const auto stored=storedQueue(nullptr,&durableProof);
    auto j=normalizedDocument(stored);const auto status=readStatus();
    const bool normalizedUnchanged=j==stored;
    const bool migrated=!normalizedUnchanged||!statusMatches(status,j)||!currentSummaryPolicy(status);
    // A timed normalization or preference observation cannot be replayed from prior data.
    const bool canReuse=normalizedUnchanged&&durableProof.bytes&&durableProof.bytes->size()<=64*1024&&
        j.value("manualUntil",int64_t{0})<=0&&!j.contains("wallpaperPauseOnBattery");
    const bool reclaimed = reclaimExited(j);
    if (!reclaimed && !migrated && j.value("enabled", true) == enabled &&
        j.value("pauseReason", std::string{}) == pause &&
        j.value("cpuThreshold", 15) == cpuThreshold)
      return;
    j["enabled"] = enabled;
    j["cpuThreshold"] = (std::clamp)(cpuThreshold, 5, 90);
    j["pauseReason"] = pause;
    recordAdmission(j);
    save(j,true,nullptr,&durableProof,canReuse?&stored:nullptr,current);
  }
  bool resource(const std::string &reason, std::optional<double> cpu = {},
                int64_t startupUntil = 0, const std::string &requiredSession = {},
                const Json *observedAdmission = nullptr) {
    Lock lock(root_);
    checkpoint::QueueValidation durableProof, statusProof;
    bool invalidated = false;
    auto durable = normalizedDocument(storedQueue(nullptr, &durableProof), &invalidated);
    if (observedAdmission && !sameResourceAdmission(durable, *observedAdmission))
      return false;
    // Resource observations made during work cannot reopen a handed-back
    // session or overwrite a later cancellation, OFF setting or session.
    if (!requiredSession.empty() &&
        (!policyAllowed(durable, requiredSession) || terminalReceipt(durable, requiredSession)))
      return false;
    auto previous = readStatus(&statusProof);
    if (!statusMatches(previous, durable)) previous = Json::object();
    // Only a matching persisted progress record can suppress publication.
    if (!invalidated && !previous.empty() && currentSummaryPolicy(previous) &&
        previous.value("resourcePauseReason", std::string{}) == reason &&
        previous.value("resourceChecked", false) &&
        previous.value("startupProtectionUntil", int64_t{0}) == startupUntil)
      return true;
    auto &j = durable;
    j["resourceChecked"] = true;
    j["resourcePauseReason"] = reason;
    j["startupProtectionUntil"] = startupUntil;
    if (cpu)
      j["systemCpuPct"] = std::round(*cpu * 10) / 10;
    if (!reason.empty())
      j["phase"] = "paused";
    else if (j.value("phase", std::string{}) == "paused")
      j["phase"] = j["jobs"].empty() ? "idle" : "pending";
    recordAdmission(j);
    save(j, false, &previous, &durableProof, nullptr, {}, &statusProof);
    return true;
  }
  // Existing owner/inventory wakes only. No timer, hashing or game launch.
  size_t recoverIdentityPrerequisites(const fs::path& helper,
      const std::function<bool(const Json&)>& shortcutIsCurrent = {}, bool ownerMayCompleteBulk = false) {
    bool beforeReadable=false;
    const auto before=[&]{Lock lock(root_);return load(nullptr,&beforeReadable);}();
    if(!downloadsEnabled(before)||policyBlocked(before)||powerPolicy::blocked()||before.value("workerPid",DWORD{0})>0)return 0;
    const auto currentMembership=[&](const Json& job){
      if(!shortcutIsCurrent)return false;
      try{return shortcutIsCurrent(job);}catch(...){return false;}
    };
    Store store(root_);
    const auto localOwnerCurrent=[&](const Json& job){
      try{
        if(!store.consoleOwnerCurrent(job))return false;
        const auto entry=store.resolve({{"executable",stringField(job,"executable")}});
        return !entry.value("deleted",false)&&!entry.value("dynamicReady",false)&&
               !entry.value("manualSlots",Json::object()).value("dynamic",false)&&
               !entry.value("deletedSlots",Json::object()).value("dynamic",false)&&
               entry.value("selectedVideo",Json::object()).empty()&&!pendingMediaRefresh(entry,"dynamic");
      }catch(...){return false;}
    };
    const auto exactIdentity=[&](const Json& job){
      if(job.value("identityPending",false)||!job.value("verified",false))return false;
      const auto id=job.value("appId",int64_t{0});
      if(id<=0||id>2147483647||identityFileStamp(fs::path(wide(stringField(job,"executable"))))=="unavailable")return false;
      const auto identity=pendingShortcut(job)?store.shortcutWallpaperIdentity(stringField(job,"executable")):store.identity(stringField(job,"executable"));
      return identity.value("verified",false)&&identity.value("appId",int64_t{0})==id;
    };
    const auto currentCachedAppId=[&](const Json& job)->int64_t{
      const auto exe=stringField(job,"executable");
      if(identityFileStamp(fs::path(wide(exe)))=="unavailable")return 0;
      const auto identity=pendingShortcut(job)?store.shortcutWallpaperIdentity(exe):store.identity(exe);const auto id=identity.value("appId",int64_t{0});
      return identity.value("verified",false)&&id>0&&id<=2147483647?id:0;
    };
    std::vector<std::pair<std::string,Json>> candidates;
    for(auto it=before["jobs"].begin();it!=before["jobs"].end();++it) {
      const auto& job=it.value();
      if(!itemStopped(job))continue;
      if(job.value("identityPending",false)&&stringField(job,"lastError")=="media-console-download-failed"){
        const bool local=pendingLocalConsole(job),shortcut=pendingShortcut(job);
        if(!local&&!shortcut)continue;
        const auto* offer=localConsoleOffer(job);
        const auto observed=job.find("lastIdentityObservation");
        if(observed==job.end()||!observed->is_object())continue;
        const auto stage=stringField(*observed,"consoleFallbackStage");
        const auto oldStamp=stringField(job,"identityPrerequisiteStamp");
        if(!offer||oldStamp.empty()||stringField(*observed,"consoleOfferId")!=offer->id||
           (stage!="transferring"&&stage!="transfer-helper-failed"&&stage!="transfer-output-unavailable"&&stage!="transfer-size-mismatch"))continue;
        const auto proof=identityPrerequisites(helper,stringField(job,"executable"));
        if(proof.ready&&proof.stamp!=oldStamp&&localOwnerCurrent(job)&&(!shortcut||currentMembership(job)))
          candidates.emplace_back(it.key(),Json{{"before",job},{"localOwner",true},{"stamp",proof.stamp},{"membershipRestored",shortcut}});
        continue;
      }
      if(pendingLocalConsole(job)){
        if(!job.value("identityPending",false)||!recoverableIdentityFailure(stringField(job,"lastError"))||!localOwnerCurrent(job))continue;
        const auto cachedAppId=currentCachedAppId(job);
        if(cachedAppId>0)candidates.emplace_back(it.key(),Json{{"before",job},{"localOwner",true},{"cachedAppId",cachedAppId}});
        else{
          const auto proof=identityPrerequisites(helper,stringField(job,"executable"));
          if(proof.ready&&proof.stamp!=stringField(job,"identityPrerequisiteStamp"))
            candidates.emplace_back(it.key(),Json{{"before",job},{"localOwner",true},{"stamp",proof.stamp}});
        }
        continue;
      }
      if(!pendingShortcut(job))continue;
      // Returning to the original account/shortcut is a real prerequisite
      // repair even when the helper and EXE themselves have not changed.
      // A removed/foreign/unreadable shortcut supplies no recovery authority.
      const bool membershipRestored=stringField(job,"lastError")=="media-shortcut-no-longer-current";
      const bool identityPending=job.value("identityPending",false);
      if(membershipRestored?!currentMembership(job):!identityPending||!recoverableIdentityFailure(stringField(job,"lastError")))continue;
      if(!identityPending){
        // A canonical download already has its identity. Restored membership
        // needs the same exact cached AppID, never an identity-helper launch.
        if(membershipRestored&&it.key()==targetKey(job)&&exactIdentity(job))
          candidates.emplace_back(it.key(),Json{{"before",job},{"membershipRestored",true},{"verifiedMembership",true}});
        continue;
      }
      // identifyShortcut already consumes a current verified cache before it
      // needs a helper. The same exact-file repair can revive this placeholder.
      const auto cachedAppId=currentCachedAppId(job);
      if(cachedAppId>0&&it.key()==targetKey(job)&&currentMembership(job)){
        candidates.emplace_back(it.key(),Json{{"before",job},{"membershipRestored",true},{"cachedAppId",cachedAppId}});
        continue;
      }
      const auto proof=identityPrerequisites(helper,stringField(job,"executable"));
      if(proof.ready&&(membershipRestored||proof.stamp!=stringField(job,"identityPrerequisiteStamp"))&&
         (membershipRestored||currentMembership(job)))
        candidates.emplace_back(it.key(),Json{{"before",job},{"stamp",proof.stamp},{"membershipRestored",true}});
    }
    const auto bulkRequest=ownerMayCompleteBulk?stringField(before,"manualRequestId"):std::string{};
    const auto acknowledgedEmptyBulk=[&](const Json& state){
      const auto inventory=stringField(state,"inventoryRequestId");
      return !bulkRequest.empty()&&stringField(state,"manualRequestId")==bulkRequest&&
             manualRun(state)&&!scopedManual(state)&&stringField(state,"manualState")=="requested"&&
             !inventory.empty()&&stringField(state,"inventoryReadyId")==inventory&&
             stringField(state,"phase")!="starting"&&state.value("workerPid",DWORD{0})==0&&
             state["active"].empty()&&!state.value("recoveryRequired",false)&&manualWorkComplete(state);
    };
    // A receipt that arrives during this pass has its own wake. Closing on
    // it now could clear manual admission before restored membership is read.
    const bool closeEmptyBulk=candidates.empty()&&beforeReadable&&acknowledgedEmptyBulk(before);
    if(candidates.empty()&&!closeEmptyBulk)return 0;
    Lock lock(root_);bool readable=false;auto j=load(nullptr,&readable);
    if(!downloadsEnabled(j)||policyBlocked(j)||powerPolicy::blocked()||j.value("workerPid",DWORD{0})>0)return 0;
    if(closeEmptyBulk&&readable&&acknowledgedEmptyBulk(j)){
      j["manualUntil"]=0;j["manualState"]="completed";
      save(j,false);
      return 0;
    }
    size_t recovered=0;
    for(const auto& [key,proof]:candidates) {
      if(!j["jobs"].contains(key)||j["jobs"][key]!=proof["before"]||j["active"].contains(key))continue;
      if(proof.value("localOwner",false)&&!localOwnerCurrent(j["jobs"][key]))continue;
      if(proof.value("membershipRestored",false)&&!currentMembership(j["jobs"][key]))continue;
      if(proof.value("verifiedMembership",false)&&!exactIdentity(j["jobs"][key]))continue;
      if(proof.contains("cachedAppId")&&currentCachedAppId(j["jobs"][key])!=proof.value("cachedAppId",int64_t{0}))continue;
      auto& job=j["jobs"][key];
      if(proof.contains("stamp")){
        const auto current=identityPrerequisites(helper,stringField(job,"executable"));
        if(!current.ready||current.stamp!=stringField(proof,"stamp"))continue;
        // A helper upgrade alone need not repeat a failed Steam search for
        // a console shortcut whose owner already supplied the video. Check
        // under the commit lock: an editor can publish during membership I/O.
        if(stringField(job,"lastError")=="media-identity-unconfirmed"&&pendingShortcut(job)&&localConsoleOffer(job)){
          const auto exe=stringField(job,"executable");
          const auto media=store.resolve({{"executable",exe}});
          if(stringField(media,"key")=="exe-"+digestKey(normalized(exe))&&media.value("appId",int64_t{0})==0&&
             media.value("dynamicReady",false)&&media.value("manualSlots",Json::object()).value("dynamic",false)&&
             !pendingMediaRefresh(media,"dynamic")&&!pendingMediaRefresh(media,"static"))continue;
        }
      }
      job["identityRecoveryReason"]=stringField(job,"lastError");
      if(proof.contains("stamp"))job["identityPrerequisiteStamp"]=proof["stamp"];
      resetAutomaticBudget(job);job["lastError"]="";++recovered;
    }
    if(recovered)save(j);
    return recovered;
  }
  // Only a newly saved bulk manual request returns a receipt ID.
  std::string requestSupplement(bool manual=false,const std::string& onlyKey={},const std::function<bool()>& current={}){
    std::string requestId;
    const auto requireCurrent=[&]{if(current&&!current())throw std::runtime_error("media-power-transition");};
    {Lock lock(root_);requireCurrent();auto j=load();
      if(!onlyKey.empty()&&(!manual||!j["jobs"].contains(onlyKey)||excludedQueueTool(j["jobs"][onlyKey])))throw std::runtime_error("media-download-target-unavailable");
      if(manual){
        if(manualRun(j)){
          if(onlyKey.empty())return {};
          const bool appended=scopedManual(j)&&!manualTarget(j,onlyKey);
          const auto session=stringField(j,"session");
          const bool extend=appended&&!session.empty()&&j.value("workerPid",DWORD{})&&
              stringField(j,"manualSession")==session&&stringField(j,"manualSessionRequest")==stringField(j,"manualRequestId")&&
              selectedCacheScope(j,j["jobs"]);
          if(appended){
            if(j["manualTargets"].size()>=24)throw std::runtime_error("media-download-selection-limit");j["manualTargets"].push_back(onlyKey);
          }
          const auto revision=j["jobs"][onlyKey].value("requestBindingRevision",uint64_t{0});
          if(!j.contains("manualTargetRevisions")||!j["manualTargetRevisions"].is_object())j["manualTargetRevisions"]=Json::object();
          if(j["manualTargetRevisions"].contains(onlyKey)&&j["manualTargetRevisions"][onlyKey]==revision)return {};
          j["manualTargetRevisions"][onlyKey]=revision;j["manualRequestId"]=randomId();
          // Only a new game in the same verified batch can grow its live pool.
          // Replacements, bulk requests and automatic sessions keep their fences.
          const bool grow=extend&&selectedCacheScope(j,j["jobs"]);
          if(grow)j["manualSessionRequest"]=j["manualRequestId"];
          j["manualPriorityKey"]=onlyKey;resetAutomaticBudget(j["jobs"][onlyKey]);save(j,true,nullptr,nullptr,nullptr,current);
          if(grow)notifyVideoAppend(root_,session);
          return {};
        }
        j["manualUntil"]=now()+sessionMs;j["manualRequestId"]=randomId();j["manualState"]="requested";j["reason"]="";
        j.erase("manualTargets");j.erase("manualPriorityKey");j.erase("manualTargetRevisions");
        if(j.value("workerPid",DWORD{0})>0){j["manualSession"]=j.value("session",std::string{});j["manualSessionRequest"]=j["manualRequestId"];}
        if(!onlyKey.empty()){
          j["manualTargets"]=Json::array({onlyKey});j["manualTargetRevisions"]={{onlyKey,j["jobs"][onlyKey].value("requestBindingRevision",uint64_t{0})}};j["manualPriorityKey"]=onlyKey;j["inventoryAwaitUntil"]=0;resetAutomaticBudget(j["jobs"][onlyKey]);save(j,true,nullptr,nullptr,nullptr,current);return {};
        }
        requestId=stringField(j,"manualRequestId");
        j["inventoryAwaitUntil"]=now()+10000;
        if(j.value("catalogPending",false))j["catalogRetryAt"]=0;
        // One explicit bulk retry; scoped choices never reset unrelated backoff.
        for(auto& job:j["jobs"]){
          const auto state=stringField(job,"state");
          if(excludedQueueTool(job)||(state!="pending"&&state!="unavailable"))continue;
          // A bulk retry cannot repair a shortcut that now points to another EXE.
          // The existing wake can recover it once the exact membership returns.
          if(state=="unavailable"&&job.value("identityPending",false)&&pendingShortcut(job)&&
             stringField(job,"lastError")=="media-shortcut-no-longer-current"){
            const auto observed=job.find("lastShortcutObservation");
            if(observed!=job.end()&&observed->is_object()&&stringField(*observed,"reason")=="shortcut-target-changed"&&
               stringField(*observed,"expectedAccount")==stringField(job,"steamAccount")&&
               observed->contains("provenanceRevision")&&(*observed)["provenanceRevision"].is_number_integer()&&
               (*observed)["provenanceRevision"]==job.value("provenanceRevision",uint64_t{0}))continue;
          }
          job["state"]="pending";resetAutomaticBudget(job);
        }
      }

      j["inventoryRequestId"]=randomId();j["inventoryRequestedAt"]=now();save(j,true,nullptr,nullptr,nullptr,current);
    }
    signalInventoryChanged(root_);
    return requestId;
  }
  void inventoryReady(const std::string& id,const std::function<bool()>& current={}){
    if(id.empty())return;
    Lock lock(root_);auto j=load();
    if(!currentManualInventory(j,id))return;
    j["inventoryReadyId"]=id;save(j,true,nullptr,nullptr,nullptr,current);
  }
  std::string cancelManual(const std::optional<std::string>& expectedRequestId=std::nullopt){
    Lock lock(root_);auto j=load();
    const auto until=j.value("manualUntil",int64_t{0});
    if(!until)return {};
    const auto requestId=stringField(j,"manualRequestId");
    if(expectedRequestId&&(until<0||expectedRequestId->empty()||*expectedRequestId!=requestId))return {};
    j["manualUntil"]=0;j["manualState"]="cancelled";save(j);
    return until>0?requestId:std::string{};
  }
  void rejectManualUpgrade(const std::string& token,const std::string& reason="download-manual-worker-upgrade-required",const std::function<bool()>& current={}){update(token,[&](Json& j){j["manualUntil"]=0;j["manualState"]="component-upgrade-required";j["reason"]=reason;},current);}
  // Compatibility entry points for older UIs. Popular discovery is retired.
  void requestCatalog() {}
  bool catalogDue(const std::string&) const {return false;}
  void catalogResult(const std::string&,bool,const std::string& = {},size_t = 0) {}
  void enqueueCatalog(const Json&) {}
  void enqueue(const Json &targets,const std::string& requiredSession={},const Json& demand=Json::object(),const Json& replacementClaim=Json::object(),Json* unchangedSnapshot=nullptr,
               const std::function<bool()>& current={}) {
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
    auto* const peak=custom_steam_library::identity_cache::ipcPeak::current;
    if(peak)peak->enqueueReached=true;
#endif
    if(!steamDemand::allowed(demand))return;
    if (!targets.is_array() || targets.size() > 10000)
      throw std::runtime_error("media-inventory-invalid");
    if (targets.empty())
      return;
    struct PreparedTarget {Json target;uint64_t revision;};
    std::vector<PreparedTarget> pending;
    Store store(root_);
    // Admission uses binding fields, so it does not need the UI lease projection.
    const auto entries = [&] { Lock lock(root_); return store.queueAdmissionEntriesLocked(); }();
    const Json empty=Json::object();
    const auto lookup=[&](const Json& rows,const std::string& key)->const Json&{
      const auto it=rows.find(key);
      return it==rows.end()?empty:*it;
    };
    const auto prepareMedia=[&](Json& target,const Json& e){
      // The shared index supplies metadata; file observations stay local to this admission.
      std::array<bool,2> ready{};
      for (size_t i=0;i<mediaSlots.size();++i){
        const auto* slot=mediaSlots[i];
        if (e.value(std::string(slot) + "Ready", false)) {
          std::error_code ec;
          const auto assets=e.find("assets");
          ready[i]=assets!=e.end()&&assets->contains(slot)&&
              fs::is_regular_file(store.assetPath((*assets)[slot]), ec) && !ec;
        }
      }
      const bool refresh = e.value("refreshRequested", false),upgrade=needsVideoQualityUpgrade(e,now(),ready[1]);
      target["videoQualityPolicy"]=videoQualityPolicy;if(upgrade)target["qualityUpgradeRevision"]=e.value("bindingRevision",uint64_t{0});else target.erase("qualityUpgradeRevision");
      if (e.value("deleted", false) || complete(e, now(),&ready) && !refresh && !upgrade)
        return false;
      if(e.contains("selectedVideo"))target["selectedVideo"]=e["selectedVideo"];
      target.erase("requestBindingRevision");
      if (refresh)
        target["requestBindingRevision"] =
            e.value("bindingRevision", uint64_t{0});
      return true;
    };
    // Share scan bytes only during preparation. The locked pass must read current identity.
    std::shared_ptr<const Json> admissionScan;
    // Candidate addresses are stable only within this batch's immutable scan.
    std::optional<Store::InventoryAliasPaths> aliasPaths;
    if (targets.size() >= 8) aliasPaths.emplace();
    for (auto target : targets) {
      // Re-read local identity before filtering a formerly unverified shortcut.
      if((target.contains("appId")&&target["appId"].is_number_integer()&&
          custom_steam_library::builtinExcludedSteamAppId(target["appId"]))||stringField(target,"catalogSource")=="popular")continue;
      const auto exe = target.value("executable", std::string{});
      if (!exe.empty()) {
        auto identity = pendingShortcut(target)
            ? store.shortcutWallpaperIdentity(exe, nullptr, nullptr, &admissionScan, {}, aliasPaths ? &*aliasPaths : nullptr)
            : store.identity(exe);
        if (!identity.value("verified", false)) {
          if(!pendingShortcut(target)&&!pendingLocalConsole(target))continue;
          target["appId"]=0;target["verified"]=false;target["identityPending"]=true;
          if(bareFrontendShortcut(target))continue;
        } else {
          target["appId"] = identity.value("appId", int64_t{0});target["verified"] = true;target.erase("identityPending");
          if(pendingLocalConsole(target))target["catalogSource"]="ymcc-confirmed";
        }
      }
      const auto key=targetKey(target);
      if (key.empty() || (!target.value("verified", false)&&!target.value("identityPending",false)))
        continue;
      const auto& e=lookup(*entries,key);
      if(!prepareMedia(target,e))continue;
      pending.push_back({std::move(target),e.value("bindingRevision",uint64_t{0})});
    }
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
    if(peak)peak->queuePrepared=static_cast<unsigned>(pending.size());
#endif
    Lock lock(root_);
    if(!steamDemand::allowed(demand))return;
    bool readable=false;
    auto stored=storedQueue(&readable);
    // Only an ordinary admission leaves the status identity untouched and
    // has no manual deadline to re-evaluate at save time.
    const bool reuseForStatus=readable&&requiredSession.empty()&&stored.value("manualUntil",int64_t{0})==0;
    bool invalidated=false;
    const bool replyFromRead=unchangedSnapshot&&reuseForStatus;
    auto j=normalizedDocument(std::move(stored),replyFromRead?&invalidated:nullptr);
    const auto inventoryId=stringField(demand,"inventoryRequestId",stringField(demand,"inventoryBatchId"));
    if(!inventoryId.empty()&&!currentManualInventory(j,inventoryId))return;
    const auto replyIfUnchanged=[&] {
      if(!replyFromRead)return;
      try{
        if(j.contains("wallpaperPauseOnBattery")&&j["wallpaperPauseOnBattery"].is_boolean())
          powerPolicy::consume(j["wallpaperPauseOnBattery"].get<bool>());
        auto result=liveStatus(j,invalidated);
        result["checkpointReadable"]=true;
        *unchangedSnapshot=std::move(result);
      }catch(...){ /* Let the normal snapshot path report unreadable state. */ }
    };
    if(!requiredSession.empty()&&(j.value("session",std::string{})!=requiredSession||!downloadsEnabled(j)||policyBlocked(j)||!j.value("resourcePauseReason",std::string{}).empty()))return;
    if(pending.empty()){replyIfUnchanged();return;}
    // Store and Queue share this recursive mutex. A concurrent editor may have
    // finished or changed a slot while the inventory was checking identities.
    // Validate one fresh media snapshot for the whole batch before mutating it.
    const auto currentDocument=store.readOnlyDocument();
    const auto& currentEntries=currentDocument->at("entries");
    const auto admissionRevision=j.value("statusRevision",uint64_t{0})+1;
    bool changed = false;
    for (auto& prepared : pending) {
      bool itemChanged=false;
      auto& target=prepared.target;
      // The original queue wait can outlive a library relationship or exact
      // cache edit. Keep this request's admitted AppID; a fresh inventory owns
      // any replacement. No extra work is performed for completed/empty batches.
      const auto executable=stringField(target,"executable");
      if(!executable.empty()&&target.value("verified",false)){
        const auto identity=pendingShortcut(target)?store.shortcutWallpaperIdentity(executable):store.identity(executable);
        if(!identity.value("verified",false)||identity.value("appId",int64_t{0})!=target.value("appId",int64_t{0}))continue;
      }
      auto key = targetKey(target);
      if(Store::foreignWallpaperAlias(*currentDocument,key,key,executable,stringField(target,"catalogSource")))continue;
      const bool localConsole=target.value("identityPending",false)&&pendingLocalConsole(target);
      if(localConsole&&j["jobs"].contains(key)&&pendingShortcut(j["jobs"][key]))continue;
      if(localConsole||(target.value("identityPending",false)&&j["jobs"].contains(key)&&
         stringField(j["jobs"][key],"lastError")=="console-video-installed")){
        const auto& local=lookup(currentEntries,"exe-"+digestKey(normalized(executable)));
        if(local.value("deleted",false)||
           local.value("manualSlots",Json::object()).value("dynamic",false)||
           local.value("deletedSlots",Json::object()).value("dynamic",false)||
           (localConsole&&(!local.value("selectedVideo",Json::object()).empty()||pendingMediaRefresh(local,"dynamic"))))continue;
        if(local.value("dynamicReady",false)){
          const auto assets=local.find("assets");
          if(assets==local.end()||!assets->contains("dynamic"))continue;
          // A cached Ready flag cannot prove the bytes survived external cleanup.
          // Only confirmed absence admits repair, not a temporary access error.
          try{
            std::error_code ec;
            const auto disk=custom_steam_library::ioPath(store.assetPath((*assets)["dynamic"]));
            const auto status=fs::status(disk,ec);
            if(status.type()!=fs::file_type::not_found||(ec&&ec!=std::errc::no_such_file_or_directory))continue;
          }catch(...){continue;}
        }
      }
      if(localConsole&&!store.consoleOwnerCurrent(target))continue;
      const auto& current=lookup(currentEntries,key);
      if(current.value("bindingRevision",uint64_t{0})!=prepared.revision){
        if(current.empty())continue; // A retired binding cannot be recreated.
        target.erase("selectedVideo");
        if(!prepareMedia(target,current))continue;
      }
      if(j.contains("recoveryBlockedKeys")&&std::find(j["recoveryBlockedKeys"].begin(),j["recoveryBlockedKeys"].end(),key)!=j["recoveryBlockedKeys"].end())continue;
      if (!j["jobs"].contains(key)) {
        if (j["jobs"].size() >= 10000){
          // Identity promotion replaces its own exact current placeholder.
          // Make room and accept its canonical successor in the same write;
          // the cap must not silently drop the successfully identified game.
          const auto retiring=stringField(replacementClaim,"key");
          if(requiredSession.empty()||!allowed(j,requiredSession)||retiring.empty()||retiring==key||
              !j["jobs"].contains(retiring)||!j["active"].contains(retiring))continue;
          const auto& source=j["jobs"][retiring];const auto& active=j["active"][retiring];
          const auto revision=replacementClaim.value("provenanceRevision",uint64_t{0});
          if(!source.value("identityPending",false)||!active.value("identityPending",false)||
              source.value("provenanceRevision",uint64_t{0})!=revision||active.value("provenanceRevision",uint64_t{0})!=revision||
              stringField(active,"session")!=requiredSession||stringField(active,"key")!=retiring||
              active.value("taskStartedAt",int64_t{0})!=replacementClaim.value("taskStartedAt",int64_t{0})||
              !sameQueuePath(stringField(source,"executable"),stringField(target,"executable")))continue;
          j["jobs"].erase(retiring);j["active"].erase(retiring);
          if(stringField(j["current"],"key")==retiring)j["current"]=Json::object();
        }
        target["state"] = "pending";
        target["addedAt"] = now();
        target["attempts"] = 0;
        target.erase("provenanceRevision"); // Internal ownership never comes from caller metadata.
        clearLoopbackRetry(target);
        if(stringField(target,"catalogSource")=="steam-shortcut"){target["localShortcut"]=Json::object();for(const auto* field:{"executable","steamAccount","shortcutAppId"})target["localShortcut"][field]=stringField(target,field);}
        j["jobs"][key] = target;
        itemChanged = true;
      } else {
        auto &job = j["jobs"][key];
        // Repair a pre-upgrade scan only when the verified replacement also
        // owns the saved Steam entry. The retry budget belongs to the AppID.
        if(!executable.empty()&&target.value("verified",false)&&
           stringField(target,"catalogSource")=="ymcc-confirmed"&&stringField(job,"catalogSource")=="ymcc-confirmed"&&
           stringField(job,"state")=="pending"&&!j["active"].contains(key)&&!manualRun(j)&&
           !job.contains("selectedVideo")&&!job.contains("sharedSleepWindow")&&
           current.value("identityVerified",false)&&current.value("appId",int64_t{})==target.value("appId",int64_t{})&&
           sameQueuePath(executable,stringField(current,"executable"))&&
           Store::foreignWallpaperAlias(*currentDocument,key,key,stringField(job,"executable"),"ymcc-confirmed")){
          const auto revision=job.value("provenanceRevision",uint64_t{0});
          if(revision>=INT64_MAX)throw std::runtime_error("media-provenance-revision-exhausted");
          job["executable"]=executable;
          job["gameDirectory"]=stringField(target,"gameDirectory");
          job["name"]=stringField(target,"name");
          job["provenanceRevision"]=revision+1;
          itemChanged=true;
        }
        if(requiredSession.empty()&&j.value("enabled",true)&&!manualRun(j)&&!j["active"].contains(key)&&
           target.contains("selectedVideo")&&target["selectedVideo"]==job.value("selectedVideo",Json{})&&
           recoverPendingSelection(key,job,current,now()))itemChanged=true;
        if(job.value("recoveryUnconfirmed",false)){job.erase("recoveryUnconfirmed");itemChanged=true;}
        if(target.contains("sourceTier")) {
          const auto incoming = (std::clamp)(target.value("sourceTier", 3), 0, 3);
          const auto previous = (std::clamp)(job.value("sourceTier", 3), 0, 3);
          const auto localTier = (std::clamp)(job.value("localSourceTier", previous == 0 ? 3 : previous), 0, 3);
          const auto targetSource = stringField(target, "catalogSource");
          const auto jobSource = stringField(job, "catalogSource");
          const auto localSource = stringField(job, "localCatalogSource", previous == 0 ? "remembered" : jobSource);
          const auto incomingPriority = sourcePriority(incoming, targetSource);
          if(incoming > 0 && incomingPriority < sourcePriority(localTier, localSource)) {
            job["localSourceTier"] = incoming;
            job["localCatalogSource"] = targetSource;
            itemChanged = true;
          }
          if(incoming == 0 && previous > 0) {
            job["localSourceTier"] = previous;
            job["localCatalogSource"] = jobSource;
          }
          if(incomingPriority < sourcePriority(previous, jobSource) ||
             (incoming == 0 && previous == 0 && target.value("chartRank", 1000) != job.value("chartRank", 1000))) {
            job["sourceTier"] = incoming;
            job["catalogSource"] = targetSource;
            if(incoming == 0) job["chartRank"] = (std::clamp)(target.value("chartRank", 1000), 1, 1000);
            itemChanged = true;
          }
        }
        if(stringField(target,"catalogSource")=="steam-shortcut") {
          Json provenance=Json::object();for(const auto* field:{"executable","steamAccount","shortcutAppId"})provenance[field]=stringField(target,field);
          const auto previous=job.value("localShortcut",Json::object());
          // File job keys already use this path normalization. Retain its
          // representative spelling; a cosmetic path change is no new retry.
          if(previous.is_object()&&previous.contains("executable")&&previous["executable"].is_string()&&sameQueuePath(previous["executable"].get_ref<const std::string&>(),stringField(provenance,"executable")))provenance["executable"]=previous["executable"];
          if(previous!=provenance){job["localShortcut"]=provenance;itemChanged=true;}
          if(stringField(job,"catalogSource")=="steam-shortcut"){
            bool ownerChanged=false;
            for(const auto* field:{"executable","steamAccount","shortcutAppId"}){
              const auto incoming=stringField(target,field),old=stringField(job,field);
              const bool differs=std::string_view(field)=="executable"?!sameQueuePath(incoming,old):incoming!=old;
              if(differs){job[field]=incoming;resetAutomaticBudget(job);ownerChanged=true;itemChanged=true;}
            }
            if(!ownerChanged&&pendingShortcut(target)&&pendingShortcut(job)){
              const auto incoming=stringField(target,"name"),old=stringField(job,"name");
              if(!incoming.empty()&&old!=incoming&&mediaDisplayTitle(old)==incoming){
                // A cosmetic correction must not advance the job's admission revision.
                job["name"]=incoming;changed=true;
              }
            }
            // Retire stale claims when inventory supplies a different directory,
            // but keep retry debt for the same shortcut and executable.
            if(pendingShortcut(target)&&target.contains("gameDirectory")&&
                !sameQueuePath(stringField(target,"gameDirectory"),stringField(job,"gameDirectory"))){
              job["gameDirectory"]=stringField(target,"gameDirectory");ownerChanged=true;itemChanged=true;
            }
            if(ownerChanged){const auto revision=job.value("provenanceRevision",uint64_t{0});if(revision>=INT64_MAX)throw std::runtime_error("media-provenance-revision-exhausted");job["provenanceRevision"]=revision+1;}
          }
        }
        if(pendingLocalConsole(target)&&pendingLocalConsole(job)&&
           !sameQueuePath(stringField(target,"gameDirectory"),stringField(job,"gameDirectory"))){
          const auto revision=job.value("provenanceRevision",uint64_t{0});
          if(revision>=INT64_MAX)throw std::runtime_error("media-provenance-revision-exhausted");
          job["gameDirectory"]=target["gameDirectory"];job["provenanceRevision"]=revision+1;itemChanged=true;
        }
        const auto played =
            (std::max)(int64_t{0}, target.value("lastPlayed", int64_t{0}));
        if (target.contains("lastPlayed") && played != job.value("lastPlayed", int64_t{0})) {
          job["lastPlayed"] = played;
          itemChanged = true;
        }
        if(target.value("videoQualityPolicy",0)>job.value("videoQualityPolicy",0)){job["videoQualityPolicy"]=target["videoQualityPolicy"];itemChanged=true;}
        if(target.value("qualityUpgradeRevision",uint64_t{0})>job.value("qualityUpgradeRevision",uint64_t{0})){job["qualityUpgradeRevision"]=target["qualityUpgradeRevision"];itemChanged=true;}
        if(target.contains("selectedVideo")&&target["selectedVideo"]!=job.value("selectedVideo",Json::object())){job["selectedVideo"]=target["selectedVideo"];itemChanged=true;}
        const bool refresh =
            target.contains("requestBindingRevision") &&
            target.value("requestBindingRevision", uint64_t{0}) >
                job.value("requestBindingRevision", uint64_t{0});
        if (refresh)
          job["requestBindingRevision"] = target["requestBindingRevision"];
        if (job.value("state", std::string{}) == "done" || refresh) {
          job["state"] = "pending";
          resetAutomaticBudget(job);
          itemChanged = true;
        }
      }
      if(itemChanged){if(admissionRevision>INT64_MAX)throw std::runtime_error("media-admission-revision-exhausted");j["jobs"][key]["admissionRevision"]=admissionRevision;changed=true;}
    }
    if (changed) {
      if(!steamDemand::allowed(demand)||(!inventoryId.empty()&&!currentManualInventory(j,inventoryId)))return;
      if(reuseForStatus){
        auto previous=readStatus();
        if(j.contains("wallpaperPauseOnBattery")&&j["wallpaperPauseOnBattery"].is_boolean())
          powerPolicy::consume(j["wallpaperPauseOnBattery"].get<bool>());
        if(!statusMatches(previous,j))previous=Json::object();
        save(j,true,&previous,nullptr,nullptr,current);
      }else save(j,true,nullptr,nullptr,nullptr,current);
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
      if(peak)peak->enqueueSaved=true;
#endif
    }else replyIfUnchanged();
  }
  // Temporary ownership is a tiny independent record. Tracking two assets
  // must not serialize the complete game inventory four more times.
  fs::path temporaryRecordPath() const {
    return root_ / L"config" / L"game-media-download-temporary.json";
  }
  Json temporaryDocument() const {
    auto marker=checkpoint::read(temporaryRecordPath(),1024*1024,2);
    if(marker.contains("files")&&!marker["files"].is_object())throw std::runtime_error("media-temporary-invalid");
    if(!marker.contains("files")&&marker.contains("name")&&!marker["name"].is_string())throw std::runtime_error("media-temporary-invalid");
    return marker;
  }
  Json temporaryRecords(bool* readable=nullptr,bool* storageUnavailable=nullptr) const {
    if(readable)*readable=false;if(storageUnavailable)*storageUnavailable=false;
    Json marker;try{marker=temporaryDocument();}catch(const checkpoint::UpgradeRequired&){throw;}catch(const checkpoint::ReadUnavailable&){if(storageUnavailable)*storageUnavailable=true;return Json::object();}catch(...){return Json::object();}
    if(readable)*readable=true;
    if(marker.contains("files"))return marker["files"];
    const auto name=stringField(marker,"name");return name.empty()?Json::object():Json{{name,marker}};
  }
  void storeTemporaryRecords(const Json &files) const {
    Json old=Json::object();
    try{old=temporaryDocument();}catch(const checkpoint::UpgradeRequired&){throw;}catch(const checkpoint::ReadUnavailable&){throw std::runtime_error("media-storage-unavailable");}catch(...){checkpoint::preserve(temporaryRecordPath());}
    if(files.empty()){std::error_code ec;fs::remove(custom_steam_library::ioPath(temporaryRecordPath()),ec);if(ec)throw std::runtime_error("media-cache-temporary-remove-failed");}
    else {old["schemaVersion"]=2;old["files"]=files;old.erase("name");checkpoint::write(temporaryRecordPath(),old);}
  }

  void trackTemporary(const std::string &token,const std::string &name,bool resumable=false) {
    Lock lock(root_);
    if (token.empty()||liveStatus().value("session",std::string{})!=token) throw std::runtime_error("media-download-cancelled");
    bool storageUnavailable=false;auto files=temporaryRecords(nullptr,&storageUnavailable);
    if(storageUnavailable)throw std::runtime_error("media-storage-unavailable");
    if (!files.contains(name) && files.size()>=32) throw std::runtime_error("media-temporary-limit");
    files[name]={{"session",token},{"name",name},{"workerPid",GetCurrentProcessId()},
      {"workerBirth",processBirthToken(GetCurrentProcessId())},{"resumable",resumable}};
    storeTemporaryRecords(files);
  }
  void releaseTemporary(const std::string &token,const std::string &name) {
    Lock lock(root_);auto files=temporaryRecords();
    if (files.contains(name) && stringField(files[name],"session")==token) {files.erase(name);storeTemporaryRecords(files);}
  }
  void cleanupTemporary() {
    Lock lock(root_);auto files=temporaryRecords();bool changed=false;
    const auto folder=root_/L"cache"/L"jobs"/L"game-media";
    std::error_code ec;const auto ordinary=fs::absolute(folder).lexically_normal();
    auto canonical=fs::weakly_canonical(custom_steam_library::ioPath(folder),ec).wstring();
    // Compare logical ownership without leaking the extended IO spelling.
    if(canonical.starts_with(LR"(\\?\UNC\)"))canonical=LR"(\\)"+canonical.substr(8);
    else if(canonical.starts_with(LR"(\\?\)"))canonical=canonical.substr(4);
    if (ec||normalized(utf8(ordinary.wstring()))!=normalized(utf8(canonical))) return;
    for (auto it=files.begin();it!=files.end();) {
      const auto name=it.key();const auto marker=it.value();
      if (name.size()!=37||name.substr(32)!=".part"||name.substr(0,32).find_first_not_of("0123456789abcdef")!=std::string::npos) {++it;continue;}
      if(!marker.is_object()) {++it;continue;}
      const auto owner=marker.find("workerPid");
      if (owner==marker.end()||!owner->is_number_integer()) {++it;continue;}
      const auto value=owner->get<uint64_t>();
      const auto birth=stringField(marker,"workerBirth");
      if(birth.empty()||birth.size()>20||birth.find_first_not_of("0123456789")!=std::string::npos){++it;continue;}
      if (!value||value>MAXDWORD||!leaseOwnerGone({{"leasePid",static_cast<DWORD>(value)},
          {"leaseBirth",stringField(marker,"workerBirth")}})) {++it;continue;}
      const auto file=folder/wide(name);ec.clear();const auto status=fs::symlink_status(custom_steam_library::ioPath(file),ec);
      if (ec&&ec!=std::errc::no_such_file_or_directory) {++it;continue;}
      if (!ec&&status.type()!=fs::file_type::not_found&&(fs::is_symlink(status)||!fs::is_regular_file(status))) {++it;continue;}
      bool retain=false;
      if (marker.contains("resumable")&&marker["resumable"].is_boolean()&&marker["resumable"].get<bool>()) try {
        // A sidecar is unconfirmed evidence until Worker validates it. Cleanup
        // may release a proved-exited writer, but cannot erase that evidence.
        ec.clear();retain=fs::exists(custom_steam_library::ioPath(folder/wide(name.substr(0,32)+".resume.json")),ec)||bool(ec);
      } catch (...) {retain=true;}
      if (!retain) {ec.clear();fs::remove(custom_steam_library::ioPath(file),ec);if(ec){++it;continue;}}
      it=files.erase(it);changed=true;
    }
    if(changed) storeTemporaryRecords(files);
  }
  std::string start(const std::function<bool()>& current={}) {
    if(powerPolicy::blocked())return {};
    cleanupTemporary();
    Lock lock(root_);
    if(current&&!current())return {};
    Json j;try{j=load();}catch(const checkpoint::UpgradeRequired&){return {};}
    const auto pid=j.value("workerPid",DWORD{0});
    if (pid&&!leaseOwnerGone({{"leasePid",pid},{"leaseBirth",j.value("workerBirth",std::string{})}})) return {};
    reclaimExited(j);
    if (j.value("cooldownUntil",int64_t{0})>now()) return {};
    if (!downloadsEnabled(j) ||
        policyBlocked(j) ||
        !j.value("resourcePauseReason", std::string{}).empty() ||
        (nextQueueKey(j, now()).empty()&&!(!scopedManual(j)&&j.value("catalogPending",false)&&j.value("catalogRetryAt",int64_t{0})<=now())))
      return {};
    if(manualRun(j)&&j.value("inventoryAwaitUntil",int64_t{0})>now()&&stringField(j,"inventoryReadyId")!=stringField(j,"inventoryRequestId"))return {};
    auto token = randomId();
    j["session"] = token;if(manualRun(j)){j["manualSession"]=token;j["manualSessionRequest"]=j["manualRequestId"];j["manualState"]="running";}
    j["ownerProtocol"]=2;j["ownerProtocolSession"]=token;
    j["sessionResumedBytes"]=0;j["resumedBytes"]=0;
    j["launchTarget"] = nextQueueKey(j, now());
    j["sessionClaimed"] = false;
    j["sessionIssuedAt"]=now();j["sessionDeadlineAt"]=now()+int64_t(sessionMs);
    j["phase"] = "starting";
    j["taskStartedAt"] = 0;
    j["workerPid"] = 0;
    j["workerBirth"] = "";
    j["reason"] = "";
    j["current"] = Json::object();
    j["bytes"] = 0;
    j["totalBytes"] = 0;
    j["heartbeatAt"] = now();
    save(j,false,nullptr,nullptr,nullptr,current);
    return token;
  }
  bool markSharedSleep(const std::string& token){return update(token,[&](Json& state){markSleepActive(state,token,now());});}
  bool beginWorkerSession(const std::string& token,uint64_t budget,const std::function<bool()>& current={}){return update(token,[&](Json& state){const auto time=now();const auto prior=state.value("sharedSleepSession",Json::object());const auto issued=prior.value("sessionIssuedAt",int64_t{0}),deadline=prior.value("sessionDeadlineAt",int64_t{0});const bool same=prior.value("version",0)==1&&prior.value("manualRequestId",std::string{})==state.value("manualRequestId",std::string{})&&prior.value("manualUntil",int64_t{0})==state.value("manualUntil",int64_t{0});if(same&&issued>0&&time>=issued&&deadline>time&&deadline-issued<=int64_t(sessionMs)){state["sessionIssuedAt"]=issued;state["sessionDeadlineAt"]=deadline;}else{state["sessionIssuedAt"]=time;state["sessionDeadlineAt"]=time+static_cast<int64_t>((std::min)(budget,sessionMs));}state.erase("sharedSleepSession");},current);}
  bool update(const std::string &token,
              const std::function<void(Json &)> &edit,const std::function<bool()>& current={}) {
    Lock lock(root_);
    auto j = load();
    if (token.empty() || j.value("session", std::string{}) != token)
      return false;
    edit(j);
    save(j,false,nullptr,nullptr,nullptr,current);
    return true;
  }
  static bool terminalReceipt(const Json &state, const std::string &token) {
    if (token.empty() || state.value("session", std::string{}) != token ||
        state.value("workerPid", DWORD{0}) != 0 ||
        !state.value("active", Json::object()).empty() ||
        !state.value("current", Json::object()).empty())
      return false;
    const auto phase = state.value("phase", std::string{});
    if (phase != "completed" && phase != "deferred" && phase != "paused")
      return false;
    const auto history = state.value("history", Json::array());
    return !history.empty() &&
           history.back().value("session", std::string{}) == token &&
           history.back().value("phase", std::string{}) == phase;
  }
  static bool sameResourceAdmission(const Json &current, const Json &observed) {
    if (!downloadsEnabled(current) || policyBlocked(current)) return false;
    // Byte progress is deliberately excluded. Only changes that invalidate the
    // captured admission/ownership intent fence an in-flight resource sample.
    for (const auto *field : {"session", "enabled", "pauseReason", "cpuThreshold",
                             "resourcePauseReason", "startupProtectionUntil",
                             "workerPid", "workerBirth", "history", "manualUntil",
                             "manualRequestId", "manualTargets", "manualTargetRevisions",
                             "manualPriorityKey", "manualState"})
      if (current.value(field, Json{}) != observed.value(field, Json{})) return false;
    return true;
  }
  static bool policyAllowed(const Json &j, const std::string &token) {
    return !token.empty() && j.value("session", std::string{}) == token &&
           j.value("wallpaperPowerCancelledSession",std::string{}) != token &&
           j.value("sharedSleepCancelledSession",std::string{}) != token &&
           downloadsEnabled(j) && !policyBlocked(j);
  }
  static bool allowed(const Json &j, const std::string &token) {
    return policyAllowed(j, token) &&
           j.value("resourcePauseReason", std::string{}).empty();
  }
  bool allowed(const std::string &token) const {
    return allowed(snapshot(), token);
  }
  bool currentIdentityClaim(const std::string& token,const Json& target) const {
    Lock guard(root_);
    const auto state=load();const auto key=stringField(target,"key");
    if(!allowed(state,token)||state.value("workerPid",DWORD{})!=GetCurrentProcessId()||
       !state["jobs"].contains(key)||!state["active"].contains(key))return false;
    const auto& job=state["jobs"][key];const auto& active=state["active"][key];
    const auto revision=target.value("provenanceRevision",uint64_t{});
    return stringField(job,"state")=="running"&&job.value("identityPending",false)&&active.value("identityPending",false)&&
        stringField(active,"session")==token&&active.value("taskStartedAt",int64_t{})==target.value("taskStartedAt",int64_t{})&&
        job.value("provenanceRevision",uint64_t{})==revision&&active.value("provenanceRevision",uint64_t{})==revision;
  }
  // Every owned publication advances the same request, not its retry allowance.
  // Only its current owned Store receipt may update this claimed queue binding.
  bool advancePublishedBinding(const std::string& token,const std::string& key,
                               const Json& previous,const Json& published) {
    const auto from=previous.value("bindingRevision",uint64_t{0}),to=published.value("bindingRevision",uint64_t{0});
    const auto task=stringField(previous,"taskId");
    const bool partial=published.value("refreshRequested",false);
    const auto selected=previous.value("selectedVideo",Json::object());
    // Final acknowledgement belongs only to the current explicit selection.
    // Ordinary automatic completions retain their original write behavior.
    if(!partial&&(stringField(selected,"selectionToken").empty()||
       selected!=published.value("selectedVideo",Json::object())))return false;
    if(!from||from>=INT64_MAX||to!=from+1||task.empty()||
       stringField(previous,"key")!=key||stringField(published,"key")!=key||stringField(published,"taskId")!=task||
       previous.value("leasePid",DWORD{0})!=GetCurrentProcessId()||published.value("leasePid",DWORD{0})!=GetCurrentProcessId()||
       stringField(previous,"leaseBirth").empty()||stringField(previous,"leaseBirth")!=stringField(published,"leaseBirth"))return false;
    Lock lock(root_);auto j=load();
    if(!allowed(j,token)||j.value("workerPid",DWORD{0})!=GetCurrentProcessId()||
       stringField(j,"workerBirth")!=stringField(published,"leaseBirth")||!j["jobs"].contains(key)||!j["active"].contains(key))return false;
    auto& job=j["jobs"][key];auto& active=j["active"][key];
    if(stringField(active,"key")!=key||stringField(active,"session")!=token||
       stringField(job,"state")!="running"||active.value("identityPending",false)||
       active.value("requestBindingRevision",uint64_t{0})!=from||job.value("requestBindingRevision",uint64_t{0})!=from||
       active.value("provenanceRevision",uint64_t{0})!=job.value("provenanceRevision",uint64_t{0}))return false;
    if(!partial&&(!manualRun(j)||!manualTarget(j,key)||
       j.value("manualTargetRevisions",Json::object()).value(key,uint64_t{0})!=from||
       job.value("selectedVideo",Json::object())!=selected))return false;
    const auto entries=std::move(Store(root_).snapshot()["entries"]);const auto current=entries.value(key,Json::object());
    for(const auto* field:{"key","taskId","bindingRevision","leasePid","leaseBirth","assets"})
      if(current.value(field,Json{})!=published.value(field,Json{}))return false;
    if(!workDemand::allowed(current))return false;
    job["requestBindingRevision"]=to;active["requestBindingRevision"]=to;
    // This owned publication continues the same accepted selection.
    // It advances its receipt, never its request ID, deadline or retry budget.
    if(manualRun(j)&&manualTarget(j,key)&&
       j.value("manualTargetRevisions",Json::object()).value(key,uint64_t{0})==from&&
       !stringField(current.value("selectedVideo",Json::object()),"selectionToken").empty()&&
       current.value("selectedVideo",Json::object())==job.value("selectedVideo",Json::object()))
      j["manualTargetRevisions"][key]=to;
    if(stringField(j["current"],"key")==key)j["current"]["requestBindingRevision"]=to;
    save(j,false);return true;
  }
  // No exported Steam session: don't launch a host just to reject every
  // shortcut in turn. Never delay independent work or a scoped video choice.
  bool waitForShortcutSource(const std::string& token,const std::function<bool()>& current={}) {
    Lock lock(root_);
    if(current&&!current())return false;
    auto j=load();
    // A hand-picked clip can also join an existing bulk request. Leave
    // that claim to the worker's exact binding/revision check.
    if(!allowed(j,token)||scopedManual(j)||(manualRun(j)&&j.contains("manualTargetRevisions"))||j.value("sessionClaimed",false)||
       j.value("workerPid",DWORD{})||j.value("catalogPending",false))return false;
    const auto time=now();
    bool any=false;
    for(const auto& job:j["jobs"]){
      if(!runnable(job,time))continue;
      if(stringField(job,"catalogSource")!="steam-shortcut"||job.contains("sharedSleepWindow"))return false;
      any=true;
    }
    if(!any)return false;
    for(auto& job:j["jobs"])if(runnable(job,time)){
      job["lastError"]="media-steam-facts-unavailable";
      job["retryAt"]=time+retryMs;
    }
    save(j,false,nullptr,nullptr,nullptr,current);
    return true;
  }
  // A source-free launch is only an optimization. The child must still
  // prove the exact manual claim before bypassing shortcut membership.
  bool canLaunchSelectedVideoWithoutSteamSource(const std::string& token) const {
    Lock lock(root_);const auto j=load();
    if(!allowed(j,token)||!selectedCacheScope(j,j["jobs"])||
       stringField(j,"manualSession")!=token||stringField(j,"manualSessionRequest")!=stringField(j,"manualRequestId")||
       j.value("workerPid",DWORD{0})||j.value("sessionClaimed",false))return false;
    const auto launch=stringField(j,"launchTarget");
    if(launch.empty()||!manualTarget(j,launch))return false;
    // A retry can share its original window with already published choices.
    // Check every accepted binding against one fresh index under the queue lock.
    const Store store(root_);const auto document=store.readOnlyDocument();
    for(const auto& target:j["manualTargets"]){
      const auto& key=target.get_ref<const std::string&>();const auto& job=j["jobs"].at(key);
      const auto entry=store.resolveDocument(*document,{{"key",key}});
      if(stringField(entry,"key")!=key||!entry.value("identityVerified",false)||
         entry.value("appId",int64_t{0})!=job.at("appId").get<int64_t>()||
         entry.value("bindingRevision",uint64_t{0})!=job.at("requestBindingRevision").get<uint64_t>()||
         entry.value("selectedVideo",Json::object())!=job.at("selectedVideo"))return false;
      const bool pending=pendingMediaRefresh(entry,"dynamic");
      if(stringField(job,"state")=="done"){
        if(key==launch||pending||!entry.value("dynamicReady",false))return false;
      }else if(!pending)return false;
    }
    return scopedManual(j);
  }
  // A current official video selection owns only its accepted manual claim.
  // Retained shortcut provenance continues to govern ordinary automatic work.
  bool currentManualVideoSelection(const std::string& token,const Json& target,bool* cancelled=nullptr) const {
    if(cancelled)*cancelled=false;
    const auto key=stringField(target,"key");const auto id=target.value("appId",int64_t{0});
    const auto revision=target.value("requestBindingRevision",uint64_t{0});
    const auto selected=target.value("selectedVideo",Json::object());
    if(target.value("identityPending",false)||!target.value("verified",false)||id<=0||id>2147483647||
        key!="steam-"+std::to_string(id)||!revision||selected.empty()||
        selected.value("appId",int64_t{0})!=id||stringField(selected,"selectionToken").empty())return false;
    Lock lock(root_);const auto j=load();
    if(token.empty()||stringField(j,"session")!=token||
        j.value("workerPid",DWORD{0})!=GetCurrentProcessId()||
        j.value("manualTargetRevisions",Json::object()).value(key,uint64_t{0})!=revision||
        !j["jobs"].contains(key)||!j["active"].contains(key))return false;
    const auto& job=j["jobs"][key];const auto& active=j["active"][key];
    if(stringField(active,"session")!=token||stringField(active,"key")!=key||
        active.value("taskStartedAt",int64_t{0})!=target.value("taskStartedAt",int64_t{0})||
        job.value("provenanceRevision",uint64_t{0})!=target.value("provenanceRevision",uint64_t{0})||
        job.value("requestBindingRevision",uint64_t{0})!=revision||
        job.value("selectedVideo",Json::object())!=selected||active.value("selectedVideo",Json::object())!=selected)return false;
    // Appending another selection rotates the request ID used by cancelManual,
    // but does not retire an already running claim in this scoped batch.
    const auto manualTargets=j.find("manualTargets");
    if(j.value("manualUntil",int64_t{0})==0&&stringField(j,"manualState")=="cancelled"&&
       stringField(j,"manualSession")==token&&!stringField(j,"manualRequestId").empty()&&
       manualTargets!=j.end()&&manualTargets->is_array()&&
       std::find(manualTargets->begin(),manualTargets->end(),key)!=manualTargets->end()){
      if(cancelled)*cancelled=true;
      return false;
    }
    if(!policyAllowed(j,token)||!manualRun(j)||!manualTarget(j,key))return false;
    const auto entry=Store(root_).resolve({{"key",key}});
    return entry.value("identityVerified",false)&&entry.value("appId",int64_t{0})==id&&
        entry.value("bindingRevision",uint64_t{0})==revision&&pendingMediaRefresh(entry,"dynamic")&&
        entry.value("selectedVideo",Json::object())==selected;
  }
  Json claim(const std::string &token,const std::function<bool()>& current={}) {
    Lock lock(root_);requireCommitCurrent(current);auto j=load();
    if (!policyAllowed(j,token) || !j.value("resourcePauseReason",std::string{}).empty() ||
        j["active"].size()>=size_t(permittedDownloadLanes(j,token))) return nullptr;
    const auto time=now();
    const auto key=nextQueueKey(j,time,&j["active"]);if (key.empty()) return nullptr;
    auto& queued=j["jobs"][key];
    const auto gameBudget=downloadGameBudget(j,key,queued);
    int64_t continuationDeadline=0;
    if(queued.contains("sharedSleepWindow")){
      auto window=queued["sharedSleepWindow"];
      if(!sameSleepWork(queued,window))queued.erase("sharedSleepWindow");
      else{
        chargeSleepWall(queued,window,time,gameBudget);
        const auto attemptEnd=window.value("attemptDeadlineAt",int64_t{0});
        const auto sessionEnd=window.value("sessionDeadlineAt",int64_t{0});
        continuationDeadline=(std::min)(attemptEnd,sessionEnd);
        const bool exhausted=queued.value("automaticElapsedMs",int64_t{0})>=gameBudget;
        if(time>=continuationDeadline||exhausted){
          const auto attempts=(std::min)(automaticAttemptLimit,queued.value("attempts",0)+1);
          queued["attempts"]=attempts;
          queued["retryAt"]=time+retryMs;
          queued["lastError"]="media-task-time-budget";
          queued["lastTimeoutObservation"]={{"source","continuation"},
            {"elapsedMs",(std::max)(int64_t{0},(std::min)(time,continuationDeadline)-window.value("attemptIssuedAt",time))},
            {"continuationLimit",time<continuationDeadline?"game":sessionEnd<=attemptEnd?"session":"attempt"}};
          queued.erase("sharedSleepWindow");
          if(attempts>=automaticAttemptLimit||exhausted){
            queued["state"]="unavailable";queued["autoStopped"]=true;queued["retryAt"]=0;
            queued["stopReason"]=exhausted?"automatic-time-budget-exhausted":"automatic-attempt-budget-exhausted";
          }
          save(j,false,nullptr,nullptr,nullptr,current);return nullptr;
        }
        queued["sharedSleepWindow"]=std::move(window);
      }
    }
    queued.erase("lastNetworkObservation");
    auto target=queued;target.erase("lastTimeoutObservation");target["key"]=key;target["session"]=token;target["state"]="running";target["taskStartedAt"]=time;
    const auto attemptLimit=manualRun(j)&&manualTarget(j,key)&&!target.value("selectedVideo",Json::object()).empty()?manualVideoAttemptMs:automaticAttemptMs;
    target["attemptBudgetMs"]=(std::max)(int64_t{1},(std::min)(attemptLimit,gameBudget-target.value("automaticElapsedMs",int64_t{0})));
    target["sessionIssuedAt"]=j.value("sessionIssuedAt",now());target["sessionDeadlineAt"]=j.value("sessionDeadlineAt",now()+int64_t(sessionMs));
    if(continuationDeadline){const auto& w=target["sharedSleepWindow"];target["attemptBudgetMs"]=(std::min)(target.value("attemptBudgetMs",automaticAttemptMs),continuationDeadline-time);target["sessionIssuedAt"]=w["sessionIssuedAt"];target["sessionDeadlineAt"]=w["sessionDeadlineAt"];}
    target["heartbeatAt"]=now();target["bytes"]=0;target["totalBytes"]=0;target["phase"]="resolving";
    j["jobs"][key]["state"]="running";j["active"][key]=target;
    j["current"]=target;j["sessionClaimed"]=true;j["phase"]="resolving";
    j["heartbeatAt"]=now();save(j,false,nullptr,nullptr,nullptr,current);return target;
  }
  void result(const std::string &token, const std::string &key, bool ok,
              const std::string &reason = {}, int64_t retryAt = 0, const std::string& identityStamp = {}, const Json& shortcutObservation = Json{}, const Json& identityObservation = Json{}, TimeoutStage timeoutStage = TimeoutStage::unreported, const Json* expiredClaim = nullptr, const std::function<bool()>& commitCurrent = {},
              const MediaNetworkObservation* network=nullptr) {
    update(token, [&](Json &j) {
      if (powerPolicy::blocked()||j.value("wallpaperPowerCancelledSession",std::string{})==token||j.value("sharedSleepCancelledSession",std::string{})==token)return;
      if (!j["jobs"].contains(key))
        return;
      auto &job = j["jobs"][key];
      const auto current = j.value("active",Json::object()).value(key,j.value("current", Json::object()));
      const auto sameClaim=[&](const Json& observed){
        return stringField(current,"session")==token && stringField(current,"key")==key &&
            stringField(observed,"session")==token && stringField(observed,"key")==key &&
            observed.value("taskStartedAt",int64_t{0})==current.value("taskStartedAt",int64_t{0}) &&
            observed.value("provenanceRevision",uint64_t{0})==current.value("provenanceRevision",uint64_t{0}) &&
            observed.value("requestBindingRevision",uint64_t{0})==current.value("requestBindingRevision",uint64_t{0});
      };
      if(expiredClaim&&(!j["active"].contains(key)||!sameClaim(*expiredClaim)))return;
      if (current.value("key", std::string{}) == key &&
          (current.value("requestBindingRevision", uint64_t{0}) <
              job.value("requestBindingRevision", uint64_t{0}) ||
           current.value("provenanceRevision",uint64_t{0}) !=
              job.value("provenanceRevision",uint64_t{0}))) {
        if(job.value("state",std::string{})=="running")job["state"]="pending";
        j["active"].erase(key);
        j["current"] = Json::object();
        j["heartbeatAt"] = now();
        j["taskStartedAt"] = 0;
        return;
      }
      if(!identityStamp.empty()&&current.value("identityPending",false))job["identityPrerequisiteStamp"]=identityStamp;
      job["state"]=ok?(unavailableResult(reason)?"unavailable":"done"):"pending";
      job["lastError"]=reason.substr(0,120);
      job.erase("lastTimeoutObservation");
      const auto started=current.value("taskStartedAt",int64_t{0});
      const bool observed=network&&started>0&&network->taskStartedAt==started&&j["active"].contains(key)&&sameClaim(current);
      if(observed){
        auto detail=network->summary();
        if(!detail.empty())job["lastNetworkObservation"]=std::move(detail);
      }
      if (!ok && started>0 && j["active"].contains(key) && stringField(current,"session")==token && stringField(current,"key")==key &&
          (workerTaskTimeout(reason) ||
           reason=="task-timeout" || reason=="session-timeout" || reason=="worker-stalled")) {
        Json observation={{"source",timeoutStage==TimeoutStage::supervisor?"supervisor":"worker"},
                          {"elapsedMs",(std::max)(int64_t{0},now()-started)}};
        if(const auto* stage=timeoutStageName(timeoutStage))observation["workerStage"]=stage;
        // Read only on settlement. A default claim is not a report from the lane.
        const auto status=readStatus();
        if(statusMatches(status,j)) {
          const auto& report=status["active"][key];
          const auto heartbeat=report.value("heartbeatAt",int64_t{0});
          const auto bytes=report.value("bytes",uint64_t{0});
          const auto phase=stringField(report,"phase");
          if(sameClaim(report) &&
             heartbeat>=started && (heartbeat>started || phase!="resolving" || bytes>0) &&
             (phase=="resolving" || phase=="identifying" || phase=="downloading" || phase=="retrying" || phase=="requesting" || phase=="publishing")) {
            observation["lastReportedPhase"]=phase;
            observation["lastReportedAt"]=heartbeat;
            observation["lastReportedBytes"]=bytes;
            observation["lastReportedTotalBytes"]=report.value("totalBytes",uint64_t{0});
          }
        }
        job["lastTimeoutObservation"]=std::move(observation);
      }
      if(reason=="media-shortcut-no-longer-current"&&shortcutObservation.is_object()&&!shortcutObservation.empty()){
        Json detail={{"reason",stringField(shortcutObservation,"reason").substr(0,64)},
          {"observedAt",shortcutObservation.value("observedAt",int64_t{0})},
          {"expectedAccount",stringField(job,"steamAccount")},{"provenanceRevision",job.value("provenanceRevision",uint64_t{0})}};
        if(shortcutObservation.contains("activeAccountKnown")&&shortcutObservation["activeAccountKnown"].is_boolean())detail["activeAccountKnown"]=shortcutObservation["activeAccountKnown"];
        for(const auto* field:{"activeAccount","activeAccountAfter","win32Error"})
          if(shortcutObservation.contains(field)&&shortcutObservation[field].is_number_integer()&&shortcutObservation[field].get<int64_t>()>=0&&shortcutObservation[field].get<uint64_t>()<=UINT32_MAX)detail[field]=shortcutObservation[field];
        job["lastShortcutObservation"]=std::move(detail);
      }else job.erase("lastShortcutObservation");
      // Passive summary of this exited helper only, committed with the original
      // result after its session/provenance fence. Never persist raw provider data.
      job.erase("lastIdentityObservation");
      if(current.value("identityPending",false)&&identityObservation.is_object()&&!identityObservation.empty()){
        Json detail={{"provenanceRevision",job.value("provenanceRevision",uint64_t{0})}};
        for(const auto* field:{"observedAt","helperExitCode","successfulResponses","retryableFailures","nonRetryableResponses","steamSearchCacheHits","steamSearchStaleHits","examinedEntries","manifestCandidates"}){
          const auto it=identityObservation.find(field);
          if(it!=identityObservation.end()&&it->is_number_integer()&&(!it->is_number_unsigned()||it->get<uint64_t>()<=INT64_MAX)&&it->get<int64_t>()>=0&&
              (std::string_view(field)=="observedAt"||it->get<uint64_t>()<=UINT32_MAX)&&
              ((std::string_view(field)!="examinedEntries"&&std::string_view(field)!="manifestCandidates")||it->get<uint64_t>()<=64))detail[field]=*it;
        }
        for(const auto* value:{"missing","oversized","invalid-json","unknown-schema","target-mismatch","matching-target","storage-unavailable","invalid-fields","manifest-missing","manifest-unconfirmed"})
          if(stringField(identityObservation,"receiptStatus")==value)detail["receiptStatus"]=value;
        for(const auto* value:{"network-unavailable","unrecognized","manual-id-rejected"})
          if(stringField(identityObservation,"failureKind")==value)detail["failureKind"]=value;
        if(stringField(detail,"receiptStatus")=="matching-target"&&stringField(detail,"failureKind")=="unrecognized"){
          custom_steam_library::identity_cache::copySteamLookupStage(identityObservation,detail);
          const auto stage=stringField(detail,"steamLookupStage");
          if((stage=="no-parsed-candidate"||stage=="no-verification-candidate")&&
             identityObservation.contains("steamFreshSearchNoVerificationCandidates")&&identityObservation["steamFreshSearchNoVerificationCandidates"]==true)
            detail["steamFreshSearchNoVerificationCandidates"]=true;
        }
        if(identityObservation.contains("retryWhenNetworkReturns")&&identityObservation["retryWhenNetworkReturns"].is_boolean())detail["retryWhenNetworkReturns"]=identityObservation["retryWhenNetworkReturns"];
        const auto* offer=custom_steam_library::console_video::byId(stringField(identityObservation,"consoleOfferId"));
        const auto consoleStage=stringField(identityObservation,"consoleFallbackStage");
        for(const auto* allowed:{"steam-search-not-conclusive","checking-owner","owner-not-current","steam-identity-found",
            "slot-protected","slot-not-acquired","starting-transfer","transferring","transfer-helper-failed",
            "transfer-output-unavailable","transfer-size-mismatch","validating","publishing","installed"})
          if(offer&&consoleStage==allowed){detail["consoleOfferId"]=offer->id;detail["consoleFallbackStage"]=consoleStage;break;}
        job["lastIdentityObservation"]=std::move(detail);
      }
      if(reason!=sharedSleepPause)job.erase("sharedSleepWindow");
      if(ok){
        job["attempts"]=0;job["retryAt"]=0;job["automaticElapsedMs"]=0;
        job.erase("networkRecoveryUsed");
        clearLoopbackRetry(job);
        if(observed&&reason.empty())wakeAfterLoopback(j,key,started,*network);
        job["autoStopped"]=unavailableResult(reason);
        if(unavailableResult(reason))job["stopReason"]=reason;else job.erase("stopReason");
      }else if(reason=="cache-owned-or-deferred"){
        job["retryAt"]=(std::max)(retryAt,now()+retryMs);
      }else if(sharedFailure(reason)){
        job["retryAt"]=now()+retryMs;
      }else{
        const auto attempt=(std::min)(automaticAttemptLimit,job.value("attempts",0)+1);
        const auto chargedLimit=(std::clamp)(current.value("attemptBudgetMs",automaticAttemptMs),int64_t{1},manualVideoAttemptMs);
        const auto elapsed=(std::clamp)(now()-current.value("taskStartedAt",now()),int64_t{0},chargedLimit);
        const auto gameBudget=downloadGameBudget(j,key,job);
        const auto spent=(std::min)(gameBudget,job.value("automaticElapsedMs",int64_t{0})+elapsed);
        job["attempts"]=attempt;job["automaticElapsedMs"]=spent;
        // Retrying a confirmed absent prerequisite cannot produce a different
        // result. The existing recovery path checks the repaired files and membership.
        const bool missingPrerequisite=current.value("identityPending",false)&&
          (reason=="media-identity-target-unavailable"||reason=="media-identity-helper-unavailable");
        // An exact different target is not a transient account or storage failure.
        const bool changedTarget=current.value("identityPending",false)&&
          reason=="media-shortcut-no-longer-current"&&j["active"].contains(key)&&sameClaim(current)&&
          stringField(shortcutObservation,"reason")=="shortcut-target-changed";
        if(missingPrerequisite||changedTarget||attempt>=automaticAttemptLimit||spent>=gameBudget){job["state"]="unavailable";job["autoStopped"]=true;job["stopReason"]=(missingPrerequisite||changedTarget)?reason:spent>=gameBudget?"automatic-time-budget-exhausted":"automatic-attempt-budget-exhausted";job["retryAt"]=0;}
        else job["retryAt"]=(std::max)(retryAt,now()+retryMs);
        if(!rearmAutomaticNetworkFailure(key,job,(std::max)(retryAt,now()+networkRecoveryCooldownMs))&&
           observed&&reason!="media-http-429"&&
           job.value("networkRecoveryUsed",false)&&!job.contains("loopbackRetryAfter")&&
           exhaustedNetworkTransfer(key,job)){
          if(network->missedLoopbackVideo()){
            job["loopbackRetryAfter"]=now();
            if(network->videoAliasAbsent&&!network->routes[MediaNetworkObservation::videoLocal].requests)
              job["waitForVideoAlias"]=true;
          }else if(timeoutStage==TimeoutStage::metadata&&network->missedLoopbackStore()){
            job["loopbackRetryAfter"]=now();
            job["storeLoopbackRetry"]=true;
            if(network->storeAliasAbsent&&!network->routes[MediaNetworkObservation::storeLocal].requests)
              job["waitForStoreAlias"]=true;
          }
          if(job.contains("loopbackRetryAfter")&&retryAt>0)job["loopbackCacheDueAt"]=retryAt;
        }
      }
      j["active"].erase(key);
      j["activeCount"] = j["active"].size();
      j["current"] = Json::object();
      j["heartbeatAt"] = now();
      j["taskStartedAt"] = 0;
    },commitCurrent);
  }
  bool promoteIdentity(const std::string& token,const Json& target,const std::function<bool()>& current={}) {
    // The claimed source, its cache use and retirement form one root-locked
    // handoff. A later account/shortcut epoch cannot borrow an old callback.
    Lock transaction(root_);requireCommitCurrent(current);auto state=load();const auto key=stringField(target,"key");
    if(!allowed(state,token)||!state["jobs"].contains(key)||!state["active"].contains(key))return false;
    const auto source=state["jobs"][key],active=state["active"][key];const auto revision=target.value("provenanceRevision",uint64_t{0});
    if(!source.value("identityPending",false)||!active.value("identityPending",false)||
        source.value("provenanceRevision",uint64_t{0})!=revision||active.value("provenanceRevision",uint64_t{0})!=revision||
        stringField(active,"key")!=key||stringField(active,"session")!=token||
        active.value("taskStartedAt",int64_t{0})!=target.value("taskStartedAt",int64_t{0}))return false;
    Store store(root_);const auto identity=pendingShortcut(source)?store.shortcutWallpaperIdentity(stringField(source,"executable")):store.identity(stringField(source,"executable"));
    if(!identity.value("verified",false))return false;
    auto resolved=source;resolved["appId"]=identity["appId"];resolved["verified"]=true;resolved.erase("identityPending");resolved.erase("key");
    const auto destination=state["jobs"].value(targetKey(resolved),Json::object());
    const auto sourceAdmission=source.value("admissionRevision",uint64_t{0}),destinationAdmission=destination.value("admissionRevision",uint64_t{0});
    const bool retainDestination=!destination.empty()&&(destinationAdmission>sourceAdmission||(!sourceAdmission&&!destinationAdmission));
    store.registerEntry(resolved,current);
    // A late lookup supplies identity, not a newer play/provenance observation.
    // Retain a newer canonical admission (or an unversioned legacy destination).
    enqueue(Json::array({retainDestination?destination:resolved}),token,Json::object(),target,nullptr,current);
    const auto accepted=load();
    if(!accepted["jobs"].contains(targetKey(resolved))){
      const auto media=store.resolve(resolved);
      if(!media.value("deleted",false)&&!(complete(media,now())&&!media.value("refreshRequested",false)&&!needsVideoQualityUpgrade(media,now())))return false;
    }
    bool promoted=false;const bool applied=update(token,[&](Json& j){if(!downloadsEnabled(j)||policyBlocked(j)||!j.value("resourcePauseReason",std::string{}).empty())return;
      if(!j["jobs"].contains(key)){promoted=j["jobs"].contains(targetKey(resolved));return;}
      if(j["jobs"][key].value("identityPending",false)&&j["jobs"][key].value("provenanceRevision",uint64_t{0})==revision){j["jobs"].erase(key);j["active"].erase(key);j["current"]=Json::object();j["heartbeatAt"]=now();promoted=true;}
    },current);return applied&&promoted;
  }
  void deferUnsupportedQuality(const std::string& token,const std::function<bool()>& current={}){update(token,[](Json& j){for(auto& job:j["jobs"])if(job.value("qualityUpgradeRevision",uint64_t{0})>0){job["retryAt"]=now()+3600000;job["lastError"]="download-quality-worker-upgrade-required";}},current);}
  void deferUnsupportedIdentities(const std::string& token,const std::function<bool()>& current={}){update(token,[](Json& j){for(auto& job:j["jobs"])if(job.value("identityPending",false)){job["retryAt"]=now()+3600000;job["lastError"]="download-identity-worker-upgrade-required";}},current);}
  void end(const std::string &token, std::string phase,
           std::string reason = {}, bool invalidatePowerSession = false,
           HANDLE workerCancellation = nullptr,const std::string& watchdogKey = {}) {
    update(token, [&](Json &j) {
      // The worker's remote check precedes the file lock. Check its borrowed,
      // one-way cancellation event here without waiting on the remote owner.
      if(workerCancellation&&WaitForSingleObject(workerCancellation,0)!=WAIT_TIMEOUT){
        phase="paused";
        reason=sharedSleepPause;
      }
      if(phase=="paused"&&reason=="download-paused"&&(invalidatePowerSession||powerPolicy::blocked()))j["wallpaperPowerCancelledSession"]=token;
      if(phase=="paused"&&reason==sharedSleepPause)markSleepActive(j,token,now());
      // The supervisor stops the whole process for a single expired lane.
      // Only the settled lane has spent an attempt. Preserve the exact claims
      // it interrupted, without giving a metadata stall another manual retry.
      Json interrupted;
      if(!watchdogKey.empty()&&phase=="deferred"&&scopedManual(j)&&manualTarget(j,watchdogKey)&&
         !j["active"].empty()&&!j["active"].contains(watchdogKey)&&selectedCacheScope(j,j["jobs"])){
        const auto& failed=j["jobs"].at(watchdogKey);
        if(stringField(failed,"lastError")==reason&&
           stringField(failed.value("lastTimeoutObservation",Json::object()),"source")=="supervisor")
          interrupted=std::move(j["active"]);
      }
      for (auto &job:j["jobs"]) if (job.value("state",std::string{})=="running") job["state"]="pending";
      j["active"]=Json::object();j["activeCount"]=0;
      if(reason.find("media-disk-")==0||reason.find("media-cache-")==0||
          reason.find("media-staging-")==0||reason=="media-storage-unavailable")
        j["cooldownUntil"]=now()+retryMs;
      bool keepManualRetry=phase=="paused"&&reason==sharedSleepPause&&manualRun(j)&&!policyBlocked(j)&&!manualWorkComplete(j)&&stringField(j,"manualSession")==token&&stringField(j,"manualSessionRequest")==stringField(j,"manualRequestId");
      if(phase=="deferred"&&scopedManual(j)&&!policyBlocked(j)&&
         j.value("resourcePauseReason",std::string{}).empty()&&stringField(j,"manualSession")==token&&
         stringField(j,"manualSessionRequest")==stringField(j,"manualRequestId")){
        std::vector<std::string> retryKeys;const auto time=now(),until=j.value("manualUntil",int64_t{0});
        for(const auto& value:j["manualTargets"]){const auto key=value.get<std::string>();
          if(!j["jobs"].contains(key))continue;const auto& job=j["jobs"][key];
          const auto error=stringField(job,"lastError");
          const bool transient = retryableVideoTransferFailure(error, job.value("lastTimeoutObservation", Json::object()));
          const auto revision=job.value("requestBindingRevision",uint64_t{0});const auto due=job.value("retryAt",int64_t{0});
          const auto selected=job.value("selectedVideo",Json::object());
          if(transient&&(reason.empty()||reason==error)&&!itemStopped(job)&&stringField(job,"state")=="pending"&&
             !job.value("identityPending",false)&&job.value("verified",false)&&revision>0&&
             due>0&&due<until&&job.value("attempts",0)>0&&job.value("attempts",0)<automaticAttemptLimit&&
             job.value("automaticElapsedMs",int64_t{0})<downloadGameBudget(j,key,job)&&
             j.value("manualTargetRevisions",Json::object()).value(key,uint64_t{0})==revision&&
             selected.value("appId",int64_t{0})==job.value("appId",int64_t{0})&&
             !stringField(selected,"selectionToken").empty())retryKeys.push_back(key);
        }
        if(!interrupted.empty()&&retryKeys.empty()){
          for(const auto& [key,claim]:interrupted.items()){
            const auto& job=j["jobs"].at(key);
            if(stringField(claim,"session")==token&&stringField(claim,"key")==key&&
               claim.value("provenanceRevision",uint64_t{})==job.value("provenanceRevision",uint64_t{})&&
               claim.value("requestBindingRevision",uint64_t{})==job.at("requestBindingRevision")&&
               claim.value("selectedVideo",Json{})==job.at("selectedVideo")&&
               !itemStopped(job)&&stringField(job,"state")=="pending"&&job.value("retryAt",int64_t{})<until&&
               job.value("attempts",0)<automaticAttemptLimit&&
               job.value("automaticElapsedMs",int64_t{})<downloadGameBudget(j,key,job))retryKeys.push_back(key);
          }
        }
        if(!retryKeys.empty())try{const auto entries=std::move(Store(root_).snapshot()["entries"]);
          for(const auto& key:retryKeys){const auto current=entries.value(key,Json::object());const auto& job=j["jobs"][key];
            if(current.value("identityVerified",false)&&current.value("appId",int64_t{0})==job.value("appId",int64_t{0})&&
               current.value("bindingRevision",uint64_t{0})==job.value("requestBindingRevision",uint64_t{0})&&
               pendingMediaRefresh(current,"dynamic")&&current.value("selectedVideo",Json::object())==job.value("selectedVideo",Json::object())){keepManualRetry=true;break;}}
        }catch(...){/* Unknown current selection does not authorize continuation. */}
        if(keepManualRetry&&!interrupted.empty()&&std::find(retryKeys.begin(),retryKeys.end(),watchdogKey)==retryKeys.end()){
          auto& targets=j["manualTargets"];
          targets.erase(std::remove(targets.begin(),targets.end(),watchdogKey),targets.end());
          j["manualTargetRevisions"].erase(watchdogKey);
          if(stringField(j,"manualPriorityKey")==watchdogKey)j.erase("manualPriorityKey");
        }
      }
      if(keepManualRetry)j["manualState"]=phase;
      // Preserve only the original bulk window, never renew or widen it.
      if(phase=="deferred"&&reason=="media-steam-facts-unavailable"&&manualRun(j)&&!scopedManual(j)&&
         allowed(j,token)&&stringField(j,"manualSession")==token&&
         stringField(j,"manualSessionRequest")==stringField(j,"manualRequestId")&&!manualWorkComplete(j)){
        keepManualRetry=true;
        j["manualState"]="deferred";
      }
      if(!keepManualRetry&&j.value("manualUntil",int64_t{0})>0&&j.value("manualSession",std::string{})==token&&
          ((j.value("manualSessionRequest",std::string{})==j.value("manualRequestId",std::string{})&&(phase!="completed"||!manualRun(j)||manualWorkComplete(j)))||manualWorkComplete(j))){j["manualUntil"]=0;j["manualState"]=phase;}
      j["phase"] = phase;
      std::string detail = reason;
      if (detail.empty() && phase == "deferred")
        for (const auto &job : j["jobs"])
          if (job.value("state", std::string{}) != "done" && job.value("state",std::string{})!="unavailable"&&
              !job.value("lastError", std::string{}).empty()) {
            detail = job.value("lastError", std::string{});
            break;
          }
      j["reason"] = detail;
      j["current"] = Json::object();
      j["workerPid"] = 0;
      j["workerBirth"] = "";
      j["taskStartedAt"] = 0;
      j["heartbeatAt"] = now();
      if (!j.contains("history"))
        j["history"] = Json::array();
      j["history"].push_back({{"phase", phase},
                              {"reason", detail},
                              {"time", now()},
                              {"session", token}});
      while (j["history"].size() > 16)
        j["history"].erase(j["history"].begin());
    });
  }
  // Used after a killed/crashed owner. Leases remain revision fenced; the
  // Store recognizes its dead PID/birth before a later worker can reacquire.
  void recover(const std::string &token, const std::string &reason,const std::string& failedKey = {},const Json* expiredClaim = nullptr) {
    const auto j = document();
    if (token.empty() || j.value("session", std::string{}) != token)
      return;
    if(j.value("catalogPending",false)&&j.value("catalogRetryAt",int64_t{0})<=now()&&!j.value("sessionClaimed",false)) {
      catalogResult(token,false,reason);end(token,"deferred",reason);return;
    }
    const auto active=j.value("active",Json::object());
    if (!active.empty()) {
      for (auto it=active.begin();it!=active.end();++it)if(failedKey.empty()||it.key()==failedKey)result(token,it.key(),false,reason,0,{}, {}, {},TimeoutStage::supervisor,expiredClaim?expiredClaim:&it.value());
    } else if(!expiredClaim) {
      auto key=j.value("current",Json::object()).value("key",std::string{});
      if (key.empty()&&!j.value("sessionClaimed",false)) key=j.value("launchTarget",std::string{});
      if (!key.empty()) result(token,key,false,reason);
    }
    end(token,"deferred",reason,false,nullptr,expiredClaim?failedKey:std::string{});
  }
  int64_t delay() const {
    auto j = snapshot();
    if (j.value("reason", std::string{}) == "queue-unreadable")
      return retryMs;
    if (!downloadsEnabled(j) ||
        policyBlocked(j))
      return -1;
    const auto time=now(),until=j.value("manualUntil",int64_t{0});
    const auto boundedByManual=[&](int64_t delay){
      if(until>0&&until<=time+int64_t(sessionMs)){
        const auto remaining=(std::max)(int64_t{0},until-time);
        return delay<0?remaining:(std::min)(delay,remaining);
      }
      return delay;
    };
    if(manualRun(j)&&j.value("inventoryAwaitUntil",int64_t{0})>time&&stringField(j,"inventoryReadyId")!=stringField(j,"inventoryRequestId"))return boundedByManual(j.value("inventoryAwaitUntil",int64_t{0})-time);
    if (j.contains("nextDueAt")) {
      const auto due = j.value("nextDueAt", int64_t{-1});
      return boundedByManual(due < 0 ? -1 : (std::max)(int64_t{0}, due - time));
    }
    // Compatibility with a pre-upgrade small snapshot; the next state write
    // installs the cached deadline without keeping a second polling owner.
    j = document();
    int64_t delay = -1;
    for (const auto &job : j["jobs"]) {
      if (itemStopped(job)||job.value("state", std::string{}) == "done")
        continue;
      const auto next =
          (std::max)(int64_t{0}, job.value("retryAt", int64_t{0}) - now());
      if (delay < 0 || next < delay)
        delay = next;
    }
    return boundedByManual(delay);
  }
};
class Watcher {
  HANDLE stop_ = nullptr, event_ = nullptr;
  std::thread thread_;
  std::mutex lifecycleMutex_;
  // Progress-only notices do not replace the durable queue. This observer
  // remembers only a successful file observation, never a second policy owner.
  // File identity distinguishes atomic replacement with equal size/write time.
  std::string preferenceStamp_;
  void refreshPowerPreference(const fs::path& root) {
    if (powerPolicy::ownsPreference()) return;
    const auto path=custom_steam_library::ioPath(root/L"config"/L"game-media-downloads.json");
    auto stamp=identityFileStamp(path);
    if (stamp!="unavailable" && stamp==preferenceStamp_) return;
    // Keep the original read path without a mutex wait. A replacement during
    // this read invalidates the observation instead of certifying old bytes.
    preferenceStamp_.clear();
    refreshMediaPowerPreference(root);
    if (stamp!="unavailable" && stamp==identityFileStamp(path)) preferenceStamp_=std::move(stamp);
  }

public:
  Watcher(const fs::path &root, const std::wstring &role,
          std::function<void()> changed) {
    event_ = CreateEventW(nullptr, FALSE, FALSE, eventName(root, role).c_str());
    stop_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!event_ || !stop_) {
      if (event_)
        CloseHandle(event_);
      if (stop_)
        CloseHandle(stop_);
      throw std::runtime_error("media-download-watch-failed");
    }
    thread_ = std::thread([this, root, changed] {
      HANDLE handles[] = {stop_, event_};
      while (WaitForMultipleObjects(2, handles, FALSE, INFINITE) ==
             WAIT_OBJECT_0 + 1) {
        try {
          refreshPowerPreference(root);
        } catch (...) {
        }
        // An unreadable preference must not hide the queue's unavailable state.
        // Keep the observer alive and let its existing snapshot path report it.
        try {
          changed();
        } catch (...) {
        }
      }
    });
  }
private:
  bool finish(bool waitForThread) noexcept {
    try{std::unique_lock lifecycle(lifecycleMutex_,std::defer_lock);
      if(waitForThread)lifecycle.lock();else if(!lifecycle.try_lock())return false;
      if(stop_&&!SetEvent(stop_))return false;
      if(thread_.joinable()){
        // The callback can still be publishing. Its events outlive it.
        if(!waitForThread&&WaitForSingleObject(thread_.native_handle(),0)!=WAIT_OBJECT_0)return false;
        thread_.join();
      }
      const auto close=[](HANDLE& value){if(!value)return true;if(!CloseHandle(value))return false;value=nullptr;return true;};
      const bool a=close(stop_),b=close(event_);return a&&b;
    }catch(...){return false;}
  }
public:
  bool finishForExit() noexcept {return finish(false);}
  ~Watcher(){(void)finish(true);}
};
} // namespace ymcc::media::downloads
