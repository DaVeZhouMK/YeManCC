#pragma once
#include "../recovery_power_projection.h"
#include "custom_steam_library_paths.h"
#include <iterator>
#include <set>

namespace custom_steam_library::workspacePower {
using namespace ymcc::sleeppower;
inline constexpr std::uint32_t snapshotMagic=0x534D4359u;
struct Snapshot {
    std::uint32_t magic,version,sequence,pid;
    std::uint64_t birth,heartbeat;
    unsigned char reserved[112];
    std::uint32_t exiting,reservedTail;
    RecoveryPowerProjection projection;
    RecoveryPowerBoundary boundary;
    alignas(8) volatile LONG64 publication;
};
static_assert(offsetof(Snapshot,projection)==152&&offsetof(Snapshot,boundary)==224);
static_assert(offsetof(Snapshot,publication)==kRecoveryLivePublicationOffset&&sizeof(Snapshot)==264);

inline bool sameApplicationPackage(const fs::path& image,const fs::path& workspaceRoot) {
    const auto nativeRoot=applicationRootFromExecutable(image);
    const auto equivalent=[&](const fs::path& candidate) {
        std::error_code error;
        return fs::equivalent(nativeRoot,candidate,error)&&!error;
    };
    return equivalent(workspaceRoot)||
        (lower(workspaceRoot.filename().wstring())==L"customsteamlibrary"&&equivalent(workspaceRoot.parent_path()));
}

class CommandPermit final {
    HANDLE process_=nullptr;
    const Snapshot* view_=nullptr;
    RecoveryPowerProjection projection_;
    RecoveryBoundaryTicket ticket_;
    std::uint64_t heartbeat_=0;
    std::string publicationKey_;
    bool alive() const noexcept {return process_&&WaitForSingleObject(process_,0)==WAIT_TIMEOUT;}
    bool fresh() const noexcept {
        const auto tick=GetTickCount64();
        return heartbeat_&&heartbeat_<=tick&&tick-heartbeat_<=3000;
    }
public:
    CommandPermit()=default;
    ~CommandPermit(){if(view_)UnmapViewOfFile(view_);if(process_)CloseHandle(process_);}
    CommandPermit(const CommandPermit&)=delete;
    CommandPermit& operator=(const CommandPermit&)=delete;
    const std::string& publicationKey() const noexcept {return publicationKey_;}
    bool matchesLaunchScope(std::string_view expected) const {
        const auto& power=projection_.power;
        return expected==std::to_string(power.generation)+":"+std::to_string(power.suspendSerial)+":"+
            std::to_string(power.observedNotificationSequence)&&current();
    }
    bool matches(const SharedPowerV1& requested,std::uint64_t boundary) const noexcept {
        return boundary&&boundary==ticket_.serial&&sameRecoveryPowerObservation(projection_.power,requested)&&current();
    }
    // A running worker can sample the live words during an ordinary heartbeat.
    bool workerCurrent() const noexcept {
        return view_&&alive()&&recoveryCommandPublicationCurrent(projection_,ticket_,&view_->publication);
    }
    bool current() const noexcept {
        // A newer heartbeat can keep the same publication alive; it must not
        // replace the publication, generation or boundary captured at ingress.
        if(!view_||!alive())return false;
        const auto first=ReadAcquire(reinterpret_cast<const volatile LONG*>(&view_->sequence));
        if(first&1)return false;
        const auto heartbeat=view_->heartbeat;
        const auto exiting=view_->exiting;
        const auto projection=view_->projection;
        const auto stamp=view_->boundary.publicationStamp;
        std::atomic_thread_fence(std::memory_order_acquire);
        if(first!=ReadAcquire(reinterpret_cast<const volatile LONG*>(&view_->sequence)))return false;
        const auto tick=GetTickCount64();
        return !exiting&&heartbeat>=heartbeat_&&heartbeat<=tick&&tick-heartbeat<=3000&&
            projection.size==sizeof(projection)&&projection.version==1&&stamp==ticket_.serial&&
            sameRecoveryPowerObservation(projection_.power,projection.power)&&
            recoveryCommandPublicationCurrent(projection_,ticket_,&view_->publication)&&alive();
    }
    static std::shared_ptr<const CommandPermit> bind(DWORD pid,const fs::path& root,bool* samePackage=nullptr) {
        if(!pid||root.empty())return {};
        auto permit=std::make_shared<CommandPermit>();
        permit->process_=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
        if(!permit->alive())return {};
        wchar_t path[32768];DWORD length=static_cast<DWORD>(std::size(path));
        if(!QueryFullProcessImageNameW(permit->process_,0,path,&length))return {};
        const fs::path image{std::wstring_view(path,length)};
        if(lower(image.filename().wstring())!=L"yemancc.exe")return {};
        if(!sameApplicationPackage(image,root))return {};
        if(samePackage)*samePackage=true;
        FILETIME born{},exited{},kernel{},user{};
        if(!GetProcessTimes(permit->process_,&born,&exited,&kernel,&user))return {};
        const auto birth=(std::uint64_t{born.dwHighDateTime}<<32)|born.dwLowDateTime;
        const auto name=L"Local\\YeManCC.RecoveryState."+std::to_wstring(pid);
        const HANDLE mapping=OpenFileMappingW(FILE_MAP_READ,FALSE,name.c_str());
        if(!mapping)return {};
        permit->view_=static_cast<const Snapshot*>(MapViewOfFile(mapping,FILE_MAP_READ,0,0,sizeof(Snapshot)));
        CloseHandle(mapping);
        if(!permit->view_)return {};
        const auto& view=*permit->view_;
        const auto* sequence=reinterpret_cast<const volatile LONG*>(&view.sequence);
        const auto first=ReadAcquire(sequence);
        if(first&1)return {};
        const auto magic=view.magic,version=view.version,owner=view.pid,leaving=view.exiting;
        const auto start=view.birth,heartbeat=view.heartbeat;
        permit->projection_=view.projection;
        const auto& boundary=view.boundary;
        const auto boundaryMagic=boundary.magic,boundaryVersion=boundary.version,boundarySize=boundary.size,reserved=boundary.reserved;
        const auto stamp=boundary.publicationStamp;
        std::atomic_thread_fence(std::memory_order_acquire);
        if(first!=ReadAcquire(sequence)||magic!=snapshotMagic||version!=1||owner!=pid||!birth||start!=birth||leaving||
           boundaryMagic!=kRecoveryBoundaryMagic||boundaryVersion!=1||boundarySize!=sizeof(boundary)||reserved)return {};
        permit->heartbeat_=heartbeat;
        permit->ticket_={&boundary.liveSerial,std::make_shared<const std::atomic<bool>>(false),stamp,true};
        permit->publicationKey_=std::to_string(pid)+":"+std::to_string(birth)+":"+std::to_string(stamp)+":"+
            std::to_string(permit->projection_.power.publicationRevision);
        return permit->fresh()&&permit->current()?permit:nullptr;
    }
};

inline std::shared_ptr<const CommandPermit> capture(DWORD parent,const fs::path& root) noexcept {
    try {
        if(parent)return CommandPermit::bind(parent,root);
        struct Search {const fs::path& root;std::set<DWORD> seen;std::shared_ptr<const CommandPermit> match;unsigned owners=0;bool refused=false;};
        Search search{root,{},nullptr};
        const auto visit=[](HWND window,LPARAM param)->BOOL {
            auto& search=*reinterpret_cast<Search*>(param);
            try {
                wchar_t cls[64]{};
                if(GetClassNameW(window,cls,static_cast<int>(std::size(cls)))!=2||std::wstring_view(cls)!=L"QQ"||
                   GetWindow(window,GW_OWNER))return TRUE;
                DWORD pid=0;GetWindowThreadProcessId(window,&pid);
                if(!pid||!search.seen.insert(pid).second)return TRUE;
                bool samePackage=false;
                auto match=CommandPermit::bind(pid,search.root,&samePackage);
                if(!samePackage)return TRUE;
                if(++search.owners==1){search.match=std::move(match);return TRUE;}
            } catch(...) {}
            search.refused=true;return FALSE;
        };
        if(!EnumWindows(visit,reinterpret_cast<LPARAM>(&search))||search.refused)return {};
        return search.match;
    } catch(...) {return {};}
}
}
