#include <iostream>
#include "../native/monitor_hwinfo_manager.h"

using namespace ymcc::hwinfo;

static Json liveInventory(){
    const wchar_t* names[]={L"Global\\HWiNFO_SENS_SM2",L"HWiNFO_SENS_SM2",L"Global\\HWiNFO_SENS_SM",L"HWiNFO_SENS_SM"};
    for(unsigned index=0;index<4;++index){
        Handle mapping(OpenFileMappingW(FILE_MAP_READ,FALSE,names[index]));if(!mapping)continue;
        const auto* view=static_cast<const unsigned char*>(MapViewOfFile(mapping.h,FILE_MAP_READ,0,0,0));if(!view)continue;
        struct Unmap{const void* p;~Unmap(){UnmapViewOfFile(p);}}unmap{view};
        MEMORY_BASIC_INFORMATION info{};if(!VirtualQuery(view,&info,sizeof(info)))continue;
        const auto boundedText=[](const unsigned char* chars,std::size_t size){
            const auto* end=static_cast<const unsigned char*>(std::memchr(chars,0,size));
            std::string text;for(auto p=chars;p!=(end?end:chars+size);++p)text+=*p<128?static_cast<char>(*p):'?';return text;
        };
        for(int attempt=0;attempt<8;++attempt){
            const auto proof=proofFromView(view,info.RegionSize,index,0,clockMs());if(!proof)continue;
            const auto& [map,version,rev,so,ss,sc,ro,rs,rc,known,period]=proof->layout;
            require(ss>=136&&ss<=16384&&sc<=4096&&so<=ro&&ss*sc<=ro-so,"invalid sensor layout");
            const auto u32=[](const unsigned char* row){std::uint32_t n=0;std::memcpy(&n,row,4);return n;};
            Json groups=Json::array();
            for(std::uint64_t i=0;i<sc;++i){const auto* row=view+so+ss*i;groups.push_back({{"id",u32(row)},{"instance",u32(row+4)},
                {"name",boundedText(row+8,128)},{"readings",Json::array()}});}
            for(std::uint64_t i=0;i<rc;++i){const auto* row=view+ro+rs*i;const auto group=u32(row+4);if(group>=sc)continue;
                groups[group]["readings"].push_back(boundedText(row+12,128));}
            if(proofFromView(view,info.RegionSize,index,0,clockMs())==proof)return groups;
        }
    }
    throw Error(7,"live HWiNFO inventory could not be read");
}

struct JournalFixture {
    std::wstring destination=L"C:\\Fixture\\HWiNFO64.INI";
    std::map<std::string,std::string> receipts;
    std::map<std::wstring,SensorState> stateByGroup;
    bool supported=true,failRestore=false;
    unsigned writes=0,reads=0,enumerations=0;
    std::optional<unsigned> failAfter;
    std::function<void(JournalFixture&)> afterPrepare;
    std::function<void(JournalFixture&)> afterSet;
    std::function<void(JournalFixture&,const std::wstring&,SensorState)> beforeSet;
    std::function<void(const SensorPolicy&,bool)> receiptFault;
    bool verified(){return supported;}
    bool enabled(){return true;}
    void stopped(){}
    std::vector<std::wstring> configuredItems(const std::wstring& group){
        ++enumerations;
        std::vector<std::wstring> items;
        for(const auto& [item,state]:stateByGroup)if(item.starts_with(group+L"\\"))items.push_back(item);
        return items;
    }
    SensorState state(const std::wstring& group){++reads;return stateByGroup[group];}
    void set(const std::wstring& group,SensorState value){
        if(failAfter&&writes==*failAfter)throw Error(15,"fixture interrupted policy");
        if(failRestore&&value!=SensorState{true,0})throw Error(8,"fixture restore failure");
        if(beforeSet)beforeSet(*this,group,value);
        ++writes;stateByGroup[group]=value;
        if(afterSet){auto mutate=std::move(afterSet);mutate(*this);}
    }
    std::optional<std::string> read(const std::string& kind){
        auto it=receipts.find(kind);return it==receipts.end()?std::optional<std::string>{}:it->second;
    }
    void write(const std::string& kind,const std::string& value,const std::optional<std::string>& expected){
        require(read(kind)==expected,"unexpected journal predecessor");
        if(receiptFault&&kind==sensorPolicyKey)receiptFault(parseSensorPolicy(value,destination),false);
        receipts[kind]=value;
        if(receiptFault&&kind==sensorPolicyKey)receiptFault(parseSensorPolicy(value,destination),true);
        if(afterPrepare&&kind==sensorPolicyKey&&parseSensorPolicy(value,destination).pending){
            auto mutate=std::move(afterPrepare);
            mutate(*this);
        }
    }
};

// The process/receipt below are inert state, not a live HWiNFO instance.
// Exercise every write boundary in the actual production policy template.
static void checkPolicyWriteBoundaries(bool receiptFault = false){
    struct BoundaryFixture : JournalFixture {
        std::optional<unsigned> faultAfter;
        bool replaceReceipt=false, producerRunning=false, receiptLost=false;
        unsigned unsafeWrites=0;
        static constexpr const char* foreignReceipt(){return "fixture-foreign-policy-receipt";}
        void stopped(){if(producerRunning)throw Error(4,"fixture producer appeared during policy application");}
        void set(const std::wstring& item,SensorState value){
            if(producerRunning||receiptLost)++unsafeWrites;
            JournalFixture::set(item,value);
            if(faultAfter&&writes==*faultAfter){
                if(replaceReceipt){receipts[sensorPolicyKey]=foreignReceipt();receiptLost=true;}
                else producerRunning=true;
            }
        }
    };
    struct Scenario {const char* name;bool b850m,saving,verifiedFallbacks;};
    const Scenario scenarios[]={
        {"generic-on",false,true,false},{"generic-off",false,false,false},
        {"legacy-board-on",true,true,false},{"legacy-board-off",true,false,false},
        {"selective-board-on",true,true,true},{"selective-board-off",true,false,true}
    };
    const std::map<std::wstring,SensorState> required={
        {L"F0000000_0",{true,7}},{L"F0000000_0\\Temp0",{true,9}},
        // AMD Tctl/Tdie and package power, plus PresentMon avg, Low and frame time.
        {L"F0000501_0",{true,1}},{L"F0000501_0\\Temp0",{true,1}},{L"F0000501_0\\Power0",{true,1}},
        {L"F0000FF0_0",{true,1}},{L"F0000FF0_0\\Other0",{true,1}},
        {L"F0000FF0_0\\Other2",{true,1}},{L"F0000FF0_0\\Other10",{true,1}},
        {L"F0000FF0_0\\Other12",{true,1}},{L"F0000FF0_0\\Other20",{true,1}},
        // Presented and Displayed (1% low) aliases, distinct from (1%) above.
        {L"F0000FF0_0\\Other4",{true,1}},{L"F0000FF0_0\\Other14",{true,1}},
        // The field replay identifies the PCIe diagnostic group as E0002000_0.
        {L"E0002000_0",{true,1}},{L"E0002000_0\\FixtureCounter",{true,0}}
    };
    const auto seed=[&](BoundaryFixture& f,const Scenario& scenario){
        f.stateByGroup=required;
        const bool retained=scenario.b850m&&scenario.saving&&scenario.verifiedFallbacks;
        const auto opposite=[&](const std::wstring& item){
            f.stateByGroup[item]={true,policyDisables(item,scenario.saving,retained)?1u:0u};
        };
        for(const auto& group:policySensorGroups(scenario.b850m)){
            opposite(group);
            if(!scenario.saving)opposite(group+L"\\FixtureChild");
        }
        if(retained)checkB850mFallbackPreferences([&](const auto& item){opposite(item);return true;});
    };
    const auto checkRequired=[&](BoundaryFixture& f){
        for(const auto& [item,state]:required)require(f.state(item)==state,"policy touched required temperature/FPS or PCIe diagnostic preferences");
    };
    const auto checkCommitted=[&](BoundaryFixture& f,const Scenario& scenario,bool saving){
        const auto health=commitSensorPolicy(f,scenario.b850m,saving,scenario.verifiedFallbacks);
        if(scenario.b850m&&scenario.verifiedFallbacks)
            require(policySatisfied(f.state(L"F7067010_0\\Temp7"),false),"selective policy disabled CPU Package fallback");
        const auto policy=parseSensorPolicy(*f.read(sensorPolicyKey),f.destination);
        require(health==(saving?"budget-on":"budget-off")&&!policy.pending&&policy.saving==saving&&
            observeSensorSaving(f,scenario.b850m,saving,policy.retainB850mFallbacks)==std::optional{saving},
            "explicit retry did not establish a complete binary policy");
        checkRequired(f);
    };
    unsigned cases=0;
    for(const auto& scenario:scenarios){
        BoundaryFixture reference;seed(reference,scenario);
        checkCommitted(reference,scenario,scenario.saving);
        const auto total=reference.writes;
        require(total>1,"fixture does not span multiple policy writes");
        for(unsigned cut=1;cut<=total;++cut){
            BoundaryFixture f;seed(f,scenario);f.faultAfter=cut;f.replaceReceipt=receiptFault;
            std::string health;
            try{health=commitSensorPolicy(f,scenario.b850m,scenario.saving,scenario.verifiedFallbacks);}
            catch(const Error& e){require(e.code==4||e.code==8,"unexpected write-boundary failure");}
            if(f.writes!=cut||f.unsafeWrites){
                std::cerr<<scenario.name<<" fault="<<(receiptFault?"receipt":"producer")<<" cut="<<cut
                    <<" actualWrites="<<f.writes<<" unsafeWrites="<<f.unsafeWrites<<'\n';
            }
            require(f.writes==cut&&f.unsafeWrites==0,"policy continued mutating after producer/receipt ownership changed");
            require(health!="budget-on"&&health!="budget-off","interrupted policy was reported committed");
            checkRequired(f);
            if(receiptFault)require(f.read(sensorPolicyKey)==std::optional<std::string>{BoundaryFixture::foreignReceipt()},
                "foreign receipt was overwritten by compensation");
            else{
                const auto interrupted=parseSensorPolicy(*f.read(sensorPolicyKey),f.destination);
                require(interrupted.applying&&interrupted.pending,"interrupted apply lost its non-replayable receipt");
            }
            f.faultAfter.reset();f.producerRunning=false;f.receiptLost=false;
            const auto writes=f.writes;
            health.clear();
            try{health=commitSensorPolicy(f,scenario.b850m,{},scenario.verifiedFallbacks);}catch(const std::exception&){}
            require(f.writes==writes&&health!="budget-on"&&health!="budget-off",
                "automatic continuation replayed an interrupted/foreign transaction");
            checkCommitted(f,scenario,false);
            checkCommitted(f,scenario,true);
            ++cases;
        }
    }
    std::cout<<"PASS: policy "<<(receiptFault?"receipt":"producer")<<" boundary sweep cases="<<cases
        <<"; required temperature/FPS and PCIe diagnostic preferences preserved; explicit OFF/ON reconciled\n";
}

static void checkPreferenceChangedDuringWriteGuard(){
    struct WriteGuardFixture : JournalFixture {
        std::wstring item=L"F0000101_0";
        SensorState foreign{true,7};
        unsigned stagedReads=0;
        std::optional<std::string> read(const std::string& kind){
            auto receipt=JournalFixture::read(kind);
            if(kind==sensorPolicyKey&&receipt&&parseSensorPolicy(*receipt,destination).applying&&++stagedReads==1)
                stateByGroup[item]=foreign;
            return receipt;
        }
    };
    for(const bool saving:{false,true}){
        WriteGuardFixture f;
        f.stateByGroup[f.item]={true,saving?1u:0u};
        if(!saving)f.foreign={};
        const auto expected=saving?"unconfirmed-sensor-conflict":"budget-off";
        require(commitSensorPolicy(f,false,saving)==expected&&f.stagedReads>0&&
            f.writes==0&&f.state(f.item)==f.foreign,
            "a preference changed during the write guard was overwritten");
    }
    std::cout<<"PASS: manual preference changes during the write guard survive ON and OFF\n";
}

static void checkB850mFallbackPolicy(){
    JournalFixture f;
    const std::wstring temp(b850mTemperaturePreference), volts(b850mVoltagePreference);
    const std::wstring suppressed(b850mSuppressedPreferences[0]);
    const std::wstring foreign=L"F7067010_0\\Temp99";
    require(commitSensorPolicy(f,true,true)=="budget-on"&&f.state(nuvotonB850mGroup)==SensorState{true,0},
        "existing B850M policy still suppresses the whole group on the legacy image");
    require(commitSensorPolicy(f,true,{})=="budget-on"&&observeSensorSaving(f,true)==true,
        "legacy receipt continues to be recognized");
    f.stateByGroup[temp]={true,0};
    f.stateByGroup[foreign]={true,1};
    require(commitSensorPolicy(f,true,true,true)=="budget-on","selective policy could not replace legacy ON");
    const auto committed=parseSensorPolicy(*f.read(sensorPolicyKey),f.destination);
    require(committed.retainB850mFallbacks&&committed.b850m&&!committed.pending&&f.state(nuvotonB850mGroup)==SensorState{true,1}&&
        f.state(temp)==SensorState{true,1}&&policySatisfied(f.state(volts),false)&&f.state(foreign)==SensorState{true,1},
        "fallback parent and children should be enabled without mutating foreign children");
    bool board=false, fallbacks=false;
    require(cachedSensorPolicy(f,&board,&fallbacks)=="budget-on"&&board&&fallbacks,"selective receipt projection");
    require(observeSensorSaving(f,true,true,true)==true&&observeSensorSaving(f,true,true)!=true,
        "legacy readback must not confirm the selective profile");
    f.stateByGroup[suppressed]={true,1};
    require(observeSensorSaving(f,true,true,true)!=true,"enabled extra child must revoke selective readback");
    require(commitSensorPolicy(f,true,true,true)=="budget-on"&&observeSensorSaving(f,true,true,true)==true,"repair after preference drift");
    require(commitSensorPolicy(f,true,false,true)=="budget-off"&&observeSensorSaving(f,true,false)==false,
        "OFF restores configured child collection under the existing switch contract");

    JournalFixture interrupted;
    const SensorPolicy rollback{true,true,true,{{temp,{true,0}},{suppressed,{true,2}}},false,true,false,true};
    interrupted.receipts[sensorPolicyKey]=encodeSensorPolicy(rollback,interrupted.destination);
    interrupted.stateByGroup[temp]={true,1};
    interrupted.stateByGroup[suppressed]={true,0};
    require(commitSensorPolicy(interrupted,true,{},false)==sensorRollbackPending&&interrupted.writes==0,
        "unsupported image may not apply the selective rollback");
    require(commitSensorPolicy(interrupted,false,{},true)==sensorRollbackPending&&interrupted.writes==0,
        "different board may not apply the selective rollback");
    require(commitSensorPolicy(interrupted,true,{},true)=="unconfirmed-sensor-conflict"&&
        interrupted.state(temp)==SensorState{true,0}&&interrupted.state(suppressed)==SensorState{true,2},
        "selective rollback must restore both enabled and disabled targets");
    auto foreignReceipt=rollback;
    foreignReceipt.before.emplace(foreign,SensorState{true,2});
    bool rejected=false;
    try{(void)parseSensorPolicy(encodeSensorPolicy(foreignReceipt,f.destination),f.destination);}catch(const Error&){rejected=true;}
    require(rejected,"foreign selective child must be rejected from the journal");
    std::cout<<"PASS B850M legacy migration, selective readback, reversal, and rollback\n";
}

static void checkWholePolicyCommit(){
    const std::wstring parent=L"F0000302_0",child=parent+L"\\Residency";
    for(const bool saving:{true,false}){
        JournalFixture f;
        f.stateByGroup[parent]={true,saving?0u:1u};
        f.stateByGroup[L"F0000101_0"]={true,saving?1u:0u};
        f.afterPrepare=[&](JournalFixture& fixture){
            fixture.stateByGroup[saving?parent:child]={true,saving?1u:0u};
        };
        require(commitSensorPolicy(f,false,saving)=="unconfirmed-sensor-conflict",
            saving?"drift in an already-disabled group falsely committed on":"newly disabled child falsely committed off");
        const auto policy=parseSensorPolicy(*f.read(sensorPolicyKey),f.destination);
        require(policy.pending&&policy.conflict,"partial policy was marked committed");
        require(f.writes==0,"a conflict present before the first write partially changed the managed scope");
        const auto writes=f.writes;
        require(commitSensorPolicy(f,false,{})=="unconfirmed-sensor-conflict"&&f.writes==writes,
            "conflict automatically rewrote preferences");
        require(commitSensorPolicy(f,false,saving)==(saving?"budget-on":"budget-off"),
            "explicit retry did not reconcile the full scope");
    }
}

static void checkLatePolicyConflict(){
    JournalFixture f;
    f.stateByGroup[nuvotonB850mGroup]={true,1};
    f.afterPrepare=[](JournalFixture& fixture){fixture.stateByGroup[nuvotonB850mGroup]={true,2};};
    require(commitSensorPolicy(f,true,true)=="unconfirmed-sensor-conflict"&&f.writes==0,
        "a conflicting last group let the explicit toggle partially change the earlier groups");
    require(f.state(nuvotonB850mGroup)==SensorState{true,2},"preflight rewrote a concurrent edit");
}

static void checkPolicyConflictDuringWrite(){
    JournalFixture f;
    const std::wstring parent=L"F0000302_0";
    const std::wstring first=L"F0000101_0";
    f.stateByGroup[first]={true,9};
    f.stateByGroup[parent]={true,0};
    f.afterSet=[&](JournalFixture& fixture){fixture.stateByGroup[parent]={true,1};};
    require(commitSensorPolicy(f,false,true)=="unconfirmed-sensor-conflict"&&f.writes>0,
        "post-write verification did not catch drift during the admitted update");
    require(f.state(parent)==SensorState{true,1},"post-write conflict rewrote a concurrent edit");
    require(f.state(first)==SensorState{true,9},"late conflict left an owned Enabled value half-applied");
}

static void checkPolicyRollbackRecovery(){
    const std::wstring first=L"F0000101_0",second=L"F0000101_1",absent=L"F0000101_10",untouched=L"F0000101_11";
    const std::wstring parent=L"F0000302_0",child=parent+L"\\Residency",newChild=parent+L"\\New";
    const auto policy=[](JournalFixture& f){return parseSensorPolicy(*f.read(sensorPolicyKey),f.destination);};

    {
        JournalFixture f;
        f.stateByGroup[first]={true,0};f.stateByGroup[child]={true,0};
        f.afterSet=[&](JournalFixture& x){x.stateByGroup[newChild]={true,0};};
        require(commitSensorPolicy(f,false,false)=="unconfirmed-sensor-conflict"&&f.writes==4&&
            f.state(first)==SensorState{true,0}&&f.state(child)==SensorState{true,0}&&
            f.state(newChild)==SensorState{true,0},"late off conflict did not restore parent and child, or rewrote a new child");
        require(commitSensorPolicy(f,false,false)=="budget-off"&&observeSensorSaving(f,false)==false,
            "explicit off could not reconcile after rollback");
    }
    {
        JournalFixture f;
        f.stateByGroup[first]={true,9};f.stateByGroup[second]={true,0};
        f.beforeSet=[&](JournalFixture& x,const std::wstring& item,SensorState value){
            if(item==untouched&&value==SensorState{true,0}){
                x.stateByGroup[second]={true,1};
                throw Error(8,"fixture forward write failed");
            }
            if(item==first&&value==SensorState{true,9})throw Error(8,"fixture rollback interrupted");
        };
        require(commitSensorPolicy(f,true,true)==sensorRollbackPending&&policy(f).rollingBack&&
            policy(f).before==std::map<std::wstring,SensorState>{{first,{true,9}},{absent,{}}}&&
            !f.state(absent).exists&&f.state(first)==SensorState{true,0}&&!f.state(untouched).exists,
            "interrupted rollback journal did not retain only the writes it owned in reverse order");
        const auto writes=f.writes;
        require(commitSensorPolicy(f,false,false)==sensorRollbackPending&&f.writes==writes,
            "rollback for another board was applied or replaced");
        f.beforeSet={};
        f.stateByGroup[first]={true,7};
        f.stateByGroup[untouched]={true,0};
        require(commitSensorPolicy(f,true,{})=="unconfirmed-sensor-conflict"&&policy(f).conflict&&f.writes==writes&&
            f.state(first)==SensorState{true,7}&&f.state(second)==SensorState{true,1}&&
            f.state(untouched)==SensorState{true,0},"rollback recovery overwrote an external edit or replayed unapplied intent");
    }
    for(const bool failureAfterWrite:{false,true}){
        JournalFixture f;
        f.stateByGroup[second]={true,0};
        f.afterSet=[&](JournalFixture& x){x.stateByGroup[second]={true,2};};
        f.receiptFault=[&](const SensorPolicy& p,bool after){
            if(p.rollingBack&&after==failureAfterWrite)throw Error(8,"fixture rollback receipt failure");
        };
        require(commitSensorPolicy(f,false,true)=="unconfirmed-sensor-conflict"&&policy(f).conflict&&
            !f.state(first).exists&&f.state(second)==SensorState{true,2},
            "rollback failed to settle an absent preimage after ambiguous receipt write");
    }
    {
        JournalFixture f;
        f.stateByGroup[second]={true,0};
        f.afterSet=[&](JournalFixture& x){x.stateByGroup[second]={true,2};x.failRestore=true;};
        f.receiptFault=[](const SensorPolicy& p,bool after){
            if(p.rollingBack&&!after)throw Error(8,"fixture rollback receipt unavailable");
        };
        require(commitSensorPolicy(f,false,true)==sensorRollbackPending&&policy(f).applying,
            "double failure did not leave a non-replayable receipt");
        const auto writes=f.writes,reads=f.reads;
        f.failRestore=false;f.receiptFault={};f.stateByGroup[second]={true,0};
        require(commitSensorPolicy(f,false,{})==sensorApplyInterrupted&&cachedSensorPolicy(f)==sensorApplyInterrupted&&
            f.writes==writes&&f.reads==reads,"unrecorded rollback auto-replayed forward writes after the original conflict disappeared");
        require(commitSensorPolicy(f,false,false)=="budget-off"&&observeSensorSaving(f,false)==false,
            "explicit off could not repair interrupted preferences");
    }
    {
        JournalFixture f;
        f.stateByGroup[second]={true,0};
        f.afterSet=[&](JournalFixture& x){x.stateByGroup[second]={true,2};};
        f.receiptFault=[&](const SensorPolicy& p,bool after){
            if(p.rollingBack&&!after){f.receipts[sensorPolicyKey]="foreign-receipt";throw Error(8,"fixture owner changed");}
        };
        require(commitSensorPolicy(f,false,true)==sensorRollbackPending&&f.writes>0&&
            f.state(first)==SensorState{true,0}&&f.read(sensorPolicyKey)==std::optional<std::string>{"foreign-receipt"},
            "rollback overwrote settings after losing receipt ownership");
    }
    {
        JournalFixture f;
        f.receiptFault=[](const SensorPolicy& p,bool after){
            if(!p.pending&&after)throw Error(8,"fixture committed receipt verification failed");
        };
        bool failed=false;
        try{(void)commitSensorPolicy(f,false,true);}catch(const Error& e){failed=e.code==8;}
        const auto writes=f.writes;
        require(failed&&commitSensorPolicy(f,false,{})=="budget-on"&&f.writes==writes&&observeSensorSaving(f,false)==true,
            "ambiguous final receipt caused a rollback of committed settings");
    }
}

static void checkPreferenceReadback(){
    JournalFixture f;
    const std::wstring parent=L"F0000302_0",item=parent+L"\\Residency";
    const auto noWrites=[&]{require(!f.writes&&f.receipts.empty(),"preference readback changed settings");};
    const auto groups=policySensorGroups(false);
    f.stateByGroup[nuvotonB850mGroup]={true,0};
    f.stateByGroup[L"F0000FF0_0"]={true,0};
    require(observeSensorSaving(f,false,false)==false&&f.reads==groups.size()&&f.enumerations==groups.size(),
        "missing default enabled values or groups outside the board scope changed off");
    require(!observeSensorSaving(f,true,false).has_value(),"B850M Nuvoton parent drift did not contradict off");
    f.stateByGroup[item]={true,0};
    require(!observeSensorSaving(f,false,false).has_value()&&!observeSensorSaving(f,false).has_value(),
        "disabled child was not detected by off readback and by explicit probe");
    f.stateByGroup[item]={true,2};
    require(observeSensorSaving(f,false,false)==false,"nonzero custom enabled value was treated as disabled");
    for(const auto& group:groups)f.stateByGroup[group]={true,0};
    const auto enums=f.enumerations;
    require(observeSensorSaving(f,false,true)==true&&observeSensorSaving(f,false)==true&&f.enumerations==enums,
        "confirmed on unnecessarily enumerated child items");
    f.stateByGroup[parent]={true,1};
    require(!observeSensorSaving(f,false,true).has_value()&&!observeSensorSaving(f,false).has_value()&&f.enumerations==enums,
        "mixed parent state was confirmed or enumerated children");
    noWrites();
    JournalFixture bounded;
    for(std::size_t i=0;i<sensorPolicyItemLimit-groups.size();++i)
        bounded.stateByGroup[parent+L"\\I"+std::to_wstring(i)]={true,1};
    require(observeSensorSaving(bounded,false,false)==false,"exact preference read budget was rejected");
    bounded.stateByGroup[parent+L"\\Overflow"]={true,1};
    bool rejected=false;
    try{(void)observeSensorSaving(bounded,false,false);}catch(const Error&){rejected=true;}
    require(rejected&&!bounded.writes&&bounded.receipts.empty(),"over-budget off readback was confirmed or mutated");
}

static void checkPolicyReceiptReadback(){
    struct ReadbackFixture : JournalFixture {
        std::optional<std::string> receiptOnPreferenceRead;
        unsigned receiptReads=0;
        std::optional<std::string> read(const std::string& kind){
            if(kind==sensorPolicyKey)++receiptReads;
            return JournalFixture::read(kind);
        }
        SensorState state(const std::wstring& item){
            if(receiptOnPreferenceRead){
                receipts[sensorPolicyKey]=std::move(*receiptOnPreferenceRead);
                receiptOnPreferenceRead.reset();
            }
            return JournalFixture::state(item);
        }
    };
    for(const bool saving:{false,true}){
        ReadbackFixture f;
        for(const auto& group:policySensorGroups(false))f.stateByGroup[group]={true,saving?0u:1u};
        std::optional<std::string> receipt;
        const auto matches = [&] {
            return sensorSavingPreferencesMatch(f, false, saving, false, []{return false;}) &&
                f.read(sensorPolicyKey) == receipt;
        };
        require(cachedSensorPolicy(f,nullptr,nullptr,&receipt)=="budget-unconfigured"&&!receipt&&matches(),
            "stable unmanaged preferences were not readable");
        f.receiptOnPreferenceRead=encodeSensorPolicy(SensorPolicy{saving,false,true},f.destination);
        require(!matches()&&cachedSensorPolicy(f)=="unconfirmed-prior-debt",
            "a new prepared receipt during preference readback did not invalidate the probe");
        f.receipts[sensorPolicyKey]=encodeSensorPolicy(SensorPolicy{saving,false,false},f.destination);
        require(cachedSensorPolicy(f,nullptr,nullptr,&receipt)==(saving?"budget-on":"budget-off")&&receipt,
            "committed receipt bytes were not captured");
        const auto reads=f.receiptReads;
        require(matches()&&f.receiptReads==reads+1,"stable committed receipt did not qualify with one final file read");
        f.receiptOnPreferenceRead=*receipt+" ";
        require(!matches()&&!f.receiptOnPreferenceRead&&
            cachedSensorPolicy(f)==(saving?"budget-on":"budget-off"),
            "a same-policy byte change during preference readback did not invalidate the probe");
        f.receipts.clear();
        require(!matches(),"removing a committed receipt did not invalidate readback");
        require(!f.writes,"receipt readback changed sensor preferences");
    }
    std::cout<<"PASS: stable policy receipt readback for ON and OFF, including initial absence and late changes\n";
}

static void checkCommittedPolicyReadback(){
    JournalFixture f;
    for(const auto& group:policySensorGroups(false))f.stateByGroup[group]={true,0};
    require(confirmCommittedSensorPolicy(f,false,"budget-on",[]{return false;})=="budget-on",
        "healthy reuse did not confirm committed saving-on preferences");
    const auto drift=policySensorGroups(false).front();
    f.stateByGroup[drift]={true,1};
    require(confirmCommittedSensorPolicy(f,false,"budget-on",[]{return false;})=="unconfirmed-sensor-preference-drift",
        "healthy reuse trusted cached saving-on after preference drift");
    require(confirmCommittedSensorPolicy(f,false,"budget-on",[]{return true;})=="unconfirmed-sensor-preference-drift",
        "healthy reuse trusted committed policy after board scope changed");
    for(const auto& group:policySensorGroups(false))f.stateByGroup[group]={true,1};
    require(confirmCommittedSensorPolicy(f,false,"budget-off",[]{return false;})=="budget-off",
        "healthy reuse did not confirm committed saving-off preferences");
    f.stateByGroup[policySensorGroups(false).front()]={true,0};
    require(confirmCommittedSensorPolicy(f,false,"budget-off",[]{return false;})=="unconfirmed-sensor-preference-drift",
        "healthy reuse trusted cached saving-off after preference drift" );
    require(confirmCommittedSensorPolicy(f,false,"unconfirmed-prior-debt",[]{return false;})=="unconfirmed-prior-debt",
        "healthy reuse changed unresolved journal state");
}
static void checkPollPlans(){
    Operations ops(LR"(C:\Fixture\PowerControl)");
    Request recover;
    recover.recoverOnly=true;
    Request on;
    on.restart=true;
    on.sensorSaving=true;
    Request off=on;
    off.sensorSaving=false;
    Request legacy;
    legacy.restart=true;
    legacy.period=2000;
    const auto planned=[&](const Request& request,const std::optional<std::string>& input){return decodeIni(ops.planned(request,input));};
    const auto check=[&](const char* input,PollIntervals expected,const char* detail){
        for(const auto* request:{&recover,&on,&off})require(readPollIntervals(planned(*request,std::string(input)))==expected,detail);
    };
    const std::string partialFast="[Settings]\r\n  sEnSoRiNtErVaL = +500 \r\nSmartScanRate=1000\r\nEcScanRate=500\r\n[Custom]\r\nOther=kept\r\n";
    check(partialFast.c_str(),{500,1000,500},"partial fast must not become slow on recovery or a saving toggle");
    check("[Settings]\nSensorInterval=1000\nSmartScanRate=1000\nEcScanRate=5000\n",{1000,1000,5000},"partial medium must keep valid SMART and EC values");
    check("[Settings]\nSensorInterval=1800\nSmartScanRate=2500\nEcScanRate=4000\n",{1800,2500,4000},"custom values within the supported band must survive");
    check("[Settings]\nSensorInterval=500\nSmartScanRate=bad\n",{500,5000,5000},"repair only missing or invalid scan intervals");
    check("[Settings]\nSensorInterval=4000\nSmartScanRate=1000\nEcScanRate=500\n",{3000,1000,500},"retain the global freshness ceiling without overwriting valid side intervals");
    check("[Settings]\nSensorInterval=750\nSmartScanRate=499\nEcScanRate=5001\n",{3000,5000,5000},"do not expand the supported polling bounds");
    const auto unchanged=planned(on,partialFast);
    require(!identifyPollPreset(readPollIntervals(unchanged)),"preservation must not claim a partial profile is a preset");
    require(unchanged.text.find(L"  sEnSoRiNtErVaL = +500 \r\n")!=std::wstring::npos&&
        unchanged.text.find(L"[Custom]\r\nOther=kept\r\n")!=std::wstring::npos,"valid existing lines and unrelated preferences stay intact");
    require(readPollIntervals(planned(legacy,partialFast))==PollIntervals{2000,1000,500},"legacy scalar changes only the global interval");
    for(const auto preset:{PollPreset::Fast,PollPreset::Medium,PollPreset::Slow}){
        Request selected;
        selected.restart=true;
        selected.preset=preset;
        normalizeSettingsRequest(selected);
        require(readPollIntervals(planned(selected,partialFast))==pollIntervals(preset),"explicit selection writes all three polling values");
    }
    require(readPollIntervals(planned(recover,{}))==pollIntervals(PollPreset::Slow),"first configuration uses the slow defaults");
}

static void checkMonitorInputSettings(){
    const std::string settings="[Settings]\r\nSensorsSM=1\r\nPresentMon=0\r\nSensorAveragingInterval=0";
    const auto check=[](const std::string& value){return monitorInputSettingsMatch(decodeIni(value));};
    require(!check("[Settings]\r\nSensorsSM=1\r\nPresentMon=1\r\nSensorAveragingInterval=0"),"duplicate HW frame producer accepted");
    require(check(settings)&&monitorInputSettingsMatch(managedIni()),"canonical monitoring inputs rejected");
    require(check("[sEtTiNgS]\n sensorssm = +1\n PRESENTMON = 0\n sensoraveraginginterval = 0  "),"equivalent monitoring inputs rejected");
    require(!check("[Settings]\r\nSensorsSM=1\r\nSensorAveragingInterval=0"),"missing PresentMon confirmed");
    require(!check("[Settings]\r\nSensorsSM=1\r\nPresentMon=0"),"implicit averaging configuration confirmed");
    require(!check("[Settings]\r\nSensorsSM=0\r\nPresentMon=0\r\nSensorAveragingInterval=0"),"disabled shared memory confirmed");
    require(!check("[Other]\r\nSensorsSM=1\r\nPresentMon=0\r\nSensorAveragingInterval=0"),"foreign section confirmed");
    require(!check("[Settings]\r\nSensorsSM=1\r\nPresentMon=0\r\nSensorAveragingInterval=1"),"contradicting monitoring inputs confirmed");
}

static void checkSavingReceipt(){
    for(const auto* policy:{"budget-on","budget-off"}){
        Result result{15,false,0,"interrupted",{}};
        result.sensorPolicy=policy;
        require(asJson(result).at("confirmedSensorSaving").is_null(),"interrupted policy reported as confirmed");
        result.code=0;
        require(asJson(result).at("confirmedSensorSaving").is_null(),"policy confirmed before producer ready");
        result.dataReady=true;
        require(asJson(result).at("confirmedSensorSaving").is_null(),"live data alone confirmed a cached policy");
        result.code=16;
        require(asJson(result).at("confirmedSensorSaving").is_null(),"live data hid a configuration failure");
    }
}
static void checkPresetFinalReadback(){
    for(const auto preset:{PollPreset::Fast,PollPreset::Medium,PollPreset::Slow}){
        Request apply;apply.restart=true;apply.preset=preset;
        normalizeSettingsRequest(apply);
        for(const auto* detail:{"continuing-producer-confirmed","preset-already-active","elevated-parent-producer-confirmed"}){
            Result initial{0,false,0,detail,{}};initial.dataReady=true;
            Json status={{"preset",pollPresetName(preset)},{"globalMs",apply.period},{"runtimePeriodMs",apply.period},{"monitorInputsConfirmed",true}};
            const auto finish=[&]{return asJson(confirmSettingsReadback(apply,initial,[&](const auto&){return status;}));};
            auto wire=finish();
            require(wire["configurationConfirmed"]==true&&wire["dataReady"]==true,"matching final preset was not confirmed");
            status["monitorInputsConfirmed"]=false;
            wire=finish();
            require(wire["code"]==16&&wire["configurationConfirmed"]==false&&wire["dataReady"]==true,
                "managed polling change confirmed after a monitored INI input disappeared");
            status["monitorInputsConfirmed"]=true;
            status["runtimePeriodMs"]=apply.period==500?1000:500;
            wire=finish();
            require(wire["code"]==16&&wire["configurationConfirmed"]==false&&wire["dataReady"]==true,
                "preset falsely confirmed after final runtime period changed");
            status["runtimePeriodMs"]=0;
            wire=finish();
            require(wire["code"]==16&&wire["configurationConfirmed"]==false&&wire["dataReady"]==false,
                "preset falsely confirmed after the final producer was lost");
            status["runtimePeriodMs"]=apply.period;status["preset"]="custom";
            wire=finish();
            require(wire["code"]==16&&wire["configurationConfirmed"]==false&&wire["dataReady"]==true,
                "preset accepted final INI drift");
        }
    }
}

static void checkHeldProducerFinalReadback(){
    Request request;request.preset=PollPreset::Slow;
    const Json state={{"preset","slow"},{"globalMs",3000},{"runtimePeriodMs",3000},
        {"sensorSaving",true},{"sensorSavingAvailable",true},{"sensorCheckNeeded",false},
        {"sensorPolicy","budget-on"},{"monitorInputsConfirmed",true}};
    for(const auto* detail:{"already-healthy","continuing-producer-confirmed","preset-already-active","sensor-saving-already-active"}){
        Result initial{0,false,0,detail,"budget-on"};initial.dataReady=true;
        for(unsigned stage=0;stage<6;++stage){
            bool live=stage!=0,retired=false;
            unsigned reads=0;
            const auto before=confirmHeldProducerReadback(initial,[&]{return live;},[&](Result value){
                return confirmSettingsReadback(request,std::move(value),[&](const auto&){
                    ++reads;
                    if(stage==1||stage==3||stage==4)live=false;
                    if(stage==3)retired=true;
                    auto readback=state;
                    if(stage>=4)readback["runtimePeriodMs"]=0;
                    return readback;
                },[&]{return retired;});
            });
            if(stage==2){
                require(before.code==0&&before.dataReady&&before.sensorPolicy=="budget-on"&&reads==1,
                    "the same live producer failed final readback");
            }else if(stage==5){
                require(before.code==16&&!before.dataReady&&reads==1,
                    "a live producer with unavailable publication was reported as exited");
            }else if(stage==3){
                require(before.code==15&&!before.dataReady&&reads==1,
                    "producer exit overwrote the final power revocation");
            }else {
                require(before.code==6&&!before.dataReady&&before.sensorPolicy=="unconfirmed-sensor-producer"&&reads==(stage!=0),
                    "a successor with matching settings completed the original producer's operation");
            }
        }
    }
}

static void checkUnmanagedMonitorReadback(const Ini& original,const Ini& drifted){
    require(monitorInputSettingsMatch(original)&&!monitorInputSettingsMatch(drifted),
        "fixture must represent confirmed and missing monitor inputs");
    Request recovery;recovery.restart=true;recovery.recoverOnly=true;
    const auto status=[](const Ini& ini){
        return Json{{"runtimePeriodMs",3000},{"monitorInputsConfirmed",monitorInputSettingsMatch(ini)}};
    };
    struct Writer {
        bool held=false;
        bool acquire(DWORD){held=true;return true;}
        void release(){held=false;}
    } writer;
    for(const auto* detail:{"already-healthy","continuing-producer-confirmed","elevated-parent-producer-confirmed"}){
        Result initial{0,false,0,detail,"budget-unconfigured"};initial.dataReady=true;
        const auto read=[&](const Ini& ini){
            const auto readStatus=[&](const auto&){return status(ini);};
            if(std::string_view(detail)=="elevated-parent-producer-confirmed"){
                return confirmElevatedSettings(writer,recovery,initial,[&](const auto& path){
                    require(writer.held,"unmanaged elevated readback escaped its writer mutex");
                    return readStatus(path);
                },{});
            }
            return confirmSettingsReadback(recovery,initial,readStatus);
        };
        const auto good=read(original);
        require(good.code==0&&good.dataReady&&!writer.held,"healthy unmanaged publication failed input confirmation");
        const auto bad=read(drifted);
        require(bad.code==16&&bad.dataReady&&asJson(bad)["configurationConfirmed"]==false&&!writer.held,
            "readable unmanaged publication concealed missing monitor inputs");
        const auto repaired=read(decodeIni(mergeIni(managedIni(),drifted)));
        require(repaired.code==0&&repaired.dataReady&&!writer.held,"restored unmanaged monitor inputs were not confirmed");
    }
    Result readable{0,false,0,"already-healthy","budget-on"};readable.dataReady=true;
    Operations binding(L"");
    const auto unbound=binding.confirmSettings(recovery,std::move(readable));
    require(unbound.code==16&&!unbound.dataReady&&unbound.sensorPolicy=="unconfirmed-sensor-producer",
        "an unbound healthy publication borrowed another producer's identity");
}

static void checkSavingFinalReadback(){
    checkSavingReceipt();
    for(const bool saving:{true,false}){
        const auto* committed=saving?"budget-on":"budget-off";
        Request recovery;recovery.restart=true;recovery.recoverOnly=true;
        Result initial{0,false,0,"continuing-producer-confirmed",committed};initial.dataReady=true;
        const Json confirmed={{"sensorSaving",saving},{"sensorPolicy",committed},{"sensorSavingAvailable",true},
            {"sensorCheckNeeded",false},{"globalMs",3000},{"runtimePeriodMs",3000},{"monitorInputsConfirmed",true}};
        auto status=confirmed;
        struct Parent {
            unsigned polls=0,reads=0;
            bool live=true,loseAfterFirst=false,busy=false,held=false;
            bool interrupted(){return false;}
            bool beginParentProof(){return true;}
            bool stillLive(){return live;}
            bool current(){return live;}
            std::optional<Proof> proof(unsigned){return Proof{++polls,{}};}
            bool wait(unsigned){if(loseAfterFirst)live=false;return true;}
            bool acquire(DWORD){held=!busy;return held;}
            void release(){held=false;}
        };
        const auto checkElevatedSaving=[&](bool live,bool busy,bool matching){
            Parent parent;parent.loseAfterFirst=!live;parent.busy=busy;
            auto produced=confirmElevatedProducer(parent,0,saving?elevatedBudgetOnCode:elevatedBudgetOffCode);
            require(parent.polls==(live?2u:1u),"unexpected number of parent publications");
            require(asJson(produced).at("confirmedSensorSaving").is_null(),"child exit certified saving before parent readback");
            const auto final=confirmElevatedSettings(parent,recovery,produced,[&](const auto&){
                require(parent.held,"parent verified saving without the writer lock");
                ++parent.reads;
                auto observed=confirmed;
                observed["sensorSaving"]=matching?saving:!saving;
                return observed;
            },{});
            require(!parent.held&&parent.reads==unsigned(live&&!busy),"parent read or lock lifetime mismatch");
            const auto wire=asJson(final);
            const bool success=live&&!busy&&matching;
            require(wire.at("configurationConfirmed")==success&&wire.at("dataReady")==live&&
                wire.at("confirmedSensorSaving")== (success?Json(saving):Json(nullptr)),
                "elevated saving confirmation disagrees with parent proof");
        };
        checkElevatedSaving(true,false,true);
        checkElevatedSaving(false,false,true);
        checkElevatedSaving(true,true,true);
        checkElevatedSaving(true,false,false);
        unsigned reads=0;
        auto read=[&](const auto&){++reads;return status;};
        const auto finish=[&](const auto& request){return asJson(confirmSettingsReadback(request,initial,read));};
        const auto reject=[&](const auto& request,const char* policy,bool dataReady,const char* message){
            const auto wire=finish(request);
            require(wire["code"]==16&&wire["configurationConfirmed"]==false&&wire["dataReady"]==dataReady&&
                wire["sensorPolicy"]==policy,message);
        };
        status["sensorPolicy"]=saving?"unconfirmed-sensor-publishing":"unconfirmed-sensor-preference-drift";
        status["sensorSaving"]=nullptr;status["sensorCheckNeeded"]=true;
        reject(recovery,saving?"unconfirmed-sensor-publishing":"unconfirmed-sensor-preference-drift",true,
            "recovery reported the cached ON/OFF despite a contradictory live readback");
        status=confirmed;
        const auto before=reads;
        const auto proven=confirmSettingsReadback(recovery,initial,read);
        const auto receipt=asJson(proven);
        require(receipt.at("confirmedSensorSaving")==saving&&receipt["configurationConfirmed"]==true&&reads==before+1,"recovery must confirm the committed policy exactly once");
        status.erase("monitorInputsConfirmed");
        const auto lost=confirmSettingsReadback(recovery,proven,read);
        require(!lost.confirmedSensorSaving.has_value()&&asJson(lost).at("confirmedSensorSaving").is_null(),
            "failed readback retained the previous saving proof");
        reject(recovery,"unconfirmed-monitor-inputs",true,"managed recovery ignored missing monitoring configuration evidence");
        status=confirmed;status["monitorInputsConfirmed"]="true";
        reject(recovery,"unconfirmed-monitor-inputs",true,"managed recovery accepted malformed monitoring configuration evidence");
        status=confirmed;
        status["sensorSavingAvailable"]=false;
        reject(recovery,"unconfirmed-sensor-readback",true,"an unsupported image confirmed the cached policy");
        status=confirmed;status["sensorCheckNeeded"]=true;
        reject(recovery,"unconfirmed-sensor-readback",true,"an unresolved status confirmed a boolean");
        status=confirmed;status["runtimePeriodMs"]=500;
        reject(recovery,"unconfirmed-sensor-period",true,"a mismatched period confirmed the cached policy");
        status=confirmed;status["sensorPolicy"]="unconfirmed-sensor-producer";status["runtimePeriodMs"]=0;
        reject(recovery,"unconfirmed-sensor-producer",false,"a lost producer confirmed the cached policy or retained data readiness");
        status=confirmed;
        Request apply;apply.sensorSaving=saving;
        Result elevated{0,false,0,"elevated-parent-producer-confirmed",{}};elevated.dataReady=true;
        require(confirmSettingsReadback(apply,elevated,read).sensorPolicy==committed,
            "elevated explicit reply did not publish the proven policy");
        status["sensorSaving"]=!saving;
        reject(apply,"unconfirmed-sensor-readback",true,"explicit apply echoed its earlier commit when final state disagreed");
        status=confirmed;
        bool retired=false;
        const auto revoked=confirmSettingsReadback(recovery,initial,[&](const auto& path){
            retired=true;
            return read(path);
        },[&]{return retired;});
        require(revoked.code==15&&!revoked.dataReady&&asJson(revoked)["configurationConfirmed"]==false&&
            std::string_view(revoked.interruptedAt?revoked.interruptedAt:"")=="settings-readback",
            "retirement within the status read confirmed obsolete data or configuration");
        const auto noRead=reads;
        initial.code=15;
        require(finish(recovery)["configurationConfirmed"]==false&&reads==noRead,"a previously revoked operation started another status read");
        initial.code=0;initial.sensorPolicy="legacy-budget-off";
        const auto legacy=finish(recovery);
        require(legacy["configurationConfirmed"]==true&&legacy["sensorPolicy"]=="legacy-budget-off"&&reads==noRead+1,
            "an old restore receipt was treated as the whole-scope switch or bypassed monitor input confirmation");
    }
}

static void checkAutomaticStopWait(){
    using Stop=ProducerStopResult;
    struct Case {
        bool automatic,pending;
        unsigned exitAt,cancelAt,failAt;
        Stop expected;
        unsigned expectedTime,pendingQueries;
    };
    constexpr unsigned never=60000;
    const Case cases[]={
        {true,true,9750,never,never,Stop::Exited,9750,0},
        {true,true,10500,never,never,Stop::Exited,10500,1},
        {true,true,25000,never,never,Stop::Exited,25000,1},
        {true,true,never,never,never,Stop::Pending,25000,2},
        {true,false,never,never,never,Stop::Unconfirmed,10000,1},
        {true,true,never,3000,never,Stop::Cancelled,3000,0},
        {true,true,never,12000,never,Stop::Cancelled,12000,1},
        {true,true,12000,12000,never,Stop::Cancelled,12000,1},
        {true,true,never,never,5000,Stop::Unconfirmed,5000,0},
        {false,true,10500,never,never,Stop::Pending,10000,1},
        {false,false,never,never,never,Stop::Unconfirmed,10000,1},
    };
    for(const auto& scenario:cases){
        unsigned now=0,queries=0;
        const auto result=waitForProducerStop(0,scenario.automatic,[&]{return now;},[&](DWORD ms)->DWORD{
            require(!scenario.automatic||ms<=250,"automatic stop lost its cancellation cadence");
            now=(std::min)(now+static_cast<unsigned>(ms),(std::min)(scenario.exitAt,scenario.failAt));
            if(now>=scenario.failAt)return WAIT_FAILED;
            return now>=scenario.exitAt?WAIT_OBJECT_0:WAIT_TIMEOUT;
        },[&]{++queries;return scenario.pending;},[&]{return now>=scenario.cancelAt;});
        require(result==scenario.expected&&now==scenario.expectedTime&&queries==scenario.pendingQueries,
            "producer stop returned early, ignored cancellation or exceeded its wait budget");
    }
}

static void checkPresetReconciliation(){
    Proof first{10,{0,2,1,48,392,13,5200,460,431,1,3000}}, next=first;
    ++next.poll;
    struct Scenario{
        std::vector<std::optional<Proof>> proofs;
        size_t position=0;
        bool same=true,live=true,active=true;
        unsigned waits=0;
        bool run(){return matchingPresetContinues(3000,[&](unsigned period){
            require(period==3000,"no-op bypassed the selected runtime period");
            return proofs[(std::min)(position++,proofs.size()-1)];
        },[&]{return live;},[&](unsigned ms){++waits;return ms==1000&&active;},[&]{return same;});}
    };
    Scenario accepted{{first,first,next}};
    require(accepted.run()&&accepted.waits==2,"already active preset did not require real advancement");
    Scenario frozen{{first}};
    require(!frozen.run()&&frozen.waits==4,"unchanged publication must not skip recovery");
    Scenario missing{{std::nullopt}};
    require(!missing.run()&&missing.waits==0,"runtime mismatch did not fall back immediately");
    Proof resized=next;
    ++resized.layout[8];
    Proof advancing=resized;
    ++advancing.poll;
    Scenario stableAfterResize{{first,resized,resized,advancing}};
    require(stableAfterResize.run()&&stableAfterResize.waits==3,
        "same live publisher with a stable new reading count should not restart");
    auto slowAfterResize=resized;
    slowAfterResize.poll=first.poll+6;
    auto slowResize=resized;
    slowResize.poll=first.poll+3;
    Scenario lateResize{{first,first,first,slowResize,slowResize,slowResize,slowAfterResize}};
    require(lateResize.run()&&lateResize.waits==6,
        "a slow producer with one advancing reading count transition was restarted before the next publication");
    Scenario lateStall{{first,first,first,slowResize}};
    require(!lateStall.run()&&lateStall.waits==7,
        "a late reading count transition must have one bounded publication allowance");
    auto sameStampResize=slowResize;
    sameStampResize.poll=first.poll;
    Scenario unchangedStamp{{first,first,first,sameStampResize}};
    require(!unchangedStamp.run()&&unchangedStamp.waits==4,
        "a reading count correction without an advancing timestamp must not extend the wait");
    auto secondResize=slowAfterResize;
    ++secondResize.layout[8];
    Scenario twoLateResizes{{first,first,first,slowResize,slowResize,secondResize,slowAfterResize}};
    require(!twoLateResizes.run()&&twoLateResizes.waits==5,
        "a second count transition during the extension must not keep a stalled reconciliation open");
    Scenario lateChangedSettings{{first,first,first,slowResize,slowResize,slowResize,slowAfterResize},0,false};
    require(!lateChangedSettings.run()&&lateChangedSettings.waits==6,
        "the delayed proof must still check the live configuration");
    for(unsigned requested:{0u,3000u}){
        const std::array probes{first,first,first,slowResize,slowResize,slowResize,slowAfterResize};
        unsigned read=0,waits=0;
        const bool reused=matchingConfiguredPeriodContinues(requested,3000,[&](unsigned expected){
            require(expected==requested,"rediscovered polling interval escaped its request mode");
            return std::optional{probes.at(read++)};
        },[]{return true;},[&](unsigned ms){++waits;return ms==1000;},[]{return true;});
        require(reused&&waits==6,"a repeated slow preset or saving-on request restarted a continuing producer");
    }
    Scenario stalledAfterResize{{first,resized}};
    require(!stalledAfterResize.run()&&stalledAfterResize.waits==4,
        "changing the reading count without a later publication must not confirm reuse");
    Proof unstable=advancing;
    unstable.layout[8]=first.layout[8];
    Proof third=unstable;
    ++third.poll;
    ++third.layout[8];
    Scenario oscillating{{first,resized,unstable,third}};
    require(!oscillating.run()&&oscillating.waits==4,
        "repeated layout changes must not confirm reuse or extend the existing wait");
    Proof shifted=advancing;
    ++shifted.layout[6];
    require(!Scenario{{first,resized,shifted,advancing}}.run(),
        "a reading count transition must not permit a moved reading region");
    require(!Scenario{{next,resized,first,advancing}}.run(),
        "a backwards publication after a reading count transition must retire reuse");
    require(!Scenario{{first,resized,advancing},0,false}.run(),
        "re-anchoring the reading count must still confirm the settings at completion");
    Proof foreign=next;foreign.layout[0]=1;
    require(!Scenario{{first,foreign}}.run(),"a replacement mapping was mistaken for continuing production");
    require(!Scenario{{next,first}}.run(),"a backwards timestamp was mistaken for continuing production");
    require(!Scenario{{first,next},0,false}.run(),"concurrent config change was ignored");
    require(!Scenario{{first,next},0,true,false}.run(),"dead producer was mistaken for continuing production");
    bool cancelled=false;
    try{(void)Scenario{{first,next},0,true,true,false}.run();}catch(const Error& e){cancelled=e.code==15;}
    require(cancelled,"cancelled preset confirmation proceeded to restart");

    const auto checkSavedPeriod=[&](unsigned configured,Proof start,Proof finish,bool accepted,unsigned expectedWaits){
        unsigned reads=0,waits=0,confirmed=0;
        const bool reused=matchingConfiguredPeriodContinues(0,configured,[&](unsigned requested){
            require(requested==0,"saving sent a custom rate down the explicit polling control path");
            return std::optional{reads++?finish:start};
        },[]{return true;},[&](unsigned){++waits;return true;},[&]{++confirmed;return true;});
        require(reused==accepted&&waits==expectedWaits&&confirmed==static_cast<unsigned>(accepted),
            "saving accepted mismatched, missing or unsupported running period, or rejected an exact one");
    };
    checkSavedPeriod(3000,first,next,true,1);
    auto fastStart=first,fastEnd=next;
    fastStart.layout.back()=fastEnd.layout.back()=500;
    checkSavedPeriod(3000,fastStart,fastEnd,false,0);
    checkSavedPeriod(3000,first,fastEnd,false,1);
    fastStart.layout.back()=fastEnd.layout.back()=1777;
    checkSavedPeriod(1777,fastStart,fastEnd,true,1);
    fastStart.layout.back()=fastEnd.layout.back()=0;
    checkSavedPeriod(0,fastStart,fastEnd,false,0);
    fastStart.layout.back()=fastEnd.layout.back()=60000;
    checkSavedPeriod(60000,fastStart,fastEnd,false,0);

    struct Port {
        bool reuse=true,cancel=false,cancelAfterProbe=false,ready=true,cancelAfterPrepare=false,cancelAfterPolicy=false;
        unsigned probes=0,savingProbes=0,prepares=0,mutations=0,proofs=0,policyChecks=0;
        unsigned writeAccessChecks=0;
        bool denyWriteAccess=false,cancelDuringWriteAccess=false;
        bool configSharingFailure=false,resumeProducer=false,resumeThrows=false;
        unsigned stoppedConfigRecoveryChecks=0;
        DWORD recoveryWin32=ERROR_SUCCESS;
        std::string policyHealth="budget-unmanaged",recoveredPolicy="budget-on";
        bool acquire(DWORD){return true;}
        void release(){}
        bool interrupted(){return cancel;}
        bool healthy(){return ready;}
        std::string healthySensorPolicy(const Request&){++policyChecks;return policyHealth;}
        void applyAffinity(){++mutations;}
        std::wstring resolve(const std::wstring&){return L"fixture";}
        void prepare(const std::wstring&,const Request&){++prepares;cancel|=cancelAfterPrepare;}
        bool reuseMatchingPreset(const std::wstring&,const Request&){++probes;cancel=cancelAfterProbe;return reuse;}
        bool reuseMatchingSensorSaving(const std::wstring&,const Request&){++savingProbes;cancel=cancelAfterProbe;return reuse;}
        void verifyConfigWriteAccess(){
            ++writeAccessChecks;
            if(denyWriteAccess)throw Error(5,"fixture configuration directory access denied",true,ERROR_ACCESS_DENIED);
            cancel|=cancelDuringWriteAccess;
        }
        void stop(){++mutations;}
        void configure(const std::wstring&,const Request&){
            ++mutations;
            if(configSharingFailure)throw Error(5,"fixture configuration lock",false,ERROR_SHARING_VIOLATION);
        }
        bool resumeAfterConfigFailure(const std::wstring&,const Error& failure){
            ++stoppedConfigRecoveryChecks;
            recoveryWin32=failure.win32;
            if(resumeThrows)throw Error(6,"fixture recovery launch failed");
            return resumeProducer;
        }
        std::string sensorBudget(const std::wstring&,std::optional<bool>){++mutations;cancel|=cancelAfterPolicy;return recoveredPolicy;}
        void assertStopped(){}
        void launch(const std::wstring&){++mutations;}
        bool exited(){return false;}
        std::optional<Proof> proof(unsigned){return Proof{++proofs,{}};}
        bool wait(unsigned){return true;}
    };
    Request apply;apply.restart=true;apply.reconcilePreset=true;apply.preset=PollPreset::Slow;normalizeSettingsRequest(apply);
    Port same;
    same.denyWriteAccess=true;
    const auto skip=transaction(same,apply);
    require(skip.code==0&&skip.dataReady&&skip.detail=="preset-already-active"&&same.probes==1&&!same.writeAccessChecks&&!same.mutations,
        "matching preset still reached the write/restart boundary");
    require(!asJson(skip).contains("interruptedAt"),"successful settings were tagged as interrupted");
    Request automatic;automatic.restart=true;automatic.recoverOnly=true;
    Port healthyReadOnly;
    healthyReadOnly.denyWriteAccess=true;
    const auto healthyReuse=transaction(healthyReadOnly,automatic);
    require(healthyReuse.code==0&&healthyReuse.dataReady&&healthyReuse.detail=="already-healthy"&&
        !healthyReadOnly.writeAccessChecks&&!healthyReadOnly.prepares&&healthyReadOnly.mutations==1,
        "healthy recovery must apply only affinity without checking configuration write access");
    for(const auto& request:{apply,automatic}){
        Port denied;denied.ready=false;denied.reuse=false;denied.denyWriteAccess=true;
        const auto refusal=transaction(denied,request);
        require(refusal.code==5&&refusal.needsElevation&&refusal.win32==ERROR_ACCESS_DENIED&&
            denied.writeAccessChecks==1&&!denied.mutations,
            "configuration directory denial must stop the transaction before stopping the producer");
    }
    Port revoked;revoked.ready=false;revoked.cancelDuringWriteAccess=true;
    const auto revokedResult=transaction(revoked,automatic);
    require(revokedResult.code==15&&revokedResult.interruptedAt=="before-stop"&&revoked.writeAccessChecks==1&&!revoked.mutations,
        "power retirement during configuration access check must prevent stop");
    enum class RecoveryOutcome { declined,relaunched,launchFailed };
    for(const auto outcome:{RecoveryOutcome::declined,RecoveryOutcome::relaunched,RecoveryOutcome::launchFailed}){
        Port failedWrite;
        failedWrite.ready=false;
        failedWrite.configSharingFailure=true;
        failedWrite.resumeProducer=outcome==RecoveryOutcome::relaunched;
        failedWrite.resumeThrows=outcome==RecoveryOutcome::launchFailed;
        const auto failedResult=asJson(transaction(failedWrite,automatic));
        require(failedResult["code"]==5&&failedResult["win32Error"]==ERROR_SHARING_VIOLATION&&
            failedResult["dataReady"]==false&&failedResult["configurationConfirmed"]==false&&
            failedResult["detail"]=="fixture configuration lock"&&failedWrite.mutations==2&&
            failedWrite.stoppedConfigRecoveryChecks==1&&failedWrite.recoveryWin32==ERROR_SHARING_VIOLATION,
            "post-stop sharing failure must attempt previous configuration recovery and preserve the original error");
        require(failedResult.value("previousProducerRelaunched",false)==failedWrite.resumeProducer,
            "relaunch receipt does not match the recovery outcome");
    }
    struct LaunchedPublicationPort : Port {
        Operations binding{L""};
        unsigned waits=0;
        bool withholdNew=false;
        std::uint64_t bornSecond=0;
        void launch(const std::wstring& path){
            Port::launch(path);
            binding.recordLaunchedProducer(Handle(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,GetCurrentProcessId())));
            const auto birth=binding.launchedBirth100ns;
            constexpr std::uint64_t unixEpoch=116444736000000000ULL;
            require(birth>unixEpoch,"cannot establish fixture process birth");
            bornSecond=(birth-unixEpoch)/10000000ULL;
        }
        std::optional<Proof> proof(unsigned){
            ++proofs;
            const auto poll=withholdNew?(proofs==1?bornSecond-1:bornSecond):bornSecond+proofs-2;
            return binding.bindLaunchedPublication(Proof{poll,{}});
        }
        bool wait(unsigned){++waits;return true;}
    };
    LaunchedPublicationPort oldAndNew;oldAndNew.ready=false;
    const auto liveLaunch=transaction(oldAndNew,automatic);
    require(liveLaunch.code==0&&liveLaunch.dataReady&&oldAndNew.proofs==4&&oldAndNew.waits==3&&oldAndNew.mutations==4,
        "startup reused pre-launch frames instead of waiting for two advancing frames after process birth");
    LaunchedPublicationPort oldOnly;oldOnly.ready=false;oldOnly.withholdNew=true;
    const auto oldLaunch=transaction(oldOnly,automatic);
    require(oldLaunch.code!=0&&!oldLaunch.dataReady&&oldOnly.proofs==producerStartupWaits+1&&oldOnly.mutations==4,
        "old or birth-second frames must time out without ready or another launch");
    struct ParentPort {
        unsigned reads=0,waits=0;
        bool begin=true,live=true,unique=true,loseOnWait=false,loseOnAdvance=false,cancelOnCurrent=false,cancelled=false;
        bool interrupted(){return cancelled;}
        bool beginParentProof(){return begin;}
        bool stillLive(){return live;}
        bool current(){cancelled=cancelOnCurrent;return unique;}
        std::optional<Proof> proof(unsigned){++reads;if(reads==2&&loseOnAdvance)live=false;return Proof{reads,{}};}
        bool wait(unsigned){++waits;if(loseOnWait)live=false;return true;}
    };
    ParentPort allowed;
    const auto stable=confirmElevatedProducer(allowed,0,elevatedBudgetOnCode);
    require(stable.code==0&&stable.dataReady&&allowed.reads==2&&stable.sensorPolicy=="budget-on","one stable parent owner lost a valid pair");
    ParentPort noOwner;noOwner.begin=false;
    require(confirmParentProducer(noOwner,0).code==6&&noOwner.reads==0,"unbound parent began reading publications");
    ParentPort swapped;swapped.loseOnWait=true;
    require(!confirmParentProducer(swapped,0).dataReady&&swapped.reads==1,"replacement producer inherited the parent's first publication");
    ParentPort lostOnRead;lostOnRead.loseOnAdvance=true;
    require(!confirmParentProducer(lostOnRead,0).dataReady&&lostOnRead.reads==2,"producer loss during the advancing read confirmed recovery");
    ParentPort duplicate;duplicate.unique=false;
    require(!confirmParentProducer(duplicate,0).dataReady,"a second producer during parent confirmation was ignored");
    ParentPort power;power.cancelOnCurrent=true;
    require(confirmParentProducer(power,0).code==15,"power retirement during final producer identity verification was ignored");
    Port beforeStop;beforeStop.ready=false;beforeStop.cancelAfterPrepare=true;
    const auto preStop=asJson(transaction(beforeStop,automatic));
    require(preStop["code"]==15&&preStop["interruptedAt"]=="after-prepare"&&preStop["sensorPolicy"]==""&&
        !beforeStop.mutations,"pre-stop cancellation looked like a policy result");
    Port afterPolicy;afterPolicy.ready=false;afterPolicy.cancelAfterPolicy=true;
    const auto preLaunch=asJson(transaction(afterPolicy,automatic));
    require(preLaunch["code"]==15&&preLaunch["interruptedAt"]=="after-policy-before-launch"&&
        preLaunch["sensorPolicy"]=="budget-on"&&preLaunch["configurationConfirmed"]==false&&
        preLaunch["dataReady"]==false&&afterPolicy.mutations==3,
        "a stored policy on cancellation was confused with completing startup");
    struct LockedReadback : Port {
        bool locked=false;
        unsigned confirmations=0;
        bool acquire(DWORD){locked=true;return true;}
        void release(){locked=false;}
        Result confirmSettings(const Request& request,Result result){
            require(locked,"configuration readback escaped the writer mutex");
            ++confirmations;
            return confirmSettingsReadback(request,std::move(result),[](const auto&){
                return Json{{"runtimePeriodMs",3000},{"globalMs",3000},{"sensorSaving",nullptr},
                    {"sensorPolicy","unconfirmed-sensor-publishing"}};
            });
        }
    };
    for(const bool producerAlreadyRunning:{true,false}){
        LockedReadback check;
        check.ready=producerAlreadyRunning;check.policyHealth="budget-on";
        const auto result=transaction(check,automatic);
        require(check.confirmations==1&&!check.locked&&result.code==16&&result.dataReady&&
            result.sensorPolicy=="unconfirmed-sensor-publishing",
            "automatic transaction returned cached success instead of serializing its final readback");
    }
    Port pending;pending.policyHealth="unconfirmed-prior-debt";
    const auto resumed=transaction(pending,apply);
    require(resumed.code==0&&resumed.dataReady&&resumed.detail=="continuing-producer-confirmed"&&
        resumed.sensorPolicy=="budget-on"&&pending.policyChecks==1&&pending.mutations==4,
        "matching preset skipped prepared sensor recovery");
    Port pendingConflict;pendingConflict.policyHealth="unconfirmed-prior-debt";
    pendingConflict.recoveredPolicy="unconfirmed-sensor-conflict";
    const auto resumeFailed=transaction(pendingConflict,apply);
    require(resumeFailed.code==16&&resumeFailed.dataReady&&resumeFailed.sensorPolicy=="unconfirmed-sensor-conflict"&&
        pendingConflict.mutations==4,"failed recovery was reported as confirmed");
    Port rollback;rollback.ready=false;rollback.recoveredPolicy=sensorRollbackPending;
    const auto withheld=transaction(rollback,automatic);
    require(withheld.code==sensorRollbackPendingCode&&withheld.sensorPolicy==sensorRollbackPending&&
        !withheld.dataReady&&rollback.mutations==3&&!rollback.proofs,"unsettled rollback launched or confirmed HWiNFO");
    Port elevated;
    const auto childPending=confirmElevatedProducer(elevated,0,sensorRollbackPendingCode);
    require(childPending.code==sensorRollbackPendingCode&&childPending.sensorPolicy==sensorRollbackPending&&
        !childPending.dataReady&&!elevated.proofs,"elevated rollback debt incorrectly entered parent producer proof");
    Port interruptedApply;interruptedApply.ready=false;interruptedApply.recoveredPolicy=sensorApplyInterrupted;
    const auto available=transaction(interruptedApply,automatic);
    require(available.code==16&&available.dataReady&&available.sensorPolicy==sensorApplyInterrupted&&
        interruptedApply.mutations==4&&interruptedApply.proofs==2,"interrupted apply blocked monitoring or was confirmed");
    for(const auto* status:{"unconfirmed-sensor-cache","unconfirmed-sensor-conflict","unconfirmed-missing-last",sensorApplyInterrupted,sensorRollbackPending}){
        Port invalid;invalid.policyHealth=status;
        const auto result=transaction(invalid,apply);
        const auto wire=asJson(result);
        require(result.code==16&&result.dataReady&&result.sensorPolicy==status&&
            wire["configurationConfirmed"]==false&&invalid.policyChecks==1&&!invalid.mutations,
            "same preset confirmed or restarted with an unresolved sensor policy");
    }
    Port committed;committed.policyHealth="budget-on";
    const auto committedResult=transaction(committed,apply);
    require(committedResult.code==0&&committedResult.detail=="preset-already-active"&&committedResult.sensorPolicy=="budget-on"&&
        committed.policyChecks==1&&!committed.mutations,"committed sensor policy caused a restart or disappeared from the result");
    Port miss;miss.reuse=false;
    require(transaction(miss,apply).code==0&&miss.probes==1&&miss.mutations==4,"changed preset lost the original restart path");
    Port retired;retired.cancelAfterProbe=true;
    require(transaction(retired,apply).code==15&&retired.probes==1&&!retired.policyChecks&&!retired.mutations,"revoked preset admission still succeeded");
    Port legacy;apply.reconcilePreset=false;
    require(transaction(legacy,apply).code==0&&!legacy.probes&&legacy.mutations==4,"explicit restart was weakened");

    {
        Request request;request.restart=true;request.reconcileSensorSaving=true;request.sensorSaving=true;
        normalizeSettingsRequest(request);
        Port already;
        already.denyWriteAccess=true;
        const auto unchanged=transaction(already,request);
        require(unchanged.code==0&&unchanged.dataReady&&unchanged.detail=="sensor-saving-already-active"&&
            unchanged.sensorPolicy=="budget-on"&&already.savingProbes==1&&
            !already.prepares&&!already.mutations&&!already.probes&&!already.writeAccessChecks,
            "matching sensor saving still restarted or requested write access");
        Port drift;drift.reuse=false;
        const auto applied=transaction(drift,request);
        require(applied.code==0&&applied.detail=="continuing-producer-confirmed"&&drift.savingProbes==1&&drift.prepares==1&&
            drift.mutations==4,"unconfirmed sensor settings did not apply through the original transaction");
        Port revoked;revoked.cancelAfterProbe=true;
        require(transaction(revoked,request).code==15&&revoked.savingProbes==1&&!revoked.prepares&&!revoked.mutations,
            "sensor saving reused a revoked observation");
        request.reconcileSensorSaving=false;
        Port forced;
        require(transaction(forced,request).code==0&&!forced.savingProbes&&forced.mutations==4,
            "explicit sensor restart was weakened");
        request.reconcileSensorSaving=true;request.sensorSaving=false;
        Port off;off.recoveredPolicy="budget-off";
        const auto reenabled=transaction(off,request);
        require(reenabled.code==0&&reenabled.sensorPolicy=="budget-off"&&off.savingProbes==0&&off.prepares==1&&off.mutations==4,
            "saving off skipped re-enabling the managed scope without live evidence");
    }
}

static int livePresetReuse(){
    struct ReadOnly : Operations {
        using Operations::Operations;
        unsigned writes=0;
        void stop(){++writes;throw Error(8,"live test blocked stop");}
        void configure(const std::wstring&,const Request&){++writes;throw Error(8,"live test blocked configure");}
        void applyAffinity(){++writes;throw Error(8,"live test blocked affinity");}
        std::string sensorBudget(const std::wstring&,std::optional<bool>){++writes;throw Error(8,"live test blocked sensor settings");}
        void launch(const std::wstring&){++writes;throw Error(8,"live test blocked launch");}
    } ops(L"C:\\Fixture\\PowerControl");
    const auto state=monitorSettingsStatus();
    const auto preset=parsePollPreset(state.at("preset"));
    require(preset.has_value(),"live test requires an exact three-value preset");
    Request apply;apply.restart=true;apply.preset=preset;apply.reconcilePreset=true;normalizeSettingsRequest(apply);
    const auto result=confirmSettingsReadback(apply,transaction(ops,apply));
    std::cout<<Json{{"result",asJson(result)},{"mutatingCalls",ops.writes},{"initialStatus",state}}.dump()<<'\n';
    require(result.code==0&&result.dataReady&&result.detail=="preset-already-active"&&!ops.writes,
        "local live preset reuse not qualified");
    return 0;
}

static int liveMixedSaving(){
    struct ReadOnly : Operations {
        using Operations::Operations;
        unsigned prepares=0,mutations=0;
        void prepare(const std::wstring&,const Request&){++prepares;throw Error(8,"live test blocked prepare");}
        void stop(){++mutations;throw Error(8,"live test blocked stop");}
        void configure(const std::wstring&,const Request&){++mutations;throw Error(8,"live test blocked configure");}
        void applyAffinity(){++mutations;throw Error(8,"live test blocked affinity");}
        std::string sensorBudget(const std::wstring&,std::optional<bool>){++mutations;throw Error(8,"live test blocked sensor settings");}
        void launch(const std::wstring&){++mutations;throw Error(8,"live test blocked launch");}
    } ops(L"C:\\Fixture\\PowerControl");
    const auto state=monitorSettingsStatus({},true);
    require(state["sensorSaving"].is_null()&&state["sensorPolicy"]=="unconfirmed-sensor-preference-drift"&&
        state["runtimePeriodMs"].get<unsigned>()>0,"local test requires confirmed mixed preferences and a fresh producer");
    Request apply;apply.restart=true;apply.reconcileSensorSaving=true;apply.sensorSaving=true;normalizeSettingsRequest(apply);
    const auto result=confirmSettingsReadback(apply,transaction(ops,apply));
    std::cout<<Json{{"result",asJson(result)},{"prepares",ops.prepares},{"mutations",ops.mutations},{"initialStatus",state}}.dump()<<'\n';
    require(result.code==8&&result.detail=="live test blocked prepare"&&ops.prepares==1&&!ops.mutations,
        "real mixed preferences incorrectly reused saving or reached a mutation");
    return 0;
}

int wmain(int argc,wchar_t** argv){
    try{
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-policy-write-preimage"){
            checkPreferenceChangedDuringWriteGuard();return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-policy-write-boundaries"){
            checkPolicyWriteBoundaries();checkPolicyWriteBoundaries(true);return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-policy-final-readback"){
            checkCommittedPolicyReadback();
            checkPolicyReceiptReadback();
            checkSavingFinalReadback();
            std::cout<<"PASS: final settings readback checks\n";
            return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-policy-receipt-boundaries"){
            checkPolicyWriteBoundaries(true);return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--live-parent-publication"){
            Operations ops(L"");
            ParentPublicationReader<Operations> reader{ops,resolve({})};
            const auto result=confirmParentProducer(reader,0);
            require(result.code==0&&result.dataReady&&reader.current(),"live parent did not confirm matching producer publications");
            std::cout<<"PASS: actual parent retained one HWiNFO process across advancing publications\n";
            return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-publication-child")return 0;
        if(argc==2&&std::wstring_view(argv[1])==L"--fixture-shell-birth"){
            const auto self=selfPath();
            SHELLEXECUTEINFOW info{sizeof(info)};
            info.fMask=SEE_MASK_NOCLOSEPROCESS|SEE_MASK_NOASYNC|SEE_MASK_FLAG_NO_UI;
            info.lpVerb=L"open";info.lpFile=self.c_str();info.lpParameters=L"--fixture-publication-child";info.nShow=SW_HIDE;
            ShellApartment apartment;
            require(SUCCEEDED(apartment.status)||apartment.status==RPC_E_CHANGED_MODE,"fixture shell apartment unavailable");
            require(ShellExecuteExW(&info)!=FALSE,"fixture shell launch failed");
            Operations binding(L"");
            binding.recordLaunchedProducer(Handle(info.hProcess));
            require(binding.launchedBirth100ns>0,"ShellExecute process handle did not expose a creation time");
            require(WaitForSingleObject(binding.producer.h,5000)==WAIT_OBJECT_0,"shell fixture child did not exit naturally");
            DWORD code=1;
            require(GetExitCodeProcess(binding.producer.h,&code)&&code==0,"shell fixture child did not return zero");
            std::cout<<"PASS: shell-held process creation time and natural child exit\n";
            return 0;
        }
        if(argc==4&&std::wstring_view(argv[1])==L"--replay-monitor-inputs"){
            checkUnmanagedMonitorReadback(decodeIni(*readBytes(argv[2],262144)),decodeIni(*readBytes(argv[3],262144)));
            std::cout<<"PASS: retained, relaunched and elevated unmanaged producer input readback\n";
            return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--live-recovery-reuse"){
            struct ReadOnlyReuse : Operations {
                ReadOnlyReuse():Operations(L""){}
                std::wstring resolve(const std::wstring&){throw Error(6,"Live reuse fixture requires an existing readable producer");}
                void applyAffinity(){}
            } ops;
            Request recovery;recovery.restart=true;recovery.recoverOnly=true;
            const auto result=transaction(ops,recovery);
            const auto receipt=asJson(result);
            std::cout<<receipt.dump()<<'\n';
            require(result.code==0&&result.dataReady&&result.detail=="already-healthy"&&ops.reusedProducer,
                "Live recovery did not reuse the original HWiNFO producer");
            std::cout<<"held HWiNFO pid="<<ops.reusedProducer->pid<<" birth100ns="
                     <<heldProcessBirth100ns(ops.reusedProducer->process.h)<<'\n';
            return 0;
        }
        if(argc==2&&std::wstring_view(argv[1])==L"--live-preset-reuse")return livePresetReuse();
        if(argc==2&&std::wstring_view(argv[1])==L"--live-mixed-saving")return liveMixedSaving();
        if(argc>1&&std::wstring_view(argv[1])==L"--live-inventory"){
            std::cout<<Json{{"status",monitorSettingsStatus()},{"groups",liveInventory()}}.dump()<<'\n';return 0;
        }
        if(argc>1&&std::wstring_view(argv[1])==L"--live-probe"){
            std::cout<<monitorSettingsStatus({},true).dump()<<'\n';return 0;
        }
        if(argc>1&&std::wstring_view(argv[1])==L"--live-read"){
            const auto status=monitorSettingsStatus();
            std::cout<<status.dump()<<'\n';
            const auto before=sharedProof();
            Sleep(4000);
            const auto after=sharedProof();
            require(before&&after&&after->continues(*before),"live HWiNFO data did not advance");
            std::cout<<"live shared memory: "<<before->poll<<" -> "<<after->poll<<'\n';
            return 0;
        }
        int exitCode=0;
        if(tryCommandLine(GetCommandLineW(),L"C:\\Fixture",exitCode))return exitCode;
        const auto baseline=managedIni();
        for(const auto preset:{PollPreset::Fast,PollPreset::Medium,PollPreset::Slow}){
            require(parsePollPreset(pollPresetName(preset))==preset,"preset codec");
            const auto ini=decodeIni(mergeIni(baseline,baseline,0,preset));
            require(readPollIntervals(ini)==pollIntervals(preset),"three-key INI projection");
            require(readPollIntervals(decodeIni(mergeIni(baseline,ini)))==pollIntervals(preset),"preset lost on recovery");
            Request request;request.restart=true;request.preset=preset;normalizeSettingsRequest(request);
            require(request.period==pollIntervals(preset).global,"runtime confirmation period");
        }
        checkPollPlans();
        checkPreferenceReadback();
        checkCommittedPolicyReadback();
        checkPolicyReceiptReadback();
        checkB850mFallbackPolicy();
        checkWholePolicyCommit();
        checkLatePolicyConflict();
        checkPolicyConflictDuringWrite();
        checkPolicyRollbackRecovery();
        checkPolicyWriteBoundaries();
        checkPolicyWriteBoundaries(true);
        checkPreferenceChangedDuringWriteGuard();
        checkMonitorInputSettings();
        const auto missingMonitorInputs=decodeIni("[Settings]\r\nSensorsSM=1\r\n");
        checkUnmanagedMonitorReadback(baseline,missingMonitorInputs);
        checkPresetFinalReadback();
        checkSavingFinalReadback();
        checkHeldProducerFinalReadback();
        checkAutomaticStopWait();
        checkPresetReconciliation();
        const auto key=L"F0000101_0";
        const auto userKey=L"F0000101_1";
        JournalFixture f;f.stateByGroup[userKey]={true,0};
        require(sensorJournalBudget(f,true)=="configured"&&f.state(key)==SensorState{true,0},"switch on");
        f.failRestore=true;
        require(sensorJournalBudget(f,false).starts_with("unconfirmed")&&sensorJournalHealth(f)=="unconfirmed-prior-debt","interrupted restore receipt");
        f.failRestore=false;
        require(sensorJournalBudget(f)=="budget-off"&&!f.state(key).exists&&f.state(userKey)==SensorState{true,0},"recovery resumes restore and respects original disabled state");
        const auto writes=f.writes;
        require(sensorJournalBudget(f)=="budget-off"&&writes==f.writes,"off survives recovery");
        f.stateByGroup[key]={true,1};
        require(sensorJournalBudget(f,true)=="configured","switch on a second time");
        require(sensorJournalBudget(f,false)=="budget-off"&&f.state(key)==SensorState{true,1},"restore current session baseline, not first-ever snapshot");
        f.supported=false;
        require(sensorJournalBudget(f,true)=="unconfirmed-unsupported-image","unverified image must not mutate");
        JournalFixture old;
        require(sensorJournalBudget(old)=="configured"&&sensorJournalBudget(old,false)=="budget-off"&&!old.state(key).exists,"restore legacy owned groups");
        JournalFixture policy;
        const std::wstring fan=std::wstring(nuvotonB850mGroup)+L"\\Fan0";
        policy.stateByGroup[nuvotonB850mGroup]={true,0};
        policy.stateByGroup[fan]={true,0};
        policy.stateByGroup[key]={true,0};
        policy.stateByGroup[L"F2010006_0"]={true,0};
        policy.stateByGroup[L"F0000FF0_0"]={true,1};
        require(commitSensorPolicy(policy,true,false)=="budget-off"&&policy.writes==3,"off must enable originally disabled groups and items");
        require(policy.state(fan)==SensorState{true,1},"off left a disabled sensor item");
        require(policy.state(nuvotonB850mGroup)==SensorState{true,1}&&policy.state(key)==SensorState{true,1},"off must actively enable Nuvoton and disk");
        const auto enumerations=policy.enumerations;
        require(commitSensorPolicy(policy,true,true)=="budget-on"&&policy.enumerations==enumerations,"on should only touch whole groups");
        for(const auto& group:policySensorGroups(true))require(policy.state(group)==SensorState{true,0},"all policy groups disabled");
        require(policySensorGroups(true).size()==66&&policySensorGroups(false).size()==65,"board bounded scope");
        const auto reads=policy.reads,policyWrites=policy.writes;
        for(unsigned i=0;i<128;++i)require(commitSensorPolicy(policy,true,{})=="budget-on","committed policy not cached");
        require(policy.reads==reads&&policy.writes==policyWrites&&policy.enumerations==enumerations,"committed policy caused registry traffic");
        require(policy.state(L"F2010006_0")==SensorState{true,0}&&policy.state(L"F0000FF0_0")==SensorState{true,1},"foreign groups changed");
        policy.failAfter=policy.writes+1;
        bool failed=false;
        try{commitSensorPolicy(policy,true,false);}catch(const Error& e){failed=e.code==15;}
        require(failed&&parseSensorPolicy(*policy.read(sensorPolicyKey),policy.destination).applying,"interrupted off lost its fenced receipt");
        const auto offWrites=policy.writes;
        policy.failAfter.reset();
        require(commitSensorPolicy(policy,true,{})==sensorApplyInterrupted&&policy.writes==offWrites,
            "power revocation allowed automatic replay of an interrupted off");
        require(commitSensorPolicy(policy,true,false)=="budget-off"&&policy.state(nuvotonB850mGroup)==SensorState{true,1},"explicit off did not reconcile");
        policy.receipts[sensorPolicyKey]="invalid-cache";
        const auto beforeError=policy.reads;
        failed=false;
        try{commitSensorPolicy(policy,true,{});}catch(...){failed=true;}
        require(failed&&policy.reads==beforeError,"invalid cache triggered automatic sensor reads");
        require(commitSensorPolicy(policy,true,true)=="budget-on","explicit request could not repair corrupt cache");
        JournalFixture otherBoard;
        require(commitSensorPolicy(otherBoard,false,true)=="budget-on"&&!otherBoard.stateByGroup.contains(nuvotonB850mGroup),"Nuvoton touched on another board");
        JournalFixture conflict;
        for(const auto& group:policySensorGroups(true))conflict.stateByGroup[group]={true,1};
        conflict.failAfter=1;
        failed=false;
        try{commitSensorPolicy(conflict,true,true);}catch(const Error& e){failed=e.code==15;}
        require(failed&&conflict.writes==1,"fixture did not stop partway through saving on");
        conflict.failAfter.reset();
        auto legacyPrepared=parseSensorPolicy(*conflict.read(sensorPolicyKey),conflict.destination);
        legacyPrepared.applying=false;
        conflict.receipts[sensorPolicyKey]=encodeSensorPolicy(legacyPrepared,conflict.destination);
        conflict.stateByGroup[nuvotonB850mGroup]={true,2};
        require(commitSensorPolicy(conflict,true,{})=="unconfirmed-sensor-conflict"&&conflict.writes==1,
            "a conflict in the last item allowed earlier writes during recovery");
        require(parseSensorPolicy(*conflict.read(sensorPolicyKey),conflict.destination).conflict&&
            cachedSensorPolicy(conflict)=="unconfirmed-sensor-conflict","conflict not recorded durably");
        const auto conflictReads=conflict.reads;
        for(unsigned i=0;i<128;++i)require(commitSensorPolicy(conflict,true,{})=="unconfirmed-sensor-conflict","conflict auto-retried");
        require(conflict.reads==conflictReads&&conflict.writes==1&&conflict.enumerations==0,"conflict kept touching sensor preferences");
        require(commitSensorPolicy(conflict,true,false)=="budget-off"&&conflict.state(nuvotonB850mGroup)==SensorState{true,2},
            "new user intent did not reconcile the conflict or rewrote an enabled value");
        std::cout<<"PASS: presets, same-preset and same-saving reconciliation, unconfirmed results, independent poll plans, legacy journal, board scope, interrupted off, invalid cache, late conflict, owned rollback, receipt failures and zero steady registry work\n";
        return 0;
    }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
}
