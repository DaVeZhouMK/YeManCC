#pragma once
#include "network_acceleration_logon_definition.h"
#include "system_logon_worker_entry.h"
#include "update_install_recovery.h"

namespace ymcc::networklogon {
using WorkerAction=systemlogon::Action;
using systemlogon::detail::MemoryHandle;
inline constexpr wchar_t brokerImage[]=LR"(C:\SOFT\YeMan\YeManCC\YeManCC.exe)";

// A keyless scheduled invocation has no original wake demand to redeem. A
// late Scheduler launch can create a new process after Ready; its new birth
// does not make the original cold-logon episode current again.
inline constexpr bool keylessWorkerInColdStart(std::uint64_t birth,std::uint64_t nativeBirth,
    std::uint64_t now,std::uint64_t qualifiedEntry,bool hasSuspend,bool hasResume) noexcept {
    return nativeBirth&&birth>nativeBirth&&birth<=now&&
        qualifiedEntry<nativeBirth&&!hasSuspend&&!hasResume;
}
// Early listener availability is just an optimization of normal startup.
// Require live sleep ingress and a pristine observation of the existing gate.
// It cannot publish Ready or admit a Worker; normal pipe admission re-reads.
inline constexpr bool earlyListenerEligible(bool receiptWake,bool suspendCallback,bool kernelSubscription,
    const sleeppower::SharedPowerV1& observed) noexcept {
    return receiptWake&&suspendCallback&&kernelSubscription&&sleeppower::powerAdmitted(observed)&&
        !observed.suspendSerial&&!observed.observedNotificationSequence;
}
inline unsigned actionSlot(WorkerAction action) noexcept {
    return action==WorkerAction::NetworkV15?0u:action==WorkerAction::NetworkLegacy?1u:static_cast<unsigned>(slots.size());
}
inline HANDLE pinProtected(const wchar_t* path,bool directory) noexcept {
    const auto access=READ_CONTROL|FILE_READ_ATTRIBUTES;
    const auto flags=FILE_FLAG_OPEN_REPARSE_POINT|(directory?FILE_FLAG_BACKUP_SEMANTICS:0);
    const HANDLE h=CreateFileW(path,access,directory?FILE_SHARE_READ|FILE_SHARE_WRITE:FILE_SHARE_READ,
                                nullptr,OPEN_EXISTING,flags,nullptr);
    if(h==INVALID_HANDLE_VALUE)return nullptr;
    BY_HANDLE_FILE_INFORMATION info{};
    if(GetFileInformationByHandle(h,&info)&&((info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0)==directory&&
       (directory||info.nNumberOfLinks==1)&&updaterecovery::secureHandle(h,true))return h;
    CloseHandle(h);
    return nullptr;
}
inline bool protectedPeerImage(HANDLE process,const wchar_t* expected) noexcept {
    wchar_t actual[MAX_PATH]{};
    DWORD size=static_cast<DWORD>(std::size(actual));
    if(!QueryFullProcessImageNameW(process,0,actual,&size)||
       !boottask::sameRtssActionText(std::wstring_view(actual,size),expected))return false;
    MemoryHandle soft(pinProtected(LR"(C:\SOFT)",true));
    MemoryHandle root(soft.value?pinProtected(LR"(C:\SOFT\YeMan)",true):nullptr);
    MemoryHandle app(root.value?pinProtected(ownerDirectory,true):nullptr);
    MemoryHandle image(app.value?pinProtected(expected,false):nullptr);
    return image.value!=nullptr;
}
inline bool sameInteractiveUser(HANDLE peer,DWORD session) noexcept {
    std::wstring own,other;
    return systemlogon::detail::interactiveTokenSid(GetCurrentProcess(),own,session)&&
           systemlogon::detail::interactiveTokenSid(peer,other,session)&&own==other;
}
inline bool elevatedInteractiveBroker(HANDLE process,DWORD session) noexcept {
    MemoryHandle token(nullptr);
    DWORD bytes=0;
    TOKEN_ELEVATION elevation{};
    return sameInteractiveUser(process,session)&&OpenProcessToken(process,TOKEN_QUERY,&token.value)&&
           GetTokenInformation(token.value,TokenElevation,&elevation,sizeof elevation,&bytes)&&elevation.TokenIsElevated&&
           protectedPeerImage(process,brokerImage);
}

// There is no Scheduler Run, ShellExecute, elevation, or retry here. The only
// accepted target and arguments are compiled in; the child uses our primary token.
inline std::wstring cliCommand(unsigned slot) {
    std::wstring command=L"\""+std::wstring(cliImage)+L"\"";
    if(slots[slot].cliArguments[0]){command+=L' ';command+=slots[slot].cliArguments;}
    return command;
}
inline BOOL submitCli(std::wstring& command,HANDLE& process,DWORD& error) noexcept {
    STARTUPINFOW startup{sizeof(STARTUPINFOW)};
    PROCESS_INFORMATION child{};
    const BOOL submitted=CreateProcessW(cliImage,command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,
                                       nullptr,cliDirectory,&startup,&child);
    if(!submitted){error=GetLastError();return FALSE;}
    CloseHandle(child.hThread);
    process=child.hProcess;
    error=ERROR_SUCCESS;
    return TRUE;
}

inline unsigned parseScheduledWorkerArguments(int count,wchar_t* const* args,DemandKey& key) noexcept {
    key={};
    if(!args||(count!=2&&count!=3))return static_cast<unsigned>(slots.size());
    const std::wstring_view option=args[1];
    for(unsigned slot=0;slot<slots.size();++slot){
        if(count==2&&option==slots[slot].ownerArguments)return slot;
        if(count==3&&option==slots[slot].demandMode&&parseDemandArgument(args[2],key))return slot;
    }
    return static_cast<unsigned>(slots.size());
}
// One transient, session-local observation per login slot. Never an input to
// authorization, and never published for wake/Home/manual demand. Only write
// a section we created ourselves; an existing name or denied read is unknown.
inline const wchar_t* coldReceiptName(unsigned slot,const DemandKey& key) noexcept {
    if(keyed(key)||slot>=slots.size())return nullptr;
    return slot==0?LR"(Local\YeManCC.NetworkLogon.Boot.v1.V15)":LR"(Local\YeManCC.NetworkLogon.Boot.v1.Legacy)";
}
struct ColdLogonReceipt {
    struct Record {
        ULONGLONG startedMs;
        ULONGLONG awake100ns;
        DWORD error;
        LONG state; // published last: 1 qualifying, 2 CLI submitted, 3 not submitted
    };
    static_assert(sizeof(Record)==24&&offsetof(Record,state)==20);
    MemoryHandle section{nullptr};
    Record* record=nullptr;
    explicit ColdLogonReceipt(const wchar_t* name) noexcept {
        if(!name)return;
        section.value=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(Record),name);
        if(!section.value||GetLastError()==ERROR_ALREADY_EXISTS)return;
        record=static_cast<Record*>(MapViewOfFile(section.value,FILE_MAP_WRITE,0,0,sizeof(Record)));
        if(!record)return;
        record->startedMs=GetTickCount64();
        if(QueryUnbiasedInterruptTime(&record->awake100ns))InterlockedExchange(&record->state,1);
    }
    void finish(bool submitted,DWORD error) noexcept {
        if(!record||!record->awake100ns)return;
        record->error=submitted?ERROR_SUCCESS:error;
        InterlockedExchange(&record->state,submitted?2:3);
    }
    ~ColdLogonReceipt(){if(record)UnmapViewOfFile(record);}
};

inline DWORD runScheduledWorker(const wchar_t* commandLine,rtsslogon::Clock submitted) noexcept {
    try {
        int count=0;
        auto args=CommandLineToArgvW(commandLine,&count);
        if(!args)return ERROR_INVALID_PARAMETER;
        DemandKey demand{};
        const auto slot=parseScheduledWorkerArguments(count,args,demand);
        LocalFree(args);
        if(slot>=slots.size())return ERROR_INVALID_PARAMETER;
        DWORD session=0;
        std::wstring own;
        if(!ProcessIdToSessionId(GetCurrentProcessId(),&session)||
           !systemlogon::detail::interactiveTokenSid(GetCurrentProcess(),own,session)||
           !protectedPeerImage(GetCurrentProcess(),workerImage))return ERROR_ACCESS_DENIED;
        ColdLogonReceipt receipt(coldReceiptName(slot,demand));
        MemoryHandle stop(CreateEventW(nullptr,TRUE,FALSE,nullptr));
        if(!stop.value)return GetLastError();
        // The two task slots share one child lifetime, not the earlier
        // connection/qualification window. An unpreferred worker must not
        // block the preferred slot before Native can refuse its grant.
        MemoryHandle single(nullptr);
        struct Unlock {HANDLE mutex=nullptr;~Unlock(){if(mutex)ReleaseMutex(mutex);}} lock;
        MemoryHandle child(nullptr);
        DWORD result=ERROR_CANCELLED;
        const auto action=slot==0?WorkerAction::NetworkV15:WorkerAction::NetworkLegacy;
        (void)systemlogon::useWorkerEndpoint(session,stop.value,action,submitted,
            [&](HANDLE owner,const auto&) noexcept {return elevatedInteractiveBroker(owner,session);},
            [&](systemlogon::BorrowedWorkerAction& grant,auto&& confirm) {
                MemoryHandle soft(pinProtected(LR"(C:\SOFT)",true));
                MemoryHandle dir(soft.value?pinProtected(cliDirectory,true):nullptr);
                MemoryHandle image(dir.value?pinProtected(cliImage,false):nullptr);
                if(!image.value){result=ERROR_ACCESS_DENIED;return;}
                auto command=cliCommand(slot);
                const auto lockAfterConfirmation=[&] {
                    if(!confirm())return false;
                    single.value=CreateMutexW(nullptr,FALSE,L"Local\\YeManCC.NetworkLogon.Action.v1");
                    if(!single.value){result=GetLastError();return false;}
                    const auto wait=WaitForSingleObject(single.value,0);
                    if(wait!=WAIT_OBJECT_0&&wait!=WAIT_ABANDONED){result=wait==WAIT_TIMEOUT?ERROR_BUSY:GetLastError();return false;}
                    lock.mutex=single.value;
                    return true;
                };
                // applyNetwork checks sticky revocation and its deadline again
                // after the zero-wait serializer acquisition, before CreateProcess.
                (void)grant.applyNetwork(action,lockAfterConfirmation,[&]{return submitCli(command,child.value,result)!=FALSE;});
            },demand);
        // Submission is terminal for the grant. Preserve Task Scheduler's
        // IgnoreNew lifetime and child exit only after returning the pipe.
        receipt.finish(child.value!=nullptr,result);
        if(!child.value)return result;
        if(WaitForSingleObject(child.value,INFINITE)!=WAIT_OBJECT_0)return GetLastError();
        return GetExitCodeProcess(child.value,&result)?result:GetLastError();
    }catch(...){return ERROR_GEN_FAILURE;}
}
} // namespace ymcc::networklogon
