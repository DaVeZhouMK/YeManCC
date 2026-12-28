// The only production port for debug wake timers. Reuse the plan identity and
// sleep-setting GUIDs already owned by brightness and static wake management.
namespace ymcc::manualdebug {
struct WakePlatform {
    HANDLE timer=nullptr;
    // Read the existing owner only. Do not sample or publish from the pipe.
    static ULONGLONG acRevision() noexcept {
        try {
            const auto s=ymcc::powerSource::snapshot();
            return s.readable&&s.known&&s.ac==1?s.revision:0;
        } catch(...) {return 0;}
    }
    static bool onAc(){
        SYSTEM_POWER_STATUS status{};
        return GetSystemPowerStatus(&status)&&status.ACLineStatus==1;
    }
    static bool writable(){return hardwareWriteAllowed();}
    static int active(){
        GUID* scheme=nullptr;
        const auto result=PowerGetActiveScheme(nullptr,&scheme);
        const int status=result!=ERROR_SUCCESS||!scheme?-1:(IsEqualGUID(*scheme,YM_GUID_YEMAN_SCHEME)?1:0);
        if(scheme)LocalFree(scheme);
        return status;
    }
    static bool policyAllows(){
        using namespace ymcc::staticwake::native;
        return PowerSettingAccessCheck(ACCESS_AC_POWER_SETTING_INDEX,&rtcWake)==ERROR_SUCCESS&&
               PowerSettingAccessCheck(ACCESS_DC_POWER_SETTING_INDEX,&rtcWake)==ERROR_SUCCESS;
    }
    static bool read(bool ac,DWORD& index){
        using namespace ymcc::staticwake::native;
        return (ac?PowerReadACValueIndex:PowerReadDCValueIndex)(
            nullptr,&YM_GUID_YEMAN_SCHEME,&sleepGroup,&rtcWake,&index)==ERROR_SUCCESS&&index<=2;
    }
    static bool write(bool ac,DWORD index){
        using namespace ymcc::staticwake::native;
        try{
            HardwareWriteLease lease("manual-debug.rtc-wake");
            return (ac?PowerWriteACValueIndex:PowerWriteDCValueIndex)(
                nullptr,&YM_GUID_YEMAN_SCHEME,&sleepGroup,&rtcWake,index)==ERROR_SUCCESS;
        }catch(...){return false;}
    }
    static bool apply(){
        try{
            HardwareWriteLease lease("manual-debug.apply-rtc");
            return active()==1&&PowerSetActiveScheme(nullptr,&YM_GUID_YEMAN_SCHEME)==ERROR_SUCCESS;
        }catch(...){return false;}
    }
    static ULONGLONG now(){
        FILETIME t{};GetSystemTimeAsFileTime(&t);
        return (static_cast<ULONGLONG>(t.dwHighDateTime)<<32)|t.dwLowDateTime;
    }
    void cancel() noexcept {
        if(timer){CancelWaitableTimer(timer);CloseHandle(timer);timer=nullptr;}
    }
    bool arm(ULONGLONG until){
        // An absolute UTC deadline includes time spent asleep. Never substitute a
        // non-resuming timer if firmware or Windows rejects the resume request.
        LARGE_INTEGER due{};due.QuadPart=static_cast<LONGLONG>(until);
        timer=CreateWaitableTimerW(nullptr,TRUE,nullptr);
        if(!timer)return false;
        SetLastError(ERROR_SUCCESS);
        if(!SetWaitableTimer(timer,&due,0,nullptr,nullptr,TRUE)||GetLastError()==ERROR_NOT_SUPPORTED){
            cancel();return false;
        }
        return true;
    }
    bool pending() const {return timer&&WaitForSingleObject(timer,0)==WAIT_TIMEOUT;}
    ~WakePlatform(){cancel();}
};
} // namespace ymcc::manualdebug
