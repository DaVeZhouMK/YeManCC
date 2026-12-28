#pragma once
#include "manual_debug_grant.h"
#include "sleep_rtc_owner.h"

namespace ymcc::manualdebug {
// The power-plan exception is deliberately separate from persistent pairing.
// Only confirmed main-window code can call enable(). Pipe requests are restricted
// to a one-shot alarm, its cancellation, and a fresh sleep-admission check.
class WakeGate {
    std::mutex lock;
    WakePlatform port;
    ymcc::rtcowner::Reservation reservation;
    struct ReleaseIfIdle {
        WakeGate& gate;
        ~ReleaseIfIdle(){if(!gate.enabled&&!gate.dirty)gate.reservation.release();}
    };
    bool enabled=false,dirty=false,acOnly=false;
    DWORD originalDc=0;
    ULONGLONG due=0,armedSerial=0,alarmSeq=0,armedAcRevision=0;
    // Correlation only, not a credential. Separate two identical deadlines,
    // including cancel/re-arm during the same suspend serial.
    std::string alarmId;
    std::wstring path;
    ULONGLONG grantedAt=0,grantedTick=0;
    static constexpr ULONGLONG acWindowMs=900000;
    // Both clocks must agree there is enough room. A backward UTC adjustment
    // cannot extend the permission. This function never writes power settings.
    bool inWindow(ULONGLONG until) const noexcept {
        if(!acOnly)return true;
        const auto tick=GetTickCount64(),now=port.now();
        if(!grantedAt||now<grantedAt||tick<grantedTick||tick-grantedTick>=acWindowMs)return false;
        const auto remaining=(acWindowMs-(tick-grantedTick))*10000ULL;
        return now-grantedAt<acWindowMs*10000ULL&&
            (!until||(until>=now&&until>=grantedAt&&until-grantedAt<acWindowMs*10000ULL&&until-now<remaining));
    }
    static constexpr ULONGLONG second=10000000;
    void disarm() noexcept {port.cancel();due=0;armedSerial=0;armedAcRevision=0;alarmId.clear();}
    bool healthy() const {
        DWORD ac=0,dc=0;
        return enabled&&inWindow(0)&&!g_exitRequested.load()&&port.writable()&&port.active()==1&&port.policyAllows()&&
            port.read(true,ac)&&port.read(false,dc)&&ac==1&&(acOnly?(dc==originalDc&&port.onAc()):dc==1);
    }
    // Journal only the original AC/DC values, never an authorization or an alarm.
    // The fixed scheme and the only permissible setting are hard-coded in the port.
    bool save(DWORD ac,DWORD dc){
        // V2 is AC-only. Preserve the actual DC preimage, but never own it.
        BYTE original[6]={'Y','W','K',BYTE(acOnly?2:1),BYTE(ac),BYTE(dc)};
        DATA_BLOB plain{sizeof(original),original};
        GrantStore::Blob protectedData;
        if(!CryptProtectData(&plain,L"YeManCC Debug RTC rollback",nullptr,nullptr,nullptr,
            CRYPTPROTECT_UI_FORBIDDEN,&protectedData)||protectedData.cbData>4096)return false;
        Handle file(CreateFileW(path.c_str(),GENERIC_WRITE|DELETE|FILE_READ_ATTRIBUTES,0,nullptr,CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file)return false;
        DWORD written=0;
        if(GrantStore::regular(file.h,path)&&WriteFile(file.h,protectedData.pbData,protectedData.cbData,&written,nullptr)&&
           written==protectedData.cbData&&FlushFileBuffers(file.h))return true;
        GrantStore::eraseHandle(file.h);return false;
    }
    bool readOriginal(DWORD& ac,DWORD& dc){
        Handle file(CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!file||!GrantStore::regular(file.h,path))return false;
        BYTE bytes[4097]{};DWORD read=0;
        if(!ReadFile(file.h,bytes,sizeof(bytes),&read,nullptr)||!read||read>4096)return false;
        DATA_BLOB data{read,bytes};GrantStore::Blob original;
        if(!CryptUnprotectData(&data,nullptr,nullptr,nullptr,nullptr,CRYPTPROTECT_UI_FORBIDDEN,&original)||
            original.cbData!=6||memcmp(original.pbData,"YWK",3)||(original.pbData[3]!=1&&original.pbData[3]!=2)||original.pbData[4]>2||original.pbData[5]>2)return false;
        acOnly=original.pbData[3]==2;ac=original.pbData[4];dc=original.pbData[5];return true;
    }
    bool restore(){
        if(!dirty)return true;
        DWORD ac=0,dc=0;
        if(!readOriginal(ac,dc)||!port.writable())return false;
        bool ok=true;
        for(bool plugged:{true,false}){
            if(!plugged&&acOnly)continue;
            const DWORD prior=plugged?ac:dc;
            if(prior==1)continue;
            DWORD value=0;
            if(!port.read(plugged,value)){ok=false;continue;}
            // Preserve any intervening user or policy change away from our value.
            if(value==1&&(!port.write(plugged,prior)||!port.read(plugged,value)||value!=prior))ok=false;
        }
        const int active=port.active();
        if(active<0||(active==1&&!port.apply()))ok=false;
        // The write readbacks above precede plan activation. A successful
        // apply can still leave the temporary value in effect. Keep rollback
        // pending on uncertainty; never write again in this verification.
        if(ok&&active==1){
            for(bool plugged:{true,false}){
                if(!plugged&&acOnly)continue;
                if((plugged?ac:dc)==1)continue;
                DWORD observed=0;
                if(!port.read(plugged,observed)||observed==1)ok=false;
            }
        }
        if(ok&&GrantStore::eraseFile(path))dirty=false;
        return !dirty;
    }
    Json statusLocked(){
        const auto now=port.now();
        if(due&&(now>=due||!port.pending()))disarm();
        const bool plan=healthy();
        // A failed AC-only admission must not become valid again after
        // reconnect. Do not cancel a timer just because the app is suspended.
        if(due&&acOnly&&armedSerial==g_sharedPowerSuspendSerial.load()&&
           (!port.onAc()||!armedAcRevision||armedAcRevision!=port.acRevision()||
            (port.writable()&&!plan)))disarm();
        const bool ready=plan&&due&&inWindow(due)&&due>now+15*second&&armedSerial==g_sharedPowerSuspendSerial.load();
        return {{"enabled",enabled},{"acOnly",enabled&&acOnly},{"acOnlySupported",true},{"planReady",plan},{"armed",due!=0},{"ready",ready},
            {"alarmId",alarmId},{"dueFileTime",std::to_string(due)},{"boundAlarmSupported",true},
            {"seconds",due?(due-now+second-1)/second:0},{"restorePending",dirty&&!enabled}};
    }
public:
    void init(const std::wstring& root){
        std::lock_guard<std::mutex> guard(lock);
        path=root+L"\\debug-wake-rollback-v1.bin";
        dirty=GetFileAttributesW(path.c_str())!=INVALID_FILE_ATTRIBUTES||GetLastError()!=ERROR_FILE_NOT_FOUND;
        ReleaseIfIdle release{*this};
        if(dirty&&reservation.acquire())restore();
    }
    const char* enable(bool onlyAc=false){
        std::lock_guard<std::mutex> guard(lock);
        if(enabled||path.empty()||dirty)return "wake-restore";
        if(g_exitRequested.load()||!port.writable())return "wake-power";
        if(port.active()!=1)return "wake-plan";
        if(!port.policyAllows())return "wake-policy";
        if(!reservation.acquire())return "wake-power";
        ReleaseIfIdle release{*this};
        DWORD ac=0,dc=0;
        if(!port.read(true,ac)||!port.read(false,dc))return "wake-read";
        if(ac>2||dc>2)return "wake-read";
        if(onlyAc&&!port.onAc())return "wake-ac-required";
        acOnly=onlyAc;originalDc=dc;
        grantedAt=port.now();grantedTick=GetTickCount64();
        if(ac!=1||(!acOnly&&dc!=1)){
            if(!save(ac,dc))return "wake-backup";
            dirty=true;
            if((ac!=1&&(port.active()!=1||!port.write(true,1)))||
               (!acOnly&&dc!=1&&(port.active()!=1||!port.write(false,1)))||!port.apply()){
                restore();return "wake-write";
            }
        }
        enabled=true;
        if(!healthy()){enabled=false;restore();return "wake-read";}
        return nullptr;
    }
    static constexpr UINT acWindowDuration(){return static_cast<UINT>(acWindowMs);}
    void close() noexcept {
        std::lock_guard<std::mutex> guard(lock);
        enabled=false;disarm();
        ReleaseIfIdle release{*this};
        try{if(dirty&&reservation.acquire())restore();}catch(...){/* Keep the rollback record and show retry. */}
    }
    Json status(){
        std::lock_guard<std::mutex> guard(lock);
        return statusLocked();
    }
    Json request(const Json& req){
        std::lock_guard<std::mutex> guard(lock);
        if(!enabled||g_exitRequested.load())return error("wake-disabled");
        auto op=req.value("op",std::string{});
        // Distinct wire verbs make older servers reject rather than perform
        // an unbound cancellation or arm a timer on battery.
        if(op=="wake.ac"){
            if(!acOnly)return error("wake-ac-required");
            op="wake";
        }else if(op=="sleepcheck.bound"||op=="cancelwake.bound"){
            if(!acOnly||!due||alarmId.empty()||!req.contains("alarmId")||
               req.at("alarmId")!=alarmId)return error("wake-replaced");
            op=op=="sleepcheck.bound"?"sleepcheck":"cancelwake";
        }
        if(op=="cancelwake")disarm();
        else if(op=="wake"){
            if(!req.contains("seconds")||!req.at("seconds").is_number_integer()||
               req.at("seconds")<30||req.at("seconds")>3600)return error("wake-delay");
            if(!healthy())return error("wake-plan");
            const auto serial=g_sharedPowerSuspendSerial.load();
            const auto source=acOnly?port.acRevision():0;
            if(acOnly&&!source)return error("wake-ac-required");
            statusLocked();
            if(due)return error("wake-already-armed");
            const auto until=port.now()+second*req.at("seconds").get<DWORD>();
            if(!inWindow(until+15*second))return error("wake-window");
            FILETIME birth{},exit{},kernel{},user{};
            if(alarmSeq==~ULONGLONG{0}||!GetProcessTimes(GetCurrentProcess(),&birth,&exit,&kernel,&user))
                return error("wake-unsupported");
            auto id=std::to_string(GetCurrentProcessId())+":"+decimalTime(birth)+":"+std::to_string(++alarmSeq);
            if(!port.arm(until))return error("wake-unsupported");
            alarmId.swap(id);
            due=until;armedSerial=serial;armedAcRevision=source;
            if(!statusLocked().at("ready").get<bool>()){disarm();return error("wake-not-ready");}
        }else if(op!="sleepcheck")return error("denied");
        auto status=statusLocked();
        // No sleep API is reachable here. Any future debug sleep sender must
        // recheck this gate at dispatch, never cache a positive preflight.
        if(op=="sleepcheck"&&!status.at("ready").get<bool>())return error("wake-not-ready");
        return {{"ok",true},{"wake",std::move(status)}};
    }
};
static WakeGate wakeGate;
static void releaseDebugWake() noexcept {wakeGate.close();}
static Json wakeRequest(const Json& req){return wakeGate.request(req);}
static Json wakeStatus(){return wakeGate.status();}
} // namespace ymcc::manualdebug
