// Directed boundaries of the original settings writer, using its existing
// memory ports and the real public Observer publication. No device/Steam IO.
static int monitorWriteSharedFixture(int argc,char**argv){
    const bool earlyControl=argc==5&&std::string(argv[3])=="--case"&&std::string(argv[4])=="early-owner-control";
    const bool earlyOnly=argc==5&&std::string(argv[3])=="--case"&&std::string(argv[4])=="early-owner-boundaries";
    const bool control=argc==5&&std::string(argv[3])=="--case"&&std::string(argv[4])=="birth-control";
    const bool finalOnly=argc==5&&std::string(argv[3])=="--case"&&std::string(argv[4])=="final-boundaries";
    const bool lockControl=argc==5&&std::string(argv[3])=="--case"&&std::string(argv[4])=="lock-control";
    if((argc!=3&&!control&&!finalOnly&&!lockControl&&!earlyControl&&!earlyOnly)||std::string(argv[2])!="--monitor-write-shared"||!argv[1][0]||std::string(argv[1]).starts_with("--"))return 2;
    const HANDLE out=CreateFileA(argv[1],GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);if(out==INVALID_HANDLE_VALUE)return 2;
    struct Output{HANDLE h;~Output(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}}output{out};DWORD before=0,after=0;if(!GetProcessHandleCount(GetCurrentProcess(),&before))return 3;
    json raw={{"selection","monitor-write-shared"},{"actualOrdinarySetAndAttempt",true},{"actualObserverPublication",true},{"defaultSuiteExecuted",false},{"realSteamOperations",0},{"realFileWrites",0},{"caseIds",json::array()},{"cases",json::array()}};
    json* active=nullptr;unsigned checks=0;bool failed=false;
    const auto need=[&](bool value,const char* label){++checks;(*active)["checks"].push_back({{"name",label},{"passed",value}});if(!value)throw std::runtime_error(label);};
    const auto run=[&](const char* id,const std::function<void()>& body){
        if(failed||(earlyControl&&std::string(id)!="await-birth-before-pure-owner-discovery")||(earlyOnly&&std::string(id)!="await-stable-public-identity"&&std::string(id)!="await-owner-changes-before-send"&&std::string(id)!="await-birth-before-pure-owner-discovery"&&std::string(id)!="live-submitted-epoch-change-terminal-save-fails")||(lockControl&&std::string(id)!="finish-live-epoch-invalidated-under-settings-lock")||(finalOnly&&!std::string(id).starts_with("finish-")&&!std::string(id).starts_with("offline-"))||(control&&std::string(id)!="await-same-pid-birth-replaced"))return;
        reset();beforeSetPureOwnerHook={};setControlledDiscovery=0;setPureOwnerSupplied=false;g_steamSettingsObserver.stop();writeBirth=100;writePresence=-2;writeRegistered=777;writeRegisteredError=ERROR_SUCCESS;writeRootError=ERROR_SUCCESS;writeAccountError=ERROR_SUCCESS;sharedConfigForeign=false;writePid=777;
        registryReads=privateConfigReads=sharedConfigReads=presenceReads=0;beforeSectionPrepareHook={};writeGateHook={};presenceHook={};sharedConfigHook={};writeGateRepeats=8;
        publishWriteIdentity();raw["caseIds"].push_back(id);raw["cases"].push_back({{"id",id},{"passed",false},{"checks",json::array()}});active=&raw["cases"].back();
        try{body();need(g_sofEnabled.load()==false&&g_sofPending.load()==false,"retired-overlay-remains-inert");need(jobs.empty(),"no-unconsumed-queued-memory-work");(*active)["passed"]=true;}
        catch(const std::exception&e){(*active)["error"]=e.what();failed=true;}
        (*active)["observed"]={{"setControlledDiscovery",setControlledDiscovery},{"setPureOwnerSupplied",setPureOwnerSupplied},{"registryReads",registryReads},{"privateConfigReads",privateConfigReads},{"sharedConfigReads",sharedConfigReads},{"presenceReads",presenceReads},{"liveSet",liveSetCalls},{"liveGet",liveGetCalls},{"backup",backups},{"atomicWrite",writes},{"intentWrites",storeWrites},{"remainingQueue",jobs.size()}};
    };
    const auto live=[&]{running=true;publishWriteIdentity();};
    const auto noFile=[&]{need(writes==0&&backups==0,"live-or-unknown-never-patches-Steam-owned-file");};
    const auto noPrivate=[&]{need(registryReads==0&&privateConfigReads==0&&presenceReads==0,"live-consumer-uses-only-public-identity");};
    const auto awaited=[&]{auto r=steamMonitorSet({{"position",4}},true);(*active)["receipt"]=r;return r;};
    const auto newPower=[] {++monitorPowerEpoch;};
    run("power-queued-old-intent-not-replayed",[&]{
        steamMonitorSet({{"position",4}});newPower();g_sdmEventPending=true;flush();
        need(liveSetCalls==0&&writes==0&&backups==0&&mouseWrites==1,"old monitor cannot use new Ready; mouse lane still drains");
        const auto old=steamMonitorGet();need(!old.value("pending",true)&&old.value("position",0)==1,"retired document cannot surface as active intent");
        steamMonitorSet({{"opacity",0.7}});flush();
        need(writes==1&&backups==1&&ymcc::steamsettings::read(disk).value("position",0)==1,"fresh patch does not merge retired position");
    });
    run("power-revoked-before-intent-commit",[&]{
        beforeSectionPrepareHook=newPower;
        const auto r=steamMonitorSet({{"position",4}});
        need(r.value("reason",std::string{})=="steam-monitor-power-expired"&&storeWrites==0,"revocation at intent commit prevents persistence");noFile();
    });
    run("power-revoked-at-live-discovery",[&]{
        live();beforeSetPureOwnerHook=newPower;const auto r=awaited();
        need(r.value("reason",std::string{})=="steam-monitor-power-expired"&&liveSetCalls==0,"old power stops live SET before send");noFile();
    });
    run("power-revoked-after-live-submit",[&]{
        live();liveHook=newPower;const auto r=awaited();
        need(r.value("reason",std::string{})=="steam-monitor-power-expired"&&!r.value("applicationConfirmed",true),"old completion cannot confirm submitted SET");
        steamSettingsQueue("steam-session");flush();need(liveSetCalls==1,"uncertain submitted SET never repeats on current Ready");noFile();
    });
    run("power-revoked-during-offline-backup",[&]{
        steamMonitorSet({{"position",4}});copyHook=newPower;flush();
        need(backups==1&&writes==0&&liveSetCalls==0,"old generation cannot replace localconfig after backup");
    });
    run("finish-live-epoch-invalidated-under-settings-lock",[&]{live();liveHook=[]{beforeSectionPrepareHook=[]{++writeBirth;publishWriteIdentity();};};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==1,"final-lock-epoch-loss-not-acknowledged");need(prefs["steamMonitor"].value("via",std::string{})!="live"&&!prefs["steamMonitor"].value("pending",true),"final-live-receipt-cannot-commit-after-epoch-change");noFile();});
    run("finish-defer-epoch-invalidated-under-settings-lock",[&]{live();liveMode="live-debug-unavailable";storeHook=[](const char*,const json&){if(storeWrites==2)beforeSectionPrepareHook=[]{++writeBirth;publishWriteIdentity();};};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&!prefs["steamMonitor"].value("pending",true),"final-lock-epoch-loss-cannot-rearm-pending");liveMode="ok";steamSettingsQueue("steam-session");flush();need(liveSetCalls==1,"later-epoch-cannot-replay-old-deferred-command");noFile();});
    run("await-birth-before-pure-owner-discovery",[&]{live();beforeSetPureOwnerHook=[]{++writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==0,"stale-output-identity-never-sends-set");need(setControlledDiscovery==0&&setPureOwnerSupplied,"stale-output-identity-zero-controlled-discovery");need(!prefs["steamMonitor"].value("pending",true),"early-rejection-keeps-original-durable-consumption");noFile();});
    run("await-stable-public-identity",[&]{live();const auto r=awaited();need(r.value("ok",false)&&r.value("applicationConfirmed",false)&&r.value("liveConfirmed",false),"same-epoch-set-and-get-confirmed");need(liveSetCalls==1&&liveGetCalls==1,"one-set-one-get");noPrivate();noFile();});
    run("await-same-pid-birth-replaced",[&]{live();liveHook=[]{++writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true),"restarted-process-cannot-acknowledge-old-set");need(liveSetCalls==1,"submitted-set-is-not-replayed");noFile();});
    run("await-identity-aba",[&]{live();liveHook=[]{++writeBirth;publishWriteIdentity();--writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true),"published-aba-revokes-application-signature");need(liveSetCalls==1,"aba-no-set-replay");noFile();});
    run("await-owner-changes-before-send",[&]{live();writeGateHook=[]{++writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==0,"revoked-identity-stops-set-before-send");noFile();});
    run("await-owner-changes-in-get",[&]{live();liveGetHook=[]{++writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==1&&liveGetCalls==1,"get-cannot-upgrade-revoked-set");noFile();});
    run("await-zero-registered-pid",[&]{live();writeRegistered=0;publishWriteIdentity();const auto r=awaited();need(!r.value("applicationConfirmed",true),"original-nonzero-request-pid-rule-retained");noPrivate();noFile();});
    run("await-unreadable-registered-pid",[&]{live();writeRegisteredError=ERROR_ACCESS_DENIED;publishWriteIdentity();const auto r=awaited();need(!r.value("applicationConfirmed",true),"unreadable-registered-pid-cannot-sign-request");noPrivate();noFile();});
    run("await-identity-changes-after-intent",[&]{live();bool changed=false;storeHook=[&](const char*,const json&){if(!changed){changed=true;++writeBirth;publishWriteIdentity();}};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==0,"saved-intent-does-not-authorize-new-process");noFile();});
    run("await-intent-persistence-fails",[&]{live();storeOk=false;const auto r=awaited();need(!r.value("ok",true)&&r.value("reason",std::string{})=="settings-write-failed"&&liveSetCalls==0,"failed-intent-write-stops-application");noFile();});
    run("live-submitted-epoch-change-terminal-save-fails",[&]{live();liveHook=[]{storeOk=false;++writeBirth;publishWriteIdentity();};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==1,"submitted-old-epoch-is-not-signed");need(!prefs["steamMonitor"].value("pending",true),"durable-preconsume-survives-terminal-write-failure");storeOk=true;g_steamSettingsObserver.stop();publishWriteIdentity();steamSettingsQueue("steam-session");flush();need(liveSetCalls==1,"later-session-queue-cannot-replay-consumed-command");noFile();});
    run("preconsume-persistence-fails-before-send",[&]{live();storeHook=[](const char*,const json&){if(storeWrites==1)storeOk=false;};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&liveSetCalls==0,"failed-durable-consumption-never-sends");noFile();});
    run("terminal-cas-preserves-successor-intent",[&]{live();liveHook=[]{prefs["steamMonitor"]={{"pending",true},{"account","42"},{"path",W2U(path)},{"desired",{{"position",5}}},{"reason",""},{"restartRequired",false}};};const auto r=awaited();need(!r.value("applicationConfirmed",true)&&prefs["steamMonitor"]["desired"]["position"]==5&&prefs["steamMonitor"].value("pending",false),"old-completion-cannot-overwrite-new-intent");steamSettingsQueue("steam-session");flush();need(liveSetCalls==1,"replaced disk document cannot supply execution authority");steamMonitorSet({{"position",5}});flush();need(liveSetCalls==2&&client["overlay_fps_counter_corner"]==5,"fresh explicit successor applies exactly once");noFile();});
    run("unknown-account-read-fails-no-directory-fallback",[&]{writePresence=-1;writeAccountError=ERROR_ACCESS_DENIED;publishWriteIdentity();const auto r=steamMonitorSet({{"position",4}},true);need(!r.value("ok",true)&&storeWrites==0&&liveSetCalls==0,"unknown-account-cannot-establish-intent");noPrivate();noFile();});
    run("unknown-missing-account-target-rejects-foreign-file",[&]{writePresence=-1;publishWriteIdentity();sharedConfigForeign=true;const auto r=steamMonitorSet({{"position",4}},true);need(!r.value("ok",true)&&storeWrites==0&&liveSetCalls==0,"directory-fallback-cannot-substitute-another-account");noPrivate();noFile();});
    run("valid-nonzero-registered-pid-may-differ",[&]{live();writeRegistered=888;publishWriteIdentity();const auto r=awaited();need(r.value("applicationConfirmed",false)&&liveSetCalls==1,"no-new-registered-equals-verified-pid-restriction");noPrivate();noFile();});
    run("queue-live-consumes-one-new-public-identity",[&]{live();steamMonitorSet({{"position",4}});need(jobs.size()==1,"one-original-coalescing-work-item");flush();need(liveSetCalls==1&&!prefs["steamMonitor"].value("pending",true),"queued-live-intent-applied-once");noPrivate();noFile();});
    run("queue-user-burst-still-coalesces",[&]{live();steamMonitorSet({{"position",4}});steamMonitorSet({{"opacity",0.7}});need(jobs.size()==1,"two-user-fields-one-existing-queue");flush();need(liveSetCalls==1&&prefs["steamMonitor"]["desired"].size()==2,"burst-preserves-both-desired-fields");noPrivate();noFile();});
    run("queue-unknown-is-never-offline",[&]{writePresence=-1;publishWriteIdentity();steamMonitorSet({{"position",4}});flush();need(liveSetCalls==0&&prefs["steamMonitor"].value("pending",false),"unknown-retains-explicit-deferred-intent");need(presenceReads==0,"unknown-does-not-borrow-offline-write-branch");need(!prefs["steamMonitor"].value("restartRequired",true),"temporary-unknown-does-not-require-restart");noFile();});
    run("queue-zero-live-birth",[&]{live();writeBirth=0;publishWriteIdentity();steamMonitorSet({{"position",4}});flush();need(liveSetCalls==0&&prefs["steamMonitor"].value("pending",false),"unverified-live-process-remains-deferred");noFile();});
    run("queue-zero-live-pid",[&]{live();writePid=0;publishWriteIdentity();steamMonitorSet({{"position",4}});flush();need(liveSetCalls==0&&prefs["steamMonitor"].value("pending",false),"zero-pid-does-not-mutate-or-become-absence");noFile();});
    run("queue-account-replaced",[&]{live();steamMonitorSet({{"position",4}});account="43";path=LR"(R:\memory-only\43\config\localconfig.vdf)";publishWriteIdentity();flush();need(liveSetCalls==0&&prefs["steamMonitor"]["reason"]=="steam-account-changed","queued-old-account-intent-never-migrates");noFile();});
    run("queue-uncertain-set-no-replay",[&]{live();liveMode="live-transport-uncertain";steamMonitorSet({{"position",4}});flush();need(liveSetCalls==1&&!prefs["steamMonitor"].value("pending",true),"unknown-submitted-write-does-not-retry");noFile();});
    run("offline-original-one-backup-one-atomic-write",[&]{steamMonitorSet({{"position",4}});flush();need(writes==1&&backups==1&&liveSetCalls==0,"offline-original-transaction-preserved");need(privateConfigReads==2&&presenceReads==3,"original-all-three-fresh-offline-presence-and-two-target-gates-retained");need(ymcc::steamsettings::read(disk).value("position",0)==4,"offline-durable-readback-matches-intent");});
    run("offline-starts-before-backup",[&]{steamMonitorSet({{"position",4}});presenceHook=[]{running=true;};flush();need(writes==0&&backups==0&&prefs["steamMonitor"].value("pending",false),"fresh-absence-recheck-stops-new-Steam");});
    run("offline-starts-during-backup",[&]{steamMonitorSet({{"position",4}});copyHook=[]{running=true;};flush();need(writes==0&&backups==1&&prefs["steamMonitor"].value("pending",false),"second-fresh-absence-recheck-retained");});
    run("offline-account-changes-during-backup",[&]{steamMonitorSet({{"position",4}});copyHook=[]{account="43";path=LR"(R:\memory-only\43\config\localconfig.vdf)";};flush();need(writes==0&&backups==1&&prefs["steamMonitor"]["reason"]=="steam-account-changed","second-fresh-target-recheck-retained");});
    run("offline-file-changes-during-backup",[&]{steamMonitorSet({{"position",4}});copyHook=[]{disk+="\n// other writer";};flush();need(writes==0&&backups==1&&prefs["steamMonitor"]["reason"]=="localconfig-changed","original-file-preimage-guard-retained");});
    run("missing-public-identity-no-private-fallback",[&]{g_steamSettingsObserver.stop();const auto r=steamMonitorSet({{"position",4}},true);need(!r.value("ok",true)&&storeWrites==0&&liveSetCalls==0,"missing-identity-refuses-before-saving-or-sending");noPrivate();noFile();});
    run("isolated-writer-does-not-discover",[&]{g_aiFanMockSession.isolated=true;const auto r=steamMonitorSet({{"position",4}},true);need(!r.value("ok",true)&&storeWrites==0&&liveSetCalls==0,"original-isolated-session-fence");noPrivate();noFile();});
    g_steamSettingsObserver.stop();if(!GetProcessHandleCount(GetCurrentProcess(),&after))return 3;raw["beforeHandles"]=before;raw["afterHandles"]=after;raw["ok"]=!failed&&before==after;raw["checks"]=checks;
    const auto bytes=raw.dump(2);DWORD count=0;const bool saved=WriteFile(output.h,bytes.data(),static_cast<DWORD>(bytes.size()),&count,nullptr)&&count==bytes.size()&&FlushFileBuffers(output.h);const bool closed=CloseHandle(output.h);output.h=INVALID_HANDLE_VALUE;
    std::cout<<json{{"ok",raw["ok"]},{"cases",raw["caseIds"].size()},{"checks",checks}}.dump()<<'\n';return saved&&closed?(raw["ok"]==true?0:1):3;
}
