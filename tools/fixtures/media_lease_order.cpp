#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "shared_game_media.h"
#include <iostream>

using namespace ymcc::media;
using json=Json;
static Store* store;
static json scope=Json::array({1,2,3});
static bool ready=true;

struct PowerWriteAdmissionRejected:std::runtime_error{using std::runtime_error::runtime_error;};
struct PowerPolicyWriteScope{
    json original;
    explicit PowerPolicyWriteScope(const json& a):original(a.at("powerScope")){
        if(!current())throw PowerWriteAdmissionRejected("power policy write scope expired");
    }
    bool current()const{return ready&&original==scope;}
};

static PowerPolicyWriteScope requireMediaReadPermit(const json& args){
    try{return PowerPolicyWriteScope(args);}catch(const PowerWriteAdmissionRejected&){throw PowerWriteAdmissionRejected("media-power-transition");}
}
static Store& sharedGameMediaStore(){return *store;}
static json describeSharedGameMedia(json entry){return entry;}
static void deckySidebarDiagnostic(const char*,const json&){}
#include "media_lease_handlers.inc"

static void check(bool ok,const char* message){if(!ok)throw std::runtime_error(message);}
static void rejects(const std::function<void()>& call,std::string_view reason){
    try{call();}catch(const std::runtime_error& e){if(e.what()==reason)return;throw;}
    throw std::runtime_error(std::string("handler unexpectedly accepted: ")+std::string(reason));
}
static json request(unsigned app,char id){return {{"appId",app},{"powerScope",scope},{"rendererLeaseId",std::string(36,id)},{"rendererLeaseDeadline",now()+12000}};}
static json blind(const json& args){return {{"appId",args.at("appId")},{"rendererLeaseId",args.at("rendererLeaseId")}};}
static json claimArgs(const json& entry,const json& args){return {{"key",entry.at("key")},{"taskId",entry.at("taskId")},{"bindingRevision",entry.at("bindingRevision")},{"rendererLeaseId",args.at("rendererLeaseId")},{"powerScope",args.at("powerScope")}};}
static json offer(const json& args){auto e=beginLease(args);check(e.value("acquired",false),"offer was not acquired");return e;}

int wmain(int argc,wchar_t** argv){try{
    check(argc==2&&!fs::exists(argv[1]),"fresh test directory required");
    Store local(argv[1]);store=&local;
    const auto early=request(301,'a');
    ready=false;cancelLease(blind(early));ready=true;
    rejects([&]{beginLease(early);},"media-lease-request-cancelled");
    check(!fs::exists(local.root()/L"config"/L"game-media.json"),"cancelled offer wrote an index");
    const auto fresh=request(301,'b');const auto freshOffer=offer(fresh);
    cancelLease(blind(early));
    check(local.resolve(fresh).at("taskId")==freshOffer.at("taskId"),"cancelled offer changed its successor");

    const auto lost=request(302,'c');const auto lostOffer=offer(lost);
    const auto lostClaim=claimArgs(lostOffer,lost);
    check(claimLease(lostClaim)==true,"claim did not commit"); // Drop its response.
    ready=false;cancelLease(blind(lost));ready=true;
    check(local.resolve(lost).value("leaseUntil",int64_t{0})==0,"lost claim kept a full lease");
    check(claimLease(lostClaim)==false,"late claim revived a returned lease");
    rejects([&]{beginLease(lost);},"media-lease-request-cancelled");

    const auto old=request(303,'d');const auto oldOffer=offer(old);
    check(claimLease(claimArgs(oldOffer,old))==true,"old claim not acquired");
    scope[1]=4;
    const auto successor=request(303,'e');const auto successorOffer=offer(successor);
    const auto successorClaim=claimArgs(successorOffer,successor);
    check(claimLease(successorClaim)==true,"successor claim not acquired");
    cancelLease(blind(old));
    check(local.resolve(successor).at("taskId")==successorOffer.at("taskId"),"old cancel changed replacement");
    auto finish=successorClaim;finish["videoUnavailable"]=true;
    auto wrong=finish;wrong["powerScope"]=old.at("powerScope");
    rejects([&]{finishLease(wrong);},"media-power-transition");
    rejects([&]{failLease(wrong);},"media-power-transition");
    check(finishLease(finish).contains("videoUnavailableUntil"),"live finish did not persist");
    cancelLease(blind(successor));
    check(local.resolve(successor).contains("videoUnavailableUntil"),"cancel rewrote committed settlement");

    auto exactTarget=request(304,'f');auto wrongTarget=blind(exactTarget);wrongTarget["appId"]=305u;
    cancelLease(wrongTarget);const auto activeOffer=offer(exactTarget);
    for(unsigned app=400;app<913;++app)cancelLease(blind(request(app,'f')));
    rejects([&]{beginLease(request(912,'f'));},"media-lease-cancellation-busy");
    cancelLease({{"key",activeOffer.at("key")},{"taskId",activeOffer.at("taskId")},{"bindingRevision",activeOffer.at("bindingRevision").get<uint64_t>()}});
    check(local.resolve(exactTarget).value("leaseUntil",int64_t{0})==0,"saturation blocked exact cleanup");
    std::cout<<"MEDIA_LEASE_ORDER_OK scenarios=5 handlers=production store=win32 power=fixture\n";
    return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
