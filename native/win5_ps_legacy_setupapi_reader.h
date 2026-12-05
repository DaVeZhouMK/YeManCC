#pragma once
#include "win5_ps_legacy_install_history.h"
#include "win5_ps_return_owner_observation.h"

namespace ymcc::targetReturn::psLegacyHistory {
enum class FileState { Missing, Present, Changed, Unavailable };
struct FileImage {
    FileState state=FileState::Unavailable;
    std::string bytes;
    std::uint64_t volume=0,index=0,stamp=0;
    bool sameAs(const FileImage& b) const noexcept {
        if(state==FileState::Missing)return b.state==FileState::Missing;
        return state==FileState::Present&&b.state==FileState::Present&&
            volume==b.volume&&index==b.index&&stamp==b.stamp&&bytes==b.bytes;
    }
    Log view() const noexcept {
        if(state==FileState::Present)return {Coverage::Stable,bytes};
        if(state==FileState::Missing)return {Coverage::Missing,{}};
        return {};
    }
};
struct HistoryPair {
    FileImage current, archive;
    bool stable() const noexcept {
        return current.state==FileState::Present&&
            (archive.state==FileState::Present||archive.state==FileState::Missing);
    }
    bool sameAs(const HistoryPair& b) const noexcept {
        return current.sameAs(b.current)&&archive.sameAs(b.archive);
    }
};

// Caller supplies a worker context/deadline. Never call from an input/UI tick.
template<class Port,class Current> HistoryPair readStableHistory(Port& port,Current&& current) {
    if(!current())return {};
    HistoryPair first{port.read(false),{}};
    if(first.current.state!=FileState::Present||!current())return {};
    first.archive=port.read(true);
    if(!first.stable()||!current())return {};
    const auto archived=port.read(true);
    if(!first.archive.sameAs(archived)||!current())return {};
    const auto active=port.read(false);
    if(!first.current.sameAs(active)||!current())return {};
    return first;
}

struct SystemLogPort {
    FileImage read(bool archive) const {
        wchar_t root[MAX_PATH+1]{};
        const auto n=GetWindowsDirectoryW(root,static_cast<UINT>(std::size(root)));
        if(n==0||n>=std::size(root))return {};
        const auto path=std::wstring(root,n)+(archive?L"\\INF\\setupapi.dev.log.bak":L"\\INF\\setupapi.dev.log");
        struct Handle {
            HANDLE value=INVALID_HANDLE_VALUE;
            ~Handle(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}
        } file{CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,
                           nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr)};
        if(file.value==INVALID_HANDLE_VALUE)
            return {GetLastError()==ERROR_FILE_NOT_FOUND?FileState::Missing:FileState::Unavailable};
        if(GetFileType(file.value)!=FILE_TYPE_DISK)return {};
        const auto join=[](DWORD high,DWORD low){return (std::uint64_t(high)<<32)|low;};
        const auto identity=[&](BY_HANDLE_FILE_INFORMATION& info){
            return GetFileInformationByHandle(file.value,&info)&&
                !(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT));
        };
        BY_HANDLE_FILE_INFORMATION begin{},end{};
        if(!identity(begin)||begin.nFileSizeHigh||!begin.nFileSizeLow||begin.nFileSizeLow>detail::maxBytes)return {};
        FileImage image{FileState::Present,std::string(begin.nFileSizeLow,'\0'),begin.dwVolumeSerialNumber,
            join(begin.nFileIndexHigh,begin.nFileIndexLow),join(begin.ftLastWriteTime.dwHighDateTime,begin.ftLastWriteTime.dwLowDateTime)};
        if(!image.index||!image.stamp)return {};
        size_t done=0;
        while(done<image.bytes.size()){
            DWORD count=0;
            if(!ReadFile(file.value,image.bytes.data()+done,static_cast<DWORD>(image.bytes.size()-done),&count,nullptr))return {};
            if(!count)return {FileState::Changed};
            done+=count;
        }
        if(!identity(end)||end.nFileSizeHigh||end.nFileSizeLow!=begin.nFileSizeLow||
           end.dwVolumeSerialNumber!=begin.dwVolumeSerialNumber||join(end.nFileIndexHigh,end.nFileIndexLow)!=image.index||
           join(end.ftLastWriteTime.dwHighDateTime,end.ftLastWriteTime.dwLowDateTime)!=image.stamp)return {FileState::Changed};
        return image;
    }
};

// SetupAPI local time has no offset. Only a zone with no transitions for the
// log's year can supply an unambiguous value; the PnP UTC stamps still have to
// agree independently with the resulting section window.
struct FixedZoneUtc {
    DYNAMIC_TIME_ZONE_INFORMATION zone{};
    bool initialized=GetDynamicTimeZoneInformation(&zone)!=TIME_ZONE_ID_INVALID;
    std::optional<std::uint64_t> operator()(const SYSTEMTIME& local) {
        if(!initialized)return {};
        TIME_ZONE_INFORMATION rules{};
        if(!GetTimeZoneInformationForYear(local.wYear,&zone,&rules)||
           rules.StandardDate.wMonth||rules.DaylightDate.wMonth)return {};
        FILETIME wall{};
        if(!SystemTimeToFileTime(&local,&wall))return {};
        const auto offset=std::int64_t(rules.Bias);
        if(offset<-14*60||offset>14*60)return {};
        const auto localTicks=(std::uint64_t(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
        const auto utc=static_cast<std::int64_t>(localTicks)+offset*60*10'000'000;
        if(utc<=0)return {};
        return static_cast<std::uint64_t>(utc);
    }
};

enum class OwnerState { Unknown, ForeignOrActive, ExactHistoricalClaimAbsent };
inline OwnerState classifyOwnerObservation(const psOwnerEvidence::Binding& binding,const nlohmann::json& observation) {
    using S=OwnerState;
    try{
        if(!observation.is_object()||observation.at("registryStatus")!="observation-returned"||
           observation.at("win32Error")!=ERROR_SUCCESS)return S::Unknown;
        const auto& matches=observation.at("matches");
        if(!matches.is_array()||matches.empty())return S::Unknown;
        for(const auto& match:matches){
            if(match.at("claim")=="observed-held"||match.at("match")=="same-instance-other-or-unknown-host")
                return S::ForeignOrActive;
        }
        if(matches.size()!=1)return S::Unknown;
        const auto& match=matches.front();
        return match.at("match")=="historical-host-and-instance"&&match.at("claim")=="not-found"&&
            match.at("claimWin32Error")==ERROR_FILE_NOT_FOUND&&match.at("ownerPid")==binding.origin.host.pid&&
            match.at("ownerBirth100ns")==binding.origin.host.creationTime&&
            targetReturn::detail::fold(match.at("matchedHistoricalInstance").get<std::string>())==
                targetReturn::detail::fold(binding.pin.sdkRootInstanceId)?S::ExactHistoricalClaimAbsent:S::Unknown;
    }catch(const nlohmann::json::exception&){return S::Unknown;}
}
enum class Assessment { Deferred, Contradicted, Corroborated };
struct Readback {
    Assessment state=Assessment::Deferred;
    std::optional<psPnpTimeline::PairFingerprint> fingerprint;
};

// The worker's current check must cover the exact ledger, proven retired
// writers and the held SDK lease. An absent owner pipe alone is not process
// death. This readback does not arm a restart fence or dispatch device work.
template<class Port,class History,class LocalToUtc,class Current,class Owner>
Readback readRetiredCandidate(const Obligation& group,Port& pnp,History& history,LocalToUtc&& utc,
                              Current&& current,Owner&& owner) {
    if(!current()||!group.acceptedPsPin||!group.targetMayExist||group.origin.persona!="dualsense-edge"||
       group.origin.cliWriterProtocol!=1||!group.paths.empty()||!group.origin.physicalRoot.empty())return {};
    const auto& pin=*group.acceptedPsPin;
    if(!targetReturn::detail::pin(pin)||pin.hidInstanceIds.size()!=1||!psDriverWatch::vendorRoot(pin.sdkRootInstanceId))return {};
    const auto ownership=[&](){return current()&&owner()==OwnerState::ExactHistoricalClaimAbsent&&current();};
    if(!ownership())return {};
    const auto first=psPnpTimeline::readExactPair(pnp,pin);
    if(!first||!current())return {};
    const auto evidence=readStableHistory(history,current);
    if(!evidence.stable()||!current())return {};
    const auto result=correlate(group,evidence.current.view(),evidence.archive.view(),first->fingerprint,utc);
    if(!current()||result.status==Status::Incomplete)return {};
    if(result.status==Status::Contradicted)return {Assessment::Contradicted,{}};
    if(!ownership())return {};
    const auto repeated=readStableHistory(history,current);
    if(!evidence.sameAs(repeated)||!current())return {};
    const auto last=psPnpTimeline::readExactPair(pnp,pin);
    if(!psPnpTimeline::sameInstallationAcrossReadbacks(first->fingerprint,first,last)||!ownership())return {};
    return {Assessment::Corroborated,first->fingerprint};
}
}
