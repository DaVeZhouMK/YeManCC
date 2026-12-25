#include <fstream>
#include <iostream>
#include <limits>
#include "../native/monitor_hwinfo_manager.h"

using namespace ymcc::hwinfo;

namespace {
struct Fixture {
    static constexpr unsigned so=48, ss=268, sc=3, ro=so+ss*sc, rs=460, rc=2;
    std::array<unsigned char,ro+rs*rc> bytes{};
    template<class T> void put(unsigned at,T n){std::memcpy(bytes.data()+at,&n,sizeof n);}
    Fixture(){
        put(0,0x53695748u);put(4,2u);put(8,1u);put(12,clockMs()/1000);put(20,so);
        put(24,ss);put(28,sc);put(32,ro);put(36,rs);put(40,rc);put(44,3000u);
        group(0,0xF0000FF0,0);group(1,0xF7067010,0);group(2,0xF0000302,0);
        put(ro+4,0u);put(ro+rs+4,0u);
    }
    void group(unsigned slot,std::uint32_t id,unsigned instance){put(so+ss*slot,id);put(so+ss*slot+4,instance);}
    std::optional<Proof> proof()const{return proofFromView(bytes.data(),bytes.size(),0,0,clockMs());}
    SensorRuntime scan(const Proof& before,bool b850m=true)const{
        return sensorRuntimeFromView(bytes.data(),bytes.size(),before,b850m);
    }
    SensorRuntime scan(bool b850m=true) const {const auto p=proof();return p?scan(*p,b850m):SensorRuntime::Unconfirmed;}
};
}

int wmain(int argc,wchar_t** argv){
    unsigned failed=0,checks=0;
    const auto check=[&](bool ok,const char* name){
        ++checks;failed+=!ok;std::cout<<(ok?"PASS ":"FAIL ")<<name<<'\n';
    };
    using Images=SensorJournalOperations;
    check(Images::expectedImage(11484648)==verifiedSensorImage&&!Images::supportsFallbacks(11484648),"legacy policy stays separate");
    check(Images::expectedImage(11552232)==Images::previousImage&&Images::supportsFallbacks(11552232),"8.60 stays supported");
    check(Images::expectedImage(12694504)==Images::currentImage&&Images::supportsFallbacks(12694504),"8.70 selective policy");
    check(!Images::expectedImage(12694505)&&!Images::supportsFallbacks(12694505),"unknown size rejected");
    using enum SensorRuntime;
    Fixture residency;
    residency.put(Fixture::ro+4,2u);
    const auto residencyProof=residency.proof();
    unsigned rowCount=0;
    check(residencyProof&&sensorRuntimeFromView(residency.bytes.data(),residency.bytes.size(),*residencyProof,false,3000,false,&rowCount)==Publishing&&rowCount==1,
        "C-state rows remain a live contradiction, with a count for settings");
    residency.put(Fixture::ro+4,0u);
    check(residencyProof&&sensorRuntimeFromView(residency.bytes.data(),residency.bytes.size(),*residencyProof,false,3000,false,&rowCount)==Suppressed&&rowCount==0,
        "a cleared group cannot inherit old diagnostics");
    Fixture selective;
    const auto setFallback=[&](unsigned row,unsigned kind,unsigned id,const char* label,const char* unit,double value=1.0){
        const auto at=Fixture::ro+row*Fixture::rs;
        selective.put(at,kind);selective.put(at+4,1u);selective.put(at+8,id);
        selective.put(at+284,value);
        std::memcpy(selective.bytes.data()+at+12,label,std::strlen(label)+1);
        std::memcpy(selective.bytes.data()+at+444,unit,std::strlen(unit)+1);
    };
    const auto scanSelective=[&](bool board=true){
        const auto proof=selective.proof();
        return proof?sensorRuntimeFromView(selective.bytes.data(),selective.bytes.size(),*proof,board,3000,true):Unconfirmed;
    };
    setFallback(0,1,0x01000007u,"CPU Package","C");
    setFallback(1,2,0x02000000u,"Vcore","V");
    check(scanSelective()==Suppressed&&selective.scan()==Publishing,"selective policy requires the exact two B850M readings");
    check(scanSelective(false)==Unconfirmed,"selective profile is board-specific");
    constexpr auto infinity = std::numeric_limits<double>::infinity();
    constexpr auto nan = std::numeric_limits<double>::quiet_NaN();
    for (const double value : {nan, infinity, -1.0, 151.0}) {
        setFallback(0,1,0x01000007u,"CPU Package","C",value);
        check(scanSelective()==Unconfirmed,"unusable temperature cannot confirm the retained fallback");
    }
    setFallback(0,1,0x01000007u,"CPU Package","F",122.0);
    check(scanSelective()==Suppressed,"a valid Fahrenheit fallback confirms the selective policy");
    setFallback(0,1,0x01000007u,"CPU Package","F",1.0);
    check(scanSelective()==Unconfirmed,"temperature range is checked after converting Fahrenheit");
    setFallback(0,1,0x01000007u,"CPU Package","C",50.0);
    for (const double value : {nan, infinity, 0.0, 3.01}) {
        setFallback(1,2,0x02000000u,"Vcore","V",value);
        check(scanSelective()==Unconfirmed,"unusable Vcore cannot confirm the retained fallback");
    }
    setFallback(1,2,0x02000000u,"Vcore","V",0.95);
    check(scanSelective()==Suppressed,"current valid fallback values confirm the policy again");
    setFallback(0,1,0x01000007u,"CPU Package","W");
    check(scanSelective()==Publishing,"a power unit cannot stand in for the B850M temperature");
    setFallback(0,1,0x01000007u,"CPU Package","C");
    setFallback(1,1,0x01000007u,"CPU Package","C");
    check(scanSelective()==Publishing,"duplicate temperature cannot stand in for Vcore");
    setFallback(1,2,0x02000001u,"Additional voltage","V");
    check(scanSelective()==Publishing,"unexpected Nuvoton readings contradict the saving policy");
    selective.put(Fixture::ro+Fixture::rs+4,0u);
    check(scanSelective()==Unconfirmed,"missing fallback cannot confirm the saving policy");
    Fixture view;
    check(view.scan()==Suppressed,"empty managed groups do not affect PresentMon");
    view.put(Fixture::ro+4,2u);
    check(view.scan()==Publishing,"a C-State reading contradicts saving");
    view.group(2,0xF0000302,31);
    check(view.scan()==Publishing,"last managed C-State instance is covered");
    view.group(2,0xF0000302,32);
    check(view.scan()==Suppressed,"foreign C-State instance is ignored");
    view.group(2,0xF0000101,31);
    check(view.scan()==Publishing,"disk polling group is covered");
    view.group(2,0xF00F5000,0);
    check(view.scan()==Publishing,"duplicate RTSS mirror group is covered");
    view.group(2,0xF00F5000,1);
    check(view.scan()==Suppressed,"foreign RTSS mirror instance is ignored");
    view.put(Fixture::ro+4,1u);
    check(view.scan()==Publishing&&view.scan(false)==Suppressed,"Nuvoton requires exact board policy");
    view.group(1,0xF7067010,1);
    check(view.scan()==Suppressed,"foreign Nuvoton instance is ignored");
    view.put(Fixture::ro+4,Fixture::sc);
    check(view.scan()==Unconfirmed,"out-of-range slot is not absence");
    view=Fixture{};
    const auto before=view.proof();
    check(before.has_value(),"fresh sensor proof is available");
    if(!before)return 1;
    view.put(8,2u);
    check(view.scan(*before)==Unconfirmed,"changed publication is unconfirmed");
    view=Fixture{};view.put(28,4097u);
    check(view.scan()==Unconfirmed,"oversized sensor table is unconfirmed");
    view=Fixture{};view.put(24,Fixture::ss+1);
    check(view.scan()==Unconfirmed,"overlapping tables are unconfirmed");
    view=Fixture{};view.put(4,1u);
    check(view.scan()==Unconfirmed,"unqualified layout is unconfirmed");
    view=Fixture{};view.put(12,clockMs()/1000-1000);
    check(view.scan()==Unconfirmed,"stale producer is unconfirmed");

    constexpr std::uint64_t unixEpoch100ns=116444736000000000ULL, oneSecond100ns=10000000ULL;
    const auto birth=(before->poll+1)*oneSecond100ns+unixEpoch100ns+5000000;
    check(!settingsPublicationAfterBirth(before->poll,birth),"a fresh-looking old publication predating a replacement producer is refused");
    check(!settingsPublicationAfterBirth(before->poll+1,birth),"the producer birth second is ambiguous and refused");
    check(settingsPublicationAfterBirth(before->poll+2,birth),"the next complete publication second is accepted");
    check(!settingsPublicationAfterBirth(before->poll,0),"missing process creation time cannot qualify a publication");

    const auto runtimeFailure=[](SensorRuntime runtime,unsigned configured,unsigned running,std::string_view expected,bool saving=true){
        const auto result=sensorSavingRuntimeFailure(saving,runtime,configured,running);
        return (result?std::string_view(result):std::string_view())==expected;
    };
    check(runtimeFailure(Suppressed,3000,3000,""),"suppressed sensors at the saved rate confirm saving");
    check(runtimeFailure(Suppressed,1800,1800,""),"a supported custom rate can confirm saving");
    check(runtimeFailure(Suppressed,3000,500,"unconfirmed-sensor-period"),"suppression at a different rate cannot confirm saving");
    check(runtimeFailure(Suppressed,3000,0,"unconfirmed-sensor-period"),"unknown polling rate cannot confirm saving");
    check(runtimeFailure(Suppressed,750,750,"unconfirmed-sensor-period"),"unsupported rates cannot confirm saving");
    check(runtimeFailure(Publishing,3000,500,"unconfirmed-sensor-publishing"),"live publication contradiction remains visible with period drift");
    check(runtimeFailure(Unconfirmed,3000,3000,"unconfirmed-sensor-runtime"),"matching periods do not replace runtime suppression proof");
    check(runtimeFailure(Unconfirmed,3000,3000,"",false),"off accepts matching producer without a suppression scan");
    check(runtimeFailure(Publishing,3000,3000,"",false),"off accepts a producer publishing managed readings");
    check(runtimeFailure(Unconfirmed,3000,0,"unconfirmed-sensor-period",false),"off requires a fresh producer publication");
    check(runtimeFailure(Unconfirmed,3000,1000,"unconfirmed-sensor-period",false),"off requires the configured polling period");
    check(runtimeFailure(Unconfirmed,750,750,"unconfirmed-sensor-period",false),"off rejects an unsupported polling period");

    Fixture fast;
    fast.put(44,500u);
    const auto fastProof=fast.proof();
    check(fastProof&&fastProof->layout.back()==500,"fast preset has a qualified 500 ms publication");
    if(fastProof){
        const auto runningPeriod=static_cast<unsigned>(fastProof->layout.back());
        check(runtimeFailure(fast.scan(*fastProof),500,runningPeriod,""),
            "suppressed readings at the fast preset confirm ON");
        fast.put(Fixture::ro+4,2u);
        const auto publishing=fast.scan(*fastProof);
        check(runtimeFailure(publishing,500,runningPeriod,"unconfirmed-sensor-publishing"),
            "managed readings at the fast preset contradict ON");
        check(runtimeFailure(publishing,500,runningPeriod,"",false),
            "the same fast publication confirms OFF");
        check(runtimeFailure(publishing,3000,runningPeriod,"unconfirmed-sensor-period",false),
            "a fast publication cannot confirm OFF for the slow preset");
    }

    const auto stopScope=[](DWORD pid,std::vector<DWORD> names,bool before=true,bool after=true){
        unsigned reads=0;
        return savingStopScopeCurrent(pid,[&]{return names;},[&]{return reads++==0?before:after;});
    };
    check(stopScope(0,{}),"a stopped installation is admitted without a stop target");
    check(!stopScope(0,{20}),"a late process cannot become the stop target of an empty preflight");
    check(stopScope(20,{20}),"the sole pinned producer is admitted");
    check(!stopScope(20,{20,21}),"a second producer appearing before stop is refused");
    check(!stopScope(20,{21}),"a replacement producer cannot inherit permission to stop");
    check(!stopScope(20,{}),"an absent scoped producer cannot be stopped");
    check(!stopScope(20,{20},false),"a retired handle cannot authorize a reused PID");
    check(!stopScope(20,{20},true,false),"a producer lost during enumeration is refused");

    if(argc==2&&std::wstring_view(argv[1])==L"--live-publication-owner"){
        const auto executable=resolve({});
        const SettingsProducer current(executable);
        const auto frame=sharedProof();
        check(!executable.empty()&&frame&&current.publishedAfterBirth(*frame)&&current.current(),
            "a real HWiNFO publication follows the birth of the sole pinned producer");
        if(frame&&current.current()){
            Proof old=*frame;
            old.poll=1;
            check(!current.publishedAfterBirth(old),"the held Windows process rejects an earlier publication timestamp");
            const auto state=monitorSettingsStatus(executable);
            check(state.at("runtimePeriodMs")==frame->layout.back(),"settings still report the verified live period");
        }
    }
    if(argc==3&&std::wstring_view(argv[1])==L"--live-with-isolated-config"){
        SensorRuntimeCheck runtime{true};
        const auto live=sharedProof(0,&runtime);
        check(live&&live->layout.back()==3000,"local HWiNFO publishes at 3000 ms");
        check(runtime.result==Publishing,"local C-State still contradicts saving");
        if(live&&runtime.result==Publishing){
            const auto actualExe=resolve({});
            require(!actualExe.empty(),"local HWiNFO image unavailable");
            const SavingStopScope actualStopScope(actualExe);
            check(actualStopScope.pid!=0&&actualStopScope.held,"sole local HWiNFO is pinned without stopping it");
            actualStopScope.check();
            const auto actual=monitorSettingsStatus(actualExe);
            check(actual.at("runtimePeriodMs")==3000,"matching live image reports the measured period");
            // Deliberately inconsistent policy in a new fixture directory. The
            // placeholder is never executed; no live configuration is written.
            const auto dir=fs::absolute(argv[2]);
            require(fs::create_directory(dir),"fixture directory already exists");
            const auto exe=dir/L"HWiNFO64.exe",ini=dir/L"HWiNFO64.INI";
            const auto exePath=exe.wstring(),iniPath=ini.wstring();
            {std::ofstream file(exe,std::ios::binary);file.seekp(SensorJournalOperations::currentBytes-1);file.put(0);require(bool(file),"fixture placeholder");}
            for(const bool saving:{true,false}){
                Request apply;apply.restart=true;apply.sensorSaving=saving;apply.executable=exePath;
                Operations operations({});
                bool foreignRefused=false;
                try{operations.prepare(exePath,apply);}catch(const Error& e){
                    foreignRefused=e.code==4&&!e.elevation&&std::string_view(e.what()).find("differs")!=std::string_view::npos;
                }
                check(foreignRefused&&operations.destination.empty()&&!operations.sensorImagePin,
                    saving?"saving on refuses a different image before write preflight":
                           "saving off refuses a different image before write preflight");
            }
            actualStopScope.check();
            const auto storeInterval=[&](unsigned interval){
                std::ofstream file(ini,std::ios::binary|std::ios::trunc);
                file<<"[Settings]\r\nRememberPreferences=1\r\nSensorInterval="<<interval<<"\r\n";
                require(bool(file),"fixture INI");
            };
            storeInterval(3000);
            const auto unconfigured=monitorSettingsStatus(exePath);
            check(unconfigured.at("sensorSaving").is_null()&&unconfigured.at("sensorPolicy")=="budget-unconfigured"&&
                unconfigured.at("sensorSavingAvailable")==true&&unconfigured.at("sensorCheckNeeded")==true,
                "missing policy receipt offers a read-only check");
            check(unconfigured.at("globalMs")==3000&&unconfigured.at("runtimePeriodMs")==0,
                "a different INI must not borrow the current producer even at the same interval");
            const auto writeIntent=[&](bool saving){
                std::ofstream file(dir/L"HWiNFO64.INI.ymcc-sensor-groups-policy-v2.json",std::ios::binary);
                file<<encodeSensorPolicy(SensorPolicy{saving,true,false,{}},iniPath);
                require(bool(file),"fixture policy");
            };
            writeIntent(true);
            const auto status=monitorSettingsStatus(exePath);
            check(status.at("sensorSaving").is_null()&&status.at("runtimePeriodMs")==0&&
                status.at("sensorCheckNeeded")==true,"an isolated on receipt cannot report enabled or running");
            Request request;request.executable=exePath;request.sensorSaving=true;
            Result producer;producer.dataReady=true;
            const auto pending=confirmSettingsReadback(request,producer);
            check(pending.code==16&&!pending.dataReady,
                "enable acknowledgement rejects a foreign producer before inspecting its readings");
            storeInterval(500);
            producer.detail="sensor-saving-already-active";
            const auto wrongRate=confirmSettingsReadback(request,producer);
            check(wrongRate.code==16&&!wrongRate.dataReady,
                "no-op acknowledgement cannot attach a foreign producer at a different interval");
            storeInterval(3000);
            writeIntent(false);request.sensorSaving=false;
            require(readSensor(L"F0000101_0")==SensorState{true,0},"local fixture requires an existing manually disabled managed group");
            const auto staleOff=monitorSettingsStatus(exePath);
            check(staleOff.at("sensorSaving").is_null()&&staleOff.at("sensorCheckNeeded")==true,
                "committed off receipt cannot mask a disabled HWiNFO group");
            const auto staleOffReply=confirmSettingsReadback(request,producer);
            check(staleOffReply.code==16&&!staleOffReply.dataReady,
                "off acknowledgement cannot claim data readiness from a foreign producer");
        }
    }
    std::cout<<checks<<" checks; "<<failed<<" failed\n";
    return failed?1:0;
}
