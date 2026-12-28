struct FrameOfferProbe {
    J reply=J::object();
    bool localRejection=false,transportFault=false,pipeConnected=true;
    bool reachedSuccessor=false;
    unsigned pipeCloses=0,recoveryCalls=0;
    DWORD recoveryError=ERROR_SUCCESS;
    std::uint64_t recoveryWireSequence=UINT64_MAX;
    const char* localPowerOfferFailureStage=nullptr;
    bool localPowerOfferPeerExited=false;
};

bool probeOriginalFrameOffer(FrameOfferProbe& probe,
    sessionRemote::remote::NativeProvider& provider,sessionRemote::remote::NativeRemoteTransport& nativeTransport,
    inputPower::RemoteOffers& g_inputHostRemotePowerOffers,const std::shared_ptr<inputPower::Scope>& t_inputHostRequestPower,
    HANDLE g_inputHostProcess,const std::string& g_inputHostRunId,std::uint64_t g_inputHostEpoch,
    const std::string& g_inputHostStartupNonce,const std::string*& publicPowerOfferHeader,
    inputPower::RemoteOffers::Ticket& publicPowerOfferTicket){
    namespace ymcc=::ymcc;
    constexpr auto command="SUBMIT_FRAME";
    constexpr bool publicPowerRequired=true;
    auto* responseOut=&probe.reply;
    auto* localFrameSubmission=&probe;
    FrameOfferProbe* t_inputFrameSubmission=nullptr;
    auto& g_inputHostTransportFault=probe.transportFault;
    auto& g_inputHostPipeConnected=probe.pipeConnected;
    auto& g_inputHostSwitchRecoveryTransportError=probe.recoveryError;
    // Only the pre-wire block runs; the pipe and recovery ports record their calls.
    const auto simulatedPipe=static_cast<HANDLE>(&probe);
    auto g_inputHostServerPipe=simulatedPipe;
    const auto sharedNativeRemotePowerTransport=[&]{return &nativeTransport;};
    const auto sharedNativeRemotePowerProvider=[&]() -> auto& {return provider;};
    const auto noteLocalFramePowerRejection=[&]() noexcept {probe.localRejection=true;};
    const auto inputHostPipeCloseOwned=[&](HANDLE owned){
        check(owned==simulatedPipe,"pre-wire retirement closes only its original controlled pipe");
        ++probe.pipeCloses;
    };
    const auto inputHostRuntimeRecoveryOfferLocked=[&](const char* name,std::uint64_t wire,DWORD error){
        check(std::string_view(name)==command&&error==ERROR_BROKEN_PIPE,"pre-wire recovery receives exact command and transport error");
        ++probe.recoveryCalls;probe.recoveryWireSequence=wire;
    };
#include "prewire-remote-offer.inc"
    probe.reachedSuccessor=true;
    return true;
}

J verifyManagedClaimedSessionOffers(){
    namespace remote=sessionRemote::remote;
    namespace fs=std::filesystem;
    const auto envPath=[](const wchar_t* key){
        wchar_t value[32768]{};
        std::size_t length=0;
        need(_wgetenv_s(&length,value,std::size(value),key)==0&&length>1,"missing reviewed managed peer path");
        const fs::path path(value);
        need(path.is_absolute()&&fs::is_regular_file(path),"managed peer path is not an absolute file");
        return path.wstring();
    };
    const auto dotnet=envPath(L"YMCC_FIXTURE_CLAIM_DOTNET"),dll=envPath(L"YMCC_FIXTURE_CLAIM_DLL");
    const auto quote=[](const std::wstring& value){return L"\""+value+L"\"";};
    const auto image=sessionRemote::Peer::ownImage();
    remote::ProcessHold self;
    remote::ProcessIdentityV1 pid;
    need(self.bind(GetCurrentProcess())&&remote::processIdentity(self.get(),pid),"identify private fixture parent");
    sessionPower::RevocationMirrors mirrors;
    inputPower::Cache cache;
    remote::NativeProvider provider(readSessionPower,mirrors,2);
    remote::NativeRemoteTransport transport(provider);
    inputPower::RemoteOffers offers;
    constexpr auto purpose=remote::Purpose::InputFrame;
    const std::string run="private-claimed-ps5",nonce="private-claimed-nonce";
    J rows=J::array();
    remote::Key128 retainedScope{};
    for(std::uint64_t epoch=1;epoch<=3;++epoch){
        const bool interrupted=epoch==2;
        const auto directory=fs::absolute(fs::path(outputRoot)/(L"managed-claim-"+std::to_wstring(epoch)));
        need(fs::create_directory(directory),"fresh private managed claim directory required");
        sessionRemote::Peer peer;
        const auto args=quote(dll)+L" --private-claim "+(interrupted?L"exit":L"return")+L" "+
            quote(directory.wstring())+L" "+quote(image)+L" "+std::to_wstring(pid.pid)+L" "+
            std::to_wstring(pid.session)+L" "+std::to_wstring(pid.birth100ns);
        need(peer.startImage(dotnet,args),"start managed assembly in private peer");
        const auto scope=cache.acquire(readSessionPower,mirrors,false);
        const std::string* header=nullptr;
        inputPower::RemoteOffers::Ticket ticket;
        bool liveRefusal=false,samePeerRetry=false;
        if(epoch==3){
            need(peer.resume(),"resume private peer before live refusal");
            inputPower::RemoteOffers blocker;
            inputPower::RemoteOffers::Ticket blockerTicket;
            const std::string* blockerHeader=nullptr;
            need(blocker.prepare(provider,transport,scope,peer.handle(),run,epoch,nonce,remote::Purpose::InputLifecycle,
                blockerHeader,blockerTicket)&&blockerHeader&&blockerTicket.remote&&
                provider.outstanding()==1&&provider.exitedConsumerDebtCount()==1,"fill one active and one retired provider slot");
            FrameOfferProbe refusal;
            liveRefusal=!probeOriginalFrameOffer(refusal,provider,transport,offers,scope,peer.handle(),run,epoch,nonce,header,ticket)&&
                WaitForSingleObject(peer.handle(),0)==WAIT_TIMEOUT&&!header&&!ticket.remote&&!refusal.reachedSuccessor&&
                refusal.localRejection&&!refusal.transportFault&&refusal.pipeConnected&&refusal.pipeCloses==0&&refusal.recoveryCalls==0&&
                refusal.localPowerOfferFailureStage&&std::string_view(refusal.localPowerOfferFailureStage)=="transport-capture"&&!refusal.localPowerOfferPeerExited&&
                refusal.reply.value("detail","")=="authenticated-Host-power-offer-unavailable"&&!refusal.reply.value("deviceWriteAttempted",true);
            check(liveRefusal,"real full provider rejects a live frame locally without retiring its transport or reaching issue");
            blocker.reset(&provider);blockerTicket={};
            need(provider.outstanding()==0&&provider.exitedConsumerDebtCount()==1,"only the known unclaimed blocker can be removed");
        }
        FrameOfferProbe accepted;
        need(probeOriginalFrameOffer(accepted,provider,transport,offers,scope,peer.handle(),run,epoch,nonce,header,ticket)&&
             header&&ticket.remote,"publish exact offer to held managed peer");
        if(epoch==3){
            remote::ProcessIdentityV1 current;
            samePeerRetry=accepted.reachedSuccessor&&!accepted.localRejection&&!accepted.transportFault&&accepted.pipeConnected&&
                !accepted.localPowerOfferFailureStage&&!accepted.localPowerOfferPeerExited&&
                accepted.pipeCloses==0&&accepted.recoveryCalls==0&&remote::processIdentity(peer.handle(),current)&&
                remote::sameProcess(current,ticket.remote->binding().consumer)&&ticket.remote->binding().request.low==epoch;
            check(samePeerRetry,"same live peer and request epoch reach the successor after the exact blocker returns");
        }
        remote::ProcessIdentityV1 heldPeer{};
        need(remote::processIdentity(peer.handle(),heldPeer)&&
             remote::sameProcess(heldPeer,ticket.remote->binding().consumer)&&
             ticket.remote->binding().request.low==epoch,"bind managed claim to exact peer and epoch");
        const auto key=ticket.remote->binding().scope;
        raw((directory/L"offer.txt").wstring(),*header);
        raw((directory/L"offer-ready").wstring(),"ready");
        if(epoch!=3)need(peer.resume(),"resume private managed peer");
        const auto deadline=GetTickCount64()+UINT64_C(7000);
        while(!fs::exists(directory/L"claimed")&&GetTickCount64()<deadline&&
              WaitForSingleObject(peer.handle(),10)==WAIT_TIMEOUT){}
        const auto claimed=fs::exists(directory/L"claimed");
        need(claimed,"real managed HostInputPowerBinding did not authenticate and borrow");
        offers.accepted(ticket);
        const std::string* cachedHeader=nullptr;
        inputPower::RemoteOffers::Ticket cached;
        const auto cachedSame=offers.prepare(provider,transport,scope,peer.handle(),run,epoch,nonce,purpose,cachedHeader,cached)&&
            !cachedHeader&&cached.remote==ticket.remote;
        check(cachedSame&&provider.outstanding()==1,"claimed managed peer retains its exact acknowledged offer");
        raw((directory/L"finish").wstring(),"finish");
        const auto peerExit=peer.finish();
        need(peerExit,"private managed peer did not exit zero");
        DWORD terminalCode=STILL_ACTIVE;
        // The same process handle remains held from the authenticated binding through finish().
        need(GetExitCodeProcess(peer.handle(),&terminalCode)&&terminalCode==0&&
             GetProcessId(peer.handle())==heldPeer.pid,
             "held managed peer terminal identity mismatch");
        if(interrupted){
            (void)provider.retireExitedConsumer(key);
            remote::NativeProvider::ExitedConsumerDebt debt;
            const auto unknown=provider.exitedConsumerDebt(key,debt)&&
                debt.lastOutcome==remote::SettlementOutcome::Unknown&&debt.lastFlags==0;
            check(unknown&&provider.outstanding()==0&&provider.exitedConsumerDebtCount()==1,
                "claimed peer exit retains exact Unknown debt and is not a Returned receipt");
            const std::string* refusedHeader=nullptr;
            inputPower::RemoteOffers::Ticket refused;
            FrameOfferProbe dead;
            const auto recovery=!probeOriginalFrameOffer(dead,provider,transport,offers,scope,peer.handle(),run,epoch,nonce,refusedHeader,refused)&&
                !refusedHeader&&!refused.remote&&!dead.reachedSuccessor&&!dead.localRejection&&dead.transportFault&&!dead.pipeConnected&&
                dead.pipeCloses==1&&dead.recoveryCalls==1&&dead.recoveryError==ERROR_BROKEN_PIPE&&dead.recoveryWireSequence==0&&
                dead.localPowerOfferFailureStage&&std::string_view(dead.localPowerOfferFailureStage)=="peer-identity"&&dead.localPowerOfferPeerExited&&
                dead.reply.value("detail","")=="authenticated-Host-exited-before-frame-issue"&&!dead.reply.value("deviceWriteAttempted",true);
            check(recovery,"real exited managed peer enters existing transport recovery with zero issued sequence, not local rejection");
            retainedScope=key;
            rows.push_back({{"epoch",epoch},{"claim",claimed},{"retainedUnknownDebt",unknown},{"realPeerExit",true},{"deadPreWireRecovery",recovery}});
        }else{
            const auto delivered=fs::exists(directory/L"returned")&&provider.outstanding()==0&&
                ticket.remote->lastSettlement()==remote::SettlementOutcome::InputOperationReturned;
            check(delivered&&provider.exitedConsumerDebtCount()==(epoch==1?0u:1u),
                "real managed return clears only its own authenticated input operation");
            if(epoch==3){
                remote::NativeProvider::ExitedConsumerDebt debt;
                check(provider.exitedConsumerDebt(retainedScope,debt)&&debt.lastOutcome==remote::SettlementOutcome::Unknown,
                    "new peer and epoch return cannot settle the exited peer's older debt");
            }
            rows.push_back({{"epoch",epoch},{"claim",claimed},{"returned",delivered},{"realPeerExit",true}});
            if(epoch==3){rows.back()["livePreWireRefusal"]=liveRefusal;rows.back()["samePeerRetry"]=samePeerRetry;}
        }
        rows.back()["terminalPeer"]={{"pid",heldPeer.pid},{"birth100ns",std::to_string(heldPeer.birth100ns)},
                                     {"exitCode",terminalCode},{"requestEpoch",epoch}};
    }
    offers.reset(&provider);
    transport.stop();
    check(!transport.running(),"authenticated claim transport joins naturally");
    return rows;
}
