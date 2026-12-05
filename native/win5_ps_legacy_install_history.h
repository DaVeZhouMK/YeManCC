#pragma once
#include "win5_ps_return_pnp_timeline.h"
#include <charconv>

namespace ymcc::targetReturn::psLegacyHistory {
enum class Coverage { Missing, Stable, Unavailable };
struct Log { Coverage coverage=Coverage::Unavailable; std::string_view contents; };
enum class Status { Incomplete, Contradicted, Corroborated };
struct Result { Status status=Status::Incomplete; std::uint64_t begin=0,end=0; };

namespace detail {
inline constexpr size_t maxBytes=16*1024*1024, maxRows=1024, maxLine=65536;
inline constexpr std::uint64_t ticksPerMillisecond=10'000;
inline constexpr std::uint64_t maxFromHostBirth=60ULL*1000*ticksPerMillisecond;
inline std::string_view trim(std::string_view s) noexcept {
    const auto first=s.find_first_not_of(" \t\r");
    if(first==s.npos)return {};
    return s.substr(first,s.find_last_not_of(" \t\r")-first+1);
}
inline bool prefix(std::string_view s,std::string_view p) noexcept {return s.substr(0,p.size())==p;}
inline bool guid(std::string_view s) noexcept {
    if(s.size()!=36)return false;
    for(size_t i=0;i<s.size();++i){
        const auto c=s[i];
        if(i==8||i==13||i==18||i==23){if(c!='-')return false;}
        else if(!((c>='0'&&c<='9')||(c>='a'&&c<='f')||(c>='A'&&c<='F')))return false;
    }
    return true;
}
inline bool number(std::string_view s,std::uint64_t& out) noexcept {
    if(s.empty())return false;
    const auto parsed=std::from_chars(s.data(),s.data()+s.size(),out);
    return parsed.ec==std::errc{} && parsed.ptr==s.data()+s.size();
}
inline bool caller(std::string_view s,const Origin& origin) {
    const auto quote=[&](std::string_view& value){
        s=trim(s);if(s.empty()||s.front()!='"')return false;
        s.remove_prefix(1);const auto i=s.find('"');if(i==s.npos)return false;
        value=s.substr(0,i);s.remove_prefix(i+1);return true;
    };
    const auto flag=[&](std::string_view f){
        if(s.empty()||(s.front()!=' '&&s.front()!='\t'))return false;
        s=trim(s);if(!prefix(s,f)||s.size()<=f.size()||(s[f.size()]!=' '&&s[f.size()]!='\t'))return false;
        s.remove_prefix(f.size());return true;
    };
    std::string_view image,pipe,nonce;
    if(!quote(image)||!flag("--pipe")||!quote(pipe)||!flag("--nonce")||!quote(nonce)||
       !flag("--parent-pid")||!guid(nonce))return false;
    const auto slash=image.find_last_of("\\/");
    const auto leaf=image.substr(slash==image.npos?0:slash+1);
    constexpr std::string_view pipePrefix="YEMANINPUTHOST-";
    if(targetReturn::detail::fold(std::string(leaf))!="YEMANINPUTHOST.EXE"||
       pipe.size()!=pipePrefix.size()+36||!guid(pipe.substr(pipePrefix.size()))||
       targetReturn::detail::fold(std::string(pipe))!=std::string(pipePrefix)+targetReturn::detail::fold(origin.runId))return false;
    std::uint64_t pid=0;
    s=trim(s);
    return number(s,pid)&&pid==origin.parent.pid&&s==std::to_string(origin.parent.pid);
}
inline std::optional<SYSTEMTIME> timestamp(std::string_view s) noexcept {
    if(s.size()!=23||s[4]!='/'||s[7]!='/'||s[10]!=' '||s[13]!=':'||s[16]!=':'||s[19]!='.')return {};
    SYSTEMTIME local{};
    WORD* members[]={&local.wYear,&local.wMonth,&local.wDay,&local.wHour,&local.wMinute,&local.wSecond,&local.wMilliseconds};
    constexpr size_t offsets[]={0,5,8,11,14,17,20},lengths[]={4,2,2,2,2,2,3};
    for(size_t i=0;i<std::size(members);++i){
        std::uint64_t value=0;
        if(!number(s.substr(offsets[i],lengths[i]),value))return {};
        *members[i]=static_cast<WORD>(value);
    }
    if(local.wYear<2000||local.wMonth<1||local.wMonth>12||local.wDay<1||local.wDay>31||
       local.wHour>23||local.wMinute>59||local.wSecond>59)return {};
    return local;
}
struct Section {
    enum class Endpoint { Unknown, Root, Child } endpoint=Endpoint::Unknown;
    bool install=false, commandMatches=false, success=false, finished=false, malformed=false;
    unsigned commands=0;
    std::uint64_t begin=0,end=0;
    bool complete() const noexcept {return finished&&!malformed&&begin&&end>=begin;}
    bool matchingInstall() const noexcept {
        return endpoint==Endpoint::Root&&install&&complete()&&success&&commands==1&&commandMatches;
    }
};

// Parse only sections concerning the ledger's exact root or child. An
// unclassified header mentioning either endpoint is itself an ambiguity.
template<class LocalToUtc> bool scan(const Log& log,const AcceptedPsPin& pin,const Origin& origin,
                                      LocalToUtc& utc,std::vector<Section>& rows) {
    if(log.coverage==Coverage::Missing)return log.contents.empty();
    auto text=log.contents;
    if(log.coverage!=Coverage::Stable||text.empty()||text.size()>maxBytes||
       text.back()!='\n'||text.find('\0')!=text.npos)return false;
    const auto root=targetReturn::detail::fold(pin.sdkRootInstanceId);
    const auto child=targetReturn::detail::fold(pin.hidInstanceIds.front());
    std::optional<Section> row;
    const auto flush=[&]{if(row){rows.push_back(*row);row.reset();}};
    while(!text.empty()){
        const auto next=text.find('\n');
        auto ln=trim(text.substr(0,next));text.remove_prefix(next+1);
        if(ln.size()>maxLine||rows.size()>=maxRows)return false;
        if(prefix(ln,">>>")){
            const auto header=trim(ln.substr(3));
            if(prefix(header,"[")){
                flush();
                const auto normalized=targetReturn::detail::fold(std::string(header));
                if(normalized.find(root)==normalized.npos&&normalized.find(child)==normalized.npos)continue;
                row.emplace();
                const auto sep=header.rfind(" - ");
                if(sep==header.npos||header.back()!=']'){row->malformed=true;continue;}
                const auto id=normalized.substr(sep+3,normalized.size()-sep-4);
                if(id==root)row->endpoint=Section::Endpoint::Root;
                else if(id==child)row->endpoint=Section::Endpoint::Child;
                else {row->malformed=true;continue;}
                row->install=header.substr(1,sep-1)=="Device Install (DiInstallDevice)";
                continue;
            }
        }
        if(!row)continue;
        const auto time=[&](std::string_view input){
            const auto local=timestamp(trim(input));
            return local?utc(*local).value_or(0):0;
        };
        const auto marker=ln.size()>=3?trim(ln.substr(3)):std::string_view{};
        constexpr std::string_view start="Section start ",end="Section end ";
        if(prefix(ln,">>>")&&prefix(marker,start)){
            if(row->begin||row->end)row->malformed=true;
            else if(!(row->begin=time(marker.substr(start.size()))))row->malformed=true;
        }else if(prefix(ln,"<<<")&&prefix(marker,end)){
            if(!row->begin||row->end)row->malformed=true;
            else if(!(row->end=time(marker.substr(end.size()))))row->malformed=true;
        }else if(prefix(ln,"cmd:")){
            if(!row->begin||row->end)row->malformed=true;
            if(++row->commands==1)row->commandMatches=caller(ln.substr(4),origin);
            else row->commandMatches=false;
        }else if(prefix(ln,"<<<")){
            const auto status=trim(ln.substr(3));
            if(prefix(status,"[Exit status: ")&&status.back()==']'){
                row->success=status=="[Exit status: SUCCESS]";
                row->finished=true;flush();
            }else row->malformed=true;
        }else if(prefix(ln,">>>"))row->malformed=true;
    }
    flush();
    return rows.size()<maxRows;
}
}

// This is not a creation witness or uninstall authority. The on-disk log and
// current PnP properties can associate an observed installation with a retired
// YMCC run, but exclusion of active owners must come from the actual SDK lease.
template<class LocalToUtc> Result correlate(const Obligation& group,const Log& current,const Log& archive,
        const psPnpTimeline::PairFingerprint& pair,LocalToUtc&& utc) {
    using namespace detail;
    const auto& origin=group.origin;
    if(!group.targetMayExist||!group.paths.empty()||!origin.physicalRoot.empty()||origin.persona!="dualsense-edge"||
       origin.cliWriterProtocol!=1||!group.acceptedPsPin||!targetReturn::detail::pin(*group.acceptedPsPin)||
       group.acceptedPsPin->hidInstanceIds.size()!=1||!psDriverWatch::vendorRoot(group.acceptedPsPin->sdkRootInstanceId)||
       !guid(origin.runId)||!pair.complete()||current.coverage!=Coverage::Stable)return {};
    std::uint64_t birth=0,parentBirth=0;
    if(!number(origin.host.creationTime,birth)||!number(origin.parent.creationTime,parentBirth)||
       !parentBirth||parentBirth>birth||!origin.parent.pid||!origin.host.pid)return {};
    std::vector<Section> active,old;
    if(!scan(current,*group.acceptedPsPin,origin,utc,active)||!scan(archive,*group.acceptedPsPin,origin,utc,old))return {};
    const auto matched=std::find_if(active.begin(),active.end(),[](const auto& r){return r.matchingInstall();});
    const auto conflict=Result{Status::Contradicted};
    if(matched==active.end())return conflict;
    // An incomplete or overlapping prior exact section cannot be placed
    // confidently before this install. Any later same-pair section is a veto.
    if(std::next(matched)!=active.end()||std::any_of(active.begin(),matched,[&](const auto& r){
            return !r.complete()||r.matchingInstall()||r.end>=matched->begin;
        })||std::any_of(old.begin(),old.end(),[&](const auto& r){
            return !r.complete()||r.matchingInstall()||r.end>=matched->begin;
        }))return conflict;
    if(matched->begin<birth||matched->end-birth>maxFromHostBirth)return conflict;
    // SetupAPI stores only whole milliseconds, whereas PnP stores FILETIME.
    const auto inSection=[&](std::uint64_t t){return t>=matched->begin&&(t<=matched->end||t-matched->end<ticksPerMillisecond);};
    if(!inSection(pair.root.first)||!inSection(pair.root.last)||!inSection(pair.child.first)||!inSection(pair.child.last))return conflict;
    return {Status::Corroborated,matched->begin,matched->end};
}
}
