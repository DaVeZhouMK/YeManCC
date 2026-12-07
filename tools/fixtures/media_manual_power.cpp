#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "sleep_power_state.h"
#include "shared_game_media_download_supervisor.h"
#include <iostream>

using namespace ymcc::media;
using namespace ymcc::media::downloads;
using ymcc::sleeppower::SharedPowerV1;
static SharedPowerV1 current;
static unsigned reads = 0, revokeOnRead = 0;
static int __cdecl readSharedSystemPower(SharedPowerV1* result, std::uint32_t) {
    if (++reads == revokeOnRead) ++current.observedNotificationSequence;
    *result = current;
    return 1;
}
static bool captureSharedPowerLifecycle(SharedPowerV1& result) noexcept {
    return ymcc::sleeppower::capturePower(&readSharedSystemPower, result);
}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& receipt) noexcept {
    return ymcc::sleeppower::powerCurrent(&readSharedSystemPower, receipt);
}
static Controller* controller;
static Controller& sharedMediaDownloadsController() { return *controller; }
static std::atomic<std::uint64_t> g_gameMediaPolicyIngress{0};
using json = Json;
#include "media_manual_power_entry.inc" // Extracted receiver and handler from main.cpp.

static void require(bool ok, const char* reason) { if (!ok) throw std::runtime_error(reason); }
static bool denied(const Json& request) {
    try { (void)background(request); return false; }
    catch (const std::runtime_error& e) { return std::string_view(e.what()) == "media-power-transition"; }
}

static void verifyLaunchPower(const fs::path& root){
    namespace task=ymcc::sleeppower::task;
    static ymcc::sleeppower::RevocationMirrors mirrors;
    static const task::Access access{&readSharedSystemPower,&mirrors,[]()noexcept -> ymcc::sleeppower::remote::NativeRemoteTransport* {return nullptr;}};
    require(task::bind(access),"cannot bind launch fixture power");
    Queue queue(root);
    queue.enqueue(Json::array({Json{{"appId",570},{"name","Launch fixture"},{"verified",true},{"lastPlayed",now()}}}));
    queue.configure(true,"");
    const auto old=task::Scope::capture();require(bool(old),"launch receipt missing");
    const auto deniedCommit=[&](auto&& command){
        try{command();}catch(const std::runtime_error& e){if(std::string_view(e.what())=="media-power-transition")return;throw;}
        throw std::runtime_error("revoked launch committed");
    };
    const auto before=queue.document();
    unsigned checks=0;
    deniedCommit([&]{queue.start([&]{if(++checks==3)++current.suspendSerial;return old->current();});});
    require(checks==3&&queue.document()==before,"late revocation changed launch queue");
    const auto launch=task::Scope::capture();require(launch&&launch->current()&&!old->current(),"new Ready revived old launch receipt");
    const auto token=queue.start([&]{return launch->current();});require(!token.empty(),"fresh launch rejected");
    const auto started=queue.document();
    checks=0;
    deniedCommit([&]{queue.beginWorkerSession(token,5000,[&]{if(++checks==2)++current.observedNotificationSequence;return launch->current();});});
    require(checks==2&&queue.document()==started&&!launch->current(),"stale worker session changed the durable queue");
    queue.end(token,"paused",task::paused);
    const auto paused=queue.document();
    require(paused.at("jobs").at("steam-570").at("state")=="pending","revoked launch discarded durable work");
    const auto retry=task::Scope::capture();require(retry&&retry->current(),"no new dispatch permit");
    const auto retryToken=queue.start([&]{return retry->current();});
    require(!retryToken.empty()&&retryToken!=token&&queue.beginWorkerSession(retryToken,5000,[&]{return retry->current();}),"fresh attempt could not start after revocation");
    std::cout<<"MEDIA_LAUNCH_POWER_PASS durable-start durable-worker-session paused-retry\n";
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 2;
    try {
        current.generation = 8;
        current.flags = ymcc::sleeppower::kKnown | ymcc::sleeppower::kHardwareAllowed;
        current.suspendSerial = 3;
        current.observedNotificationSequence = 10;
        const fs::path root = argv[1];
        Controller owner(root, root / L"missing-fixture-worker.exe", [](const Json&){});
        controller = &owner;
        auto configuration = [](bool enabled) {
            Json args={{"enabled",enabled},{"pauseReason","game-running"},{"cpuThreshold",19},
                       {"catalog",false},{"playback30Idle",false}};
            stamp(args);return args;
        };
        const auto oldConfiguration=configuration(false);
        Json oldRecheck={{"recheck",true}};stamp(oldRecheck);
        ++current.suspendSerial;
        ++current.observedNotificationSequence;
        require(denied(oldConfiguration), "queued configuration survived a newer suspend and Ready");
        require(denied(oldRecheck), "queued recheck survived a newer suspend and Ready");
        require(owner.snapshot().value("enabled",true), "stale configuration changed the durable preference");
        const auto pendingConfiguration=configuration(false);
        revokeOnRead=reads+3; // Worker receipt, Controller entry, then Queue save.
        require(denied(pendingConfiguration), "configuration was saved after its power receipt was revoked");
        revokeOnRead=0;
        require(owner.snapshot().value("enabled",true), "revoked configuration changed the durable preference");
        const auto latest=background(configuration(false));
        require(!latest.value("enabled",true)&&latest.value("cpuThreshold",0)==19, "current Ready did not apply the latest configuration");
        Json currentRecheck={{"recheck",true}};stamp(currentRecheck);
        require(!background(currentRecheck).value("enabled",true), "current recheck did not read the settled configuration");
        auto intent = []{return Json{{"manual",true},{"powerScope",Json::array({current.generation,current.suspendSerial,current.observedNotificationSequence})},{"powerPublicationRevision",current.publicationRevision}};};
        auto start = [&]{auto args=intent();stamp(args);return args;};
        const auto old = start();
        ++current.suspendSerial;
        ++current.observedNotificationSequence;
        require(denied(old), "queued manual start survived a newer suspend and Ready");
        require(owner.snapshot().value("manualRequestId",std::string{}).empty(), "stale start saved a batch");

        current.flags |= ymcc::sleeppower::kNotificationPending;
        Json forged = {{"manual",true},{"_nativeMediaRequestPower",Json::array({8,4,11,3,0})}};
        stamp(forged);
        current.flags &= ~ymcc::sleeppower::kNotificationPending;
        require(denied(forged), "unknown ingress or a renderer-supplied stamp survived");
        require(denied(Json{{"manual",true}}), "unstamped manual start was admitted");
        Json unticketed={{"manual",true}};stamp(unticketed);
        require(denied(unticketed), "Native ingress ticket replaced missing click ticket");
        auto delayed=intent();++current.publicationRevision;stamp(delayed);
        require(denied(delayed), "click ticket borrowed a publication at ingress");
        const auto queued=start();++current.publicationRevision;
        require(denied(queued), "queued start borrowed a same-scope publication");

        const auto committing = start();
        revokeOnRead = reads + 4; // Worker read, Controller and Queue entry, then pre-save check.
        require(denied(committing), "revocation before save did not abort manual start");
        require(owner.snapshot().value("manualRequestId",std::string{}).empty(), "revoked batch was saved");
        revokeOnRead = 0;

        const auto result = background(start());
        const auto id = result.at("manualReceipt").at("requestId").get<std::string>();
        require(!id.empty() && result.at("manualReceipt").at("action") == "start", "current start lost its receipt");
        const auto inventoryId=owner.snapshot().at("inventoryRequestId").get<std::string>();
        const auto target=Json{{"appId",570},{"name","Fixture game"},{"verified",true},{"lastPlayed",now()}};
        auto targets=[&]{Json args={{"targets",Json::array({target})},{"replyStatus",false}};stamp(args);return args;};
        auto bindScan=[](Json& args){args["powerScope"]=Json::array({current.generation,current.suspendSerial,current.observedNotificationSequence});};
        auto confirmation=[&]{Json args={{"inventoryRequestId",inventoryId}};bindScan(args);stamp(args);return args;};
        const auto oldTargets=targets(),oldConfirmation=confirmation();
        ++current.suspendSerial;
        ++current.observedNotificationSequence;
        require(denied(oldTargets), "queued inventory targets survived a newer suspend and Ready");
        require(denied(oldConfirmation), "queued inventory confirmation survived a newer suspend and Ready");
        auto delayedScan=oldConfirmation;stamp(delayedScan);
        require(denied(delayedScan), "new ingress redeemed an old scan");
        Json unscopedScan={{"inventoryRequestId",inventoryId}};stamp(unscopedScan);
        require(denied(unscopedScan), "inventory confirmation accepted without its scan scope");
        const auto lateTargets=targets();
        revokeOnRead=reads+3; // Worker receipt, Controller entry, then Queue save.
        require(denied(lateTargets), "revoked inventory targets survived the Queue save gate");
        revokeOnRead=0;
        require(Queue(root).document().at("jobs").empty(), "stale targets changed the durable queue");
        const auto lateConfirmation=confirmation();
        revokeOnRead=reads+3;
        require(denied(lateConfirmation), "revoked confirmation survived the Queue save gate");
        revokeOnRead=0;
        require(owner.snapshot().value("inventoryReadyId",std::string{})!=inventoryId, "stale confirmation settled the inventory");
        Json fresh={{"targets",Json::array({target})},{"replyStatus",false},{"inventoryRequestId",inventoryId}};
        bindScan(fresh);stamp(fresh);
        require(background(fresh).is_null(), "current fire-and-forget inventory returned a status");
        require(Queue(root).document().at("jobs").contains("steam-570"), "current Ready did not admit the verified target");
        require(owner.snapshot().value("inventoryReadyId",std::string{})==inventoryId, "current Ready did not settle the original inventory request");
        current.flags |= ymcc::sleeppower::kNotificationPending;
        Json cancel = {{"cancelManual",true},{"expectedManualRequestId",id}};
        stamp(cancel);
        require(background(cancel).at("manualReceipt").at("requestId") == id, "exact batch cannot be cancelled during suspend");
        current.flags &= ~ymcc::sleeppower::kNotificationPending;
        const auto replacement=background(start());
        const auto replacementId=replacement.at("manualReceipt").at("requestId").get<std::string>();
        const auto replacementInventory=replacement.at("inventoryRequestId").get<std::string>();
        require(replacementInventory!=inventoryId,"new batch reused the old inventory ID");
        const auto newTarget=Json{{"appId",620},{"name","Replacement fixture game"},{"verified",true},{"lastPlayed",now()}};
        Json lateInventory={{"targets",Json::array({newTarget})},{"replyStatus",false},{"inventoryRequestId",replacementInventory}};
        bindScan(lateInventory);stamp(lateInventory);
        Json cancelReplacement={{"cancelManual",true},{"expectedManualRequestId",replacementId}};
        stamp(cancelReplacement);
        require(background(cancelReplacement).at("manualReceipt").at("requestId")==replacementId,"replacement was not cancelled");
        auto partial=lateInventory;
        partial.erase("inventoryRequestId");partial["inventoryBatchId"]=replacementInventory;stamp(partial);
        require(background(partial).is_null(),"retired partial inventory returned a status");
        require(!Queue(root).document().at("jobs").contains("steam-620"),"cancelled partial inventory wrote targets");
        require(background(lateInventory).is_null(),"retired fire-and-forget inventory returned a status");
        const auto retired=Queue(root).document();
        require(!retired.at("jobs").contains("steam-620")&&retired.value("inventoryReadyId",std::string{})!=replacementInventory,
                "cancelled inventory wrote targets or confirmed the retired batch");
        const auto next=background(start());
        partial["inventoryBatchId"]=next.at("inventoryRequestId");stamp(partial);
        auto barePartial=partial;barePartial.erase("powerScope");stamp(barePartial);
        require(denied(barePartial),"partial inventory accepted without its scan scope");
        ++current.publicationRevision;
        require(background(partial).is_null()&&Queue(root).document().at("jobs").contains("steam-620"),
                "current partial inventory did not enqueue its targets");
        require(owner.snapshot().at("inventoryReadyId")!=next.at("inventoryRequestId"),"partial inventory confirmed the batch");
        lateInventory["inventoryRequestId"]=next.at("inventoryRequestId");stamp(lateInventory);
        require(background(lateInventory).is_null()&&owner.snapshot().at("inventoryReadyId")==next.at("inventoryRequestId"),
                "current manual inventory could not enqueue after cancellation");
        for (unsigned i=0;i!=200;++i) {
            if (owner.finishForExit()) break;
            require(i!=199, "fixture owner did not stop");
            Sleep(5);
        }
        verifyLaunchPower(root/L"launch-power");
        std::cout << "MEDIA_MANUAL_POWER_PASS\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
