// Include once after the retired #if 0 block, before ipc_cmd_async.
// Existing main.cpp dependencies (no new worker/background hooks):
// struct RunOut { std::string out; DWORD exitCode; bool ran; };
// static RunOut runCapture(const std::wstring&, DWORD, const std::function<bool()>& = {});
// static std::wstring U2W(const std::string&); static std::string W2U(const std::wstring&);
// Existing HardwareWriteLease(const char*) guards shared hardware write ownership.
// Evidence source configuration/lifetime belongs exclusively to the parent source owner.
#include "sleep_static_wake_policy.h"
#include "sleep_static_wake_receipt.h"
#include "sleep_static_wake_schedule.h"
#include "process_inventory.h"
#include <windows.h>
#include <tlhelp32.h>
#include <winsvc.h>
#include <setupapi.h>
#include <cfgmgr32.h>
#include <devquery.h>
#pragma comment(lib,"onecore.lib")
#include <powrprof.h>
#include <shlobj.h>
#include <aclapi.h>
#include <sddl.h>
#include <chrono>
#include <ctime>
#include <mutex>
#include <map>
#include <memory>
#include <set>
#include <unordered_set>
#include <sstream>
#pragma comment(lib,"advapi32.lib")
#pragma comment(lib,"setupapi.lib")
#pragma comment(lib,"cfgmgr32.lib")
#pragma comment(lib,"powrprof.lib")
#pragma comment(lib,"shell32.lib")
#pragma comment(lib,"ole32.lib")
static bool sgAbnormalSourceReady(); // read-only; implemented by the parent

// One automatic worker, from preflight status to the locked scan. No cross-run cache.
struct SwScanJournal {
    std::string bytes;
    json document;
};

namespace ymcc { namespace staticwake { namespace native {
static constexpr GUID sleepGroup={0x238c9fa8,0x0aad,0x41ed,{0x83,0xf4,0x97,0xbe,0x24,0x2c,0x8f,0x20}};
static constexpr GUID rtcWake={0xbd3b718a,0x0680,0x4d9d,{0x8a,0xb2,0xe1,0xd2,0xb4,0xac,0x80,0x6d}};
static constexpr GUID systemButton={0x4afa3d53,0x74a7,0x11d0,{0xbe,0x5e,0,0xa0,0xc9,0x06,0x28,0x57}};
inline std::wstring lower(std::wstring s) {
    if(s.empty())return s;
    std::wstring out(s.size(),L'\0');
    if(LCMapStringEx(LOCALE_NAME_INVARIANT,LCMAP_LOWERCASE,s.data(),static_cast<int>(s.size()),out.data(),static_cast<int>(out.size()),nullptr,nullptr,0)!=static_cast<int>(s.size()))return {};
    return out;
}
inline std::string keyName(const std::string& s) {
    // Software callers with plain printable ASCII have the same invariant
    // lowercase spelling as the registry and command output parsers.
    std::string folded;
    folded.reserve(s.size());
    for(unsigned char c:s) {
        if(c<32||c>126)return W2U(lower(U2W(s)));
        folded.push_back(static_cast<char>(c>='A'&&c<='Z'?c-'A'+'a':c));
    }
    return folded;
}
inline bool argValid(const std::string& s) {
    return !s.empty()&&s.size()<32700&&std::none_of(s.begin(),s.end(),[](unsigned char c){return c<32;});
}
// Microsoft C/C++ argv quoting. No cmd.exe, shell operators or interpolated shell.
inline std::wstring quote(const std::wstring& arg) {
    std::wstring out=L"\"";std::size_t slashes=0;
    for(wchar_t c:arg) {
        if(c==L'\\'){++slashes;continue;}
        out.append(slashes*(c==L'"'?2:1),L'\\');slashes=0;
        if(c==L'"')out.push_back(L'\\');out.push_back(c);
    }
    out.append(slashes*2,L'\\');out.push_back(L'"');return out;
}
inline std::string_view takeOutputLine(std::string_view& remaining) {
    constexpr std::string_view whitespace=" \t\r\n";
    const auto newline=remaining.find('\n');
    const auto line=remaining.substr(0,newline);
    remaining.remove_prefix(newline==std::string_view::npos?remaining.size():newline+1);
    const auto first=line.find_first_not_of(whitespace);
    if(first==std::string_view::npos)return {};
    return line.substr(first,line.find_last_not_of(whitespace)-first+1);
}
inline std::vector<std::string> lines(const std::string& text) {
    std::vector<std::string> out;
    std::string_view remaining(text);
    while(!remaining.empty()) {
        const auto line=takeOutputLine(remaining);
        if(!line.empty())out.emplace_back(line);
    }
    return out;
}
inline bool decode(const std::string& bytes,std::string& out) {
    if(bytes.empty()){out.clear();return true;}
    const bool utf16le=bytes.compare(0,2,"\xFF\xFE")==0;
    if(utf16le||(bytes.size()>2&&bytes[1]==0)) {
        const std::size_t offset=utf16le?2:0;
        if((bytes.size()-offset)%2)return false;
        std::wstring w;
        for(std::size_t i=offset;i+1<bytes.size();i+=2)w.push_back(static_cast<wchar_t>(static_cast<unsigned char>(bytes[i])|(static_cast<unsigned>(static_cast<unsigned char>(bytes[i+1]))<<8)));
        if(!w.empty()&&w.back()==0)w.pop_back();
        if(w.find(L'\0')!=std::wstring::npos)return false;
        if(!w.empty()&&!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,w.data(),
            static_cast<int>(w.size()),nullptr,0,nullptr,nullptr))return false;
        out=W2U(w);return w.empty()||!out.empty();
    }
    const int byteCount=static_cast<int>(bytes.size());
    if(bytes.find('\0')!=std::string::npos)return false;
    // Consume one stream signature only. Never normalize individual device labels.
    const bool utf8Bom=bytes.compare(0,3,"\xEF\xBB\xBF")==0;
    if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,bytes.data(),byteCount,nullptr,0)) {
        out.assign(bytes,utf8Bom?3:0,std::string::npos);
        return true;
    }
    if(utf8Bom)return false;
    const UINT cp=GetOEMCP();
    const int n=MultiByteToWideChar(cp,0,bytes.data(),byteCount,nullptr,0);
    if(!n)return false;
    std::wstring w(static_cast<std::size_t>(n),L'\0');
    if(!MultiByteToWideChar(cp,cp==CP_UTF8?MB_ERR_INVALID_CHARS:0,bytes.data(),static_cast<int>(bytes.size()),w.data(),n))return false;
    out=W2U(w);return out.find('\0')==std::string::npos;
}
// Never decode undocumented registry bit masks. Token listing must be complete,
// including all three invariant section names, or software mutation fails closed.
inline bool parseOverrides(const std::string& text,std::map<std::string,Json>& out,std::string& error,
                           const std::unordered_set<std::string>* callerNames,
                           const std::function<bool(std::string&)>& current,Json* mismatch=nullptr) {
    if(mismatch)*mismatch=nullptr;
    if(!callerNames){error="override-caller-name-evidence-required";return false;}
    std::string section,key;std::set<std::string> sections;
    std::map<std::string,Json> parsed;
    std::string_view input(text);
    unsigned rows=0;
    while(!input.empty()) {
        // Check revocation during parsing, including runs of empty lines.
        if(rows++%32==0&&!current(error))return false;
        const auto line=takeOutputLine(input);
        if(line.empty())continue;
        if(line.front()=='['&&line.back()==']') {
            section=line.substr(1,line.size()-2);
            if((section!="PROCESS"&&section!="SERVICE"&&section!="DRIVER")||!sections.insert(section).second){error="override-sections-unsupported-or-duplicate";return false;}
            continue;
        }
        if(section.empty()){error="override-preamble-unrecognized";return false;}
        // At most three possible token splits, resolved against independent
        // registry NAME evidence. A caller ending in SYSTEM is never guessed.
        // Keep the previous lexicographic order in the published JSON array.
        constexpr const char* flagNames[]={"AWAYMODE","DISPLAY","SYSTEM"};
        auto remaining=line;
        // Reuse the candidate buffer. The registry set owns the match
        // until this row is validated, even if a later split shortens key.
        key.clear();
        const std::string* match=nullptr;
        bool ascii=true;
        unsigned flags=0,matchedFlags=0,matches=0;
        for(unsigned split=0;split<3;++split) {
            const auto last=remaining.find_last_of(" \t");if(last==std::string::npos)break;
            unsigned flagBit=0;
            for(unsigned i=0;i<3;++i) {
                if(remaining.compare(last+1,std::string::npos,flagNames[i])==0) {
                    flagBit=1u<<i;
                    break;
                }
            }
            if(!flagBit||(flags&flagBit))break;
            flags|=flagBit;
            // Each split shortens the same caller prefix.
            const auto prefixEnd=last==0?std::string::npos:
                remaining.find_last_not_of(" \t\r\n",last-1);
            remaining=remaining.substr(0,prefixEnd==std::string::npos?0:prefixEnd+1);
            if(split==0) {
                // Match overrideNameKey's ASCII folding once. For Unicode,
                // keep the exact Windows mapping of each candidate separately.
                key.reserve(section.size()+1+remaining.size());
                key.append(section).push_back('\n');
                for(unsigned char c:remaining) {
                    if(c>127||c==0){ascii=false;break;}
                    key.push_back(static_cast<char>(c>='A'&&c<='Z'?c-'A'+'a':c));
                }
            }
            if(!ascii)key=section+"\n"+keyName(std::string(remaining));
            else key.resize(section.size()+1+remaining.size());
            const auto found=callerNames->find(key);
            if(found==callerNames->end())continue;
            ++matches;match=&*found;matchedFlags=flags;
        }
        // Only publish classification and counts, never caller text or paths.
        const auto reject=[&](const char* reason) {
            if(mismatch)*mismatch={{"reason",reason},{"section",section},{"line",rows},
                {"registryNames",callerNames->size()},{"matchedRows",parsed.size()},
                {"nonAscii",std::any_of(line.begin(),line.end(),[](unsigned char c){return c>127;})}};
            error="override-name-evidence-ambiguous-or-mismatched";return false;
        };
        if(matches!=1)return reject(matches?"multiple-prefixes":!flags?"no-recognized-flag":"no-registry-match");
        const auto insertion=parsed.lower_bound(*match);
        if(insertion!=parsed.end()&&insertion->first==*match)return reject("duplicate-caller");
        Json parsedFlags=Json::array();
        parsedFlags.get_ref<Json::array_t&>().reserve(3);
        for(unsigned i=0;i<3;++i) {
            if(matchedFlags&(1u<<i))parsedFlags.push_back(flagNames[i]);
        }
        parsed.emplace_hint(insertion,*match,std::move(parsedFlags));
    }
    if(!current(error))return false;
    if(sections!=std::set<std::string>{"PROCESS","SERVICE","DRIVER"}){error="override-snapshot-incomplete-or-localized";return false;}
    if(parsed.size()!=callerNames->size()){error="override-registry-name-and-CLI-snapshot-differ";return false;}
    out.swap(parsed);
    return true;
}
struct Node {DEVINST dn=0;std::wstring id,service,hardware;std::set<std::wstring> labels;};
struct Inventory {std::vector<Node> nodes;std::set<DEVINST> protectedNodes;DEVINST root=0;bool protectionReady=false;
    std::set<std::wstring> unresolvedBases;
};
inline std::size_t numberedBaseEnd(const std::wstring& label) {
    const auto suffix=label.rfind(L" (");
    return suffix!=std::wstring::npos&&suffix>0&&label.back()==L')'&&label.size()>suffix+3&&
        label.find_first_not_of(L"0123456789",suffix+2)==label.size()-1?suffix:std::wstring::npos;
}
inline bool numberedConflict(const Node& node,const std::set<std::wstring>& bases) {
    if(bases.empty())return false;
    for(const auto& label:node.labels){
        if(bases.contains(label))return true;
        const auto end=numberedBaseEnd(label);
        if(end!=std::wstring::npos&&bases.contains(label.substr(0,end)))return true;
    }
    return false;
}
inline const Node* lookupDeviceLabel(const Inventory& inv,const std::wstring& label,const char** blocker,bool* known=nullptr) {
    const Node* match=nullptr;
    for(const auto& n:inv.nodes)if(n.labels.count(label)){
        if(match){if(blocker)*blocker="device-label-not-unique";return nullptr;}
        match=&n;
        if(known)*known=true;
    }
    if(!match&&blocker)*blocker="device-label-not-found";
    return match;
}
inline const Node* resolveDeviceLabel(const Inventory& inv,const std::string& name,const char** blocker=nullptr) {
    return lookupDeviceLabel(inv,lower(U2W(name)),blocker);
}
// Report only the reason for rejection, never the name or instance ID. The
// exact-one name match AND original ID still gate both the read and the write.
inline const Node* confirmDeviceTarget(const Inventory& inv,const std::string& name,const std::string& instanceId,std::string& e) {
    const char* blocker=nullptr;
    const auto* node=resolveDeviceLabel(inv,name,&blocker);
    const auto original=lower(U2W(instanceId));
    if(!node){
        e=blocker;
        if(e=="device-label-not-found"&&!original.empty()&&
           std::any_of(inv.nodes.begin(),inv.nodes.end(),[&](const Node& candidate){return lower(candidate.id)==original;}))
            e="device-instance-present-original-label-missing";
        return nullptr;
    }
    if(original.empty()||lower(node->id)!=original){e="device-instance-id-mismatch";return nullptr;}
    return node;
}
// Only a successful command may supply this snapshot. A real inventory label
// always wins over a supported localized empty-list marker; no other locale is guessed.
inline bool emptyArmedList(const std::vector<std::string>& ls,const Inventory& inv) {
    if(ls.size()!=1)return false;
    const bool supported=ls.front()=="NONE"||ls.front()=="\xE6\x97\xA0";
    if(!supported)return false;
    const auto label=lower(U2W(ls.front()));
    return std::none_of(inv.nodes.begin(),inv.nodes.end(),[&](const Node& node){return node.labels.count(label)!=0;});
}
inline bool parseArmed(const std::string& text,const Inventory& inv,std::set<std::string>& names,std::string& e,
                       std::vector<std::string>* validatedLines=nullptr,std::vector<const Node*>* validatedNodes=nullptr,
                       std::set<std::wstring>* unresolved=nullptr) {
    std::set<std::wstring> blocked;
    auto ls=lines(text);
    if(ls.empty()){e="wake-armed-empty-output-unproven";return false;}
    if(text.find('\0')!=std::string::npos){e="wake-armed-embedded-nul";return false;}
    if(emptyArmedList(ls,inv)){
        names.clear();
        if(validatedLines)validatedLines->clear();
        if(validatedNodes)validatedNodes->clear();
        if(unresolved)unresolved->clear();
        return true;
    }
    std::set<std::string> parsed;
    std::vector<const Node*> resolved;
    if(validatedNodes)resolved.reserve(ls.size());
    for(const auto& name:ls) {
        if(!argValid(name)){e="wake-armed-invalid-label-format";return false;}
        const int inputLength=static_cast<int>(name.size());
        const int wideLength=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,name.data(),inputLength,nullptr,0);
        if(!wideLength){e="wake-armed-invalid-utf8";return false;}
        std::wstring wide(static_cast<std::size_t>(wideLength),L'\0');
        if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,name.data(),inputLength,wide.data(),wideLength)!=wideLength){
            e="wake-armed-label-conversion-failed";return false;
        }
        const auto label=lower(std::move(wide));
        auto key=W2U(label);
        bool known=false;
        if(validatedNodes)resolved.push_back(lookupDeviceLabel(inv,label,nullptr,&known));
        else known=std::any_of(inv.nodes.begin(),inv.nodes.end(),[&](const Node& node){return node.labels.count(label)!=0;});
        if(key.empty()){e="wake-armed-label-conversion-failed";return false;}
        if(!known){
            // A numeric suffix is never an ID. Only consumers that carry
            // the quarantine through target validation can keep unrelated rows.
            const auto suffix=numberedBaseEnd(label);
            bool baseKnown=false;
            if(suffix!=std::wstring::npos)lookupDeviceLabel(inv,label.substr(0,suffix),nullptr,&baseKnown);
            if(!baseKnown||!unresolved){
                e=baseKnown?"wake-armed-numbered-label-base-known":"wake-armed-label-not-in-inventory";
                return false;
            }
            blocked.insert(label.substr(0,suffix));
            continue;
        }
        parsed.insert(std::move(key)); // Unrelated duplicate labels are harmless; target resolution is unique.
    }
    if(unresolved){
        for(auto& node:resolved)if(node&&numberedConflict(*node,blocked))node=nullptr;
        *unresolved=std::move(blocked);
    }
    names=std::move(parsed);
    if(validatedLines)*validatedLines=std::move(ls);
    if(validatedNodes)*validatedNodes=std::move(resolved);
    return true;
}
// Fresh write-boundary reads can reject a missing or replaced device using
// inventory alone. Never let that target-specific failure seed the shared cache.
struct DeviceObservation {Inventory inventory;std::set<std::string> armedNames;};
inline bool readDeviceArmedState(const DeviceObservation& snapshot,const Node& target,
                                 bool& armed,std::string& error) {
    if(numberedConflict(target,snapshot.inventory.unresolvedBases)){
        error="wake-armed-numbered-label-base-known";
        return false; // Neither armed nor disarmed is proven for this instance.
    }
    bool ambiguousAlias=false;
    for(const auto& label:target.labels) {
        const auto labelKey=W2U(label);
        if(!snapshot.armedNames.contains(labelKey))continue;
        if(resolveDeviceLabel(snapshot.inventory,labelKey)==&target) {
            armed=true;
            return true;
        }
        ambiguousAlias=true;
    }
    if(ambiguousAlias) {
        error="wake-armed-target-alias-ambiguous";
        return false;
    }
    armed=false;
    return true;
}
inline bool readDeviceArmedState(const DeviceObservation& snapshot,const std::string& name,
                                 const std::string& instanceId,bool& armed,std::string& error) {
    const auto* target=confirmDeviceTarget(snapshot.inventory,name,instanceId,error);
    return target&&readDeviceArmedState(snapshot,*target,armed,error);
}
template<class LoadInventory,class LoadArmed>
const Node* refreshDeviceTarget(ObservationCache<DeviceObservation>& cache,std::uint64_t now,
                                const std::string& name,const std::string& instanceId,
                                LoadInventory loadInventory,LoadArmed loadArmed,std::string& error) {
    bool rejectedTarget=false;
    std::size_t targetIndex=0;
    const bool ok=cache.refresh(now,[&](DeviceObservation& snapshot,std::string& why) {
        if(!loadInventory(snapshot.inventory,why))return false;
        const auto* target=confirmDeviceTarget(snapshot.inventory,name,instanceId,why);
        if(!target) {
            rejectedTarget=true;
            return false;
        }
        // Use the same confirmed node after the cache takes the inventory.
        targetIndex=static_cast<std::size_t>(target-snapshot.inventory.nodes.data());
        return loadArmed(snapshot.inventory,snapshot.armedNames,why);
    },error);
    if(rejectedTarget)cache.invalidate();
    return ok?&cache.value().inventory.nodes[targetIndex]:nullptr;
}
inline std::wstring property(HDEVINFO list,SP_DEVINFO_DATA& dev,DWORD prop) {
    ULONG cmProperty=0;
    switch(prop) {
    case SPDRP_SERVICE: cmProperty=CM_DRP_SERVICE;break;
    case SPDRP_HARDWAREID: cmProperty=CM_DRP_HARDWAREID;break;
    case SPDRP_FRIENDLYNAME: cmProperty=CM_DRP_FRIENDLYNAME;break;
    case SPDRP_DEVICEDESC: cmProperty=CM_DRP_DEVICEDESC;break;
    default: break;
    }
    const auto query=[&](DWORD* type,BYTE* data,DWORD capacity,DWORD* required) -> CONFIGRET {
        if(!cmProperty) {
            if(SetupDiGetDeviceRegistryPropertyW(list,&dev,prop,type,data,capacity,required))return CR_SUCCESS;
            return GetLastError()==ERROR_INSUFFICIENT_BUFFER?CR_BUFFER_SMALL:CR_FAILURE;
        }
        ULONG length=capacity,kind=0;
        const auto result=CM_Get_DevNode_Registry_PropertyW(dev.DevInst,cmProperty,&kind,data,&length,0);
        *type=kind;if(required)*required=length;
        return result;
    };
    constexpr DWORD smallBytes=512,maxBytes=131072;
    wchar_t inlineBuffer[smallBytes/sizeof(wchar_t)+2]{};
    auto* w=inlineBuffer;
    DWORD type=0,bytes=0,capacity=smallBytes;
    auto result=query(&type,reinterpret_cast<BYTE*>(w),capacity,&bytes);
    std::vector<wchar_t> large;
    if(result==CR_BUFFER_SMALL&&bytes>capacity&&bytes<=maxBytes) {
        capacity=bytes;
        large.resize((capacity+sizeof(wchar_t)-1)/sizeof(wchar_t)+2);
        w=large.data();
        result=query(&type,reinterpret_cast<BYTE*>(w),capacity,&bytes);
    }
    if(result!=CR_SUCCESS||!bytes||bytes>capacity||(type!=REG_SZ&&type!=REG_MULTI_SZ&&type!=REG_EXPAND_SZ))return {};
    // Keep the former zero padding for unterminated property strings.
    w[(bytes+sizeof(wchar_t)-1)/sizeof(wchar_t)]=L'\0';
    if(type!=REG_MULTI_SZ)return w;
    std::wstring all;
    // Borrow each ID from the padded property buffer until the append.
    for(std::size_t i=0;i<bytes/sizeof(wchar_t)&&w[i];) {
        const auto length=std::char_traits<wchar_t>::length(w+i);
        all.append(w+i,length);
        all.push_back(L';');
        i+=length+1;
    }
    return all;
}
// A localized description can be expensive to resolve. Only the complete
// indirect resource string is reusable, never a device ID or friendly name.
inline std::wstring indirectDescription(const wchar_t* id) {
    const DEVPROPCOMPKEY key{DEVPKEY_Device_DeviceDesc,DEVPROP_STORE_SYSTEM,nullptr};
    ULONG count=0;
    const DEVPROPERTY* props=nullptr;
    if(FAILED(DevGetObjectProperties(DevObjectTypeDevice,id,DevQueryFlagNone,1,&key,&count,&props)))return {};
    struct Release {
        ULONG n;
        const DEVPROPERTY* data;
        ~Release(){DevFreeObjectProperties(n,data);}
    } release{count,props};
    if(count!=1||!props||props->Type!=DEVPROP_TYPE_STRING_INDIRECT||!props->Buffer||
       props->BufferSize<2*sizeof(wchar_t)||props->BufferSize>4096||props->BufferSize%sizeof(wchar_t))return {};
    const auto* text=static_cast<const wchar_t*>(props->Buffer);
    const auto units=props->BufferSize/sizeof(wchar_t);
    if(text[0]!=L'@'||wcsnlen(text,units)!=units-1)return {};
    return {text,units-1};
}
inline bool virtualOrFan(const Node& n) {
    const auto h=lower(n.hardware),s=lower(n.service);
    return s==L"vigembus"||s==L"vjoy"||s==L"hidhide"||h.find(L"vigem")!=std::wstring::npos||h.find(L"pnp0c0b")!=std::wstring::npos;
}
inline bool excluded(const Node& n) {
    const auto id=lower(n.id);
    return virtualOrFan(n)||id.rfind(L"root\\",0)==0||id.rfind(L"swd\\",0)==0;
}
inline std::string winError(const char* operation) {return std::string(operation)+":"+std::to_string(GetLastError());}
// Both directory and journal file require a protected, administrator/SYSTEM-only
// owner and DACL. Directory traversal privilege cannot substitute for file ACLs.
static constexpr const wchar_t* journalSecuritySddl=L"O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)";
inline bool trustedJournalSecurity(PSECURITY_DESCRIPTOR sd) {
    if(!sd||!IsValidSecurityDescriptor(sd))return false;
    PSID owner=nullptr;BOOL defaulted=FALSE,present=FALSE;PACL acl=nullptr;
    BYTE admin[SECURITY_MAX_SID_SIZE]{},system[SECURITY_MAX_SID_SIZE]{};DWORD adminSize=sizeof(admin),systemSize=sizeof(system);
    if(!CreateWellKnownSid(WinBuiltinAdministratorsSid,nullptr,admin,&adminSize)||!CreateWellKnownSid(WinLocalSystemSid,nullptr,system,&systemSize)||
        !GetSecurityDescriptorOwner(sd,&owner,&defaulted)||!owner||!IsValidSid(owner)||
        (!EqualSid(owner,admin)&&!EqualSid(owner,system))||!GetSecurityDescriptorDacl(sd,&present,&acl,&defaulted)||!present||!acl||!IsValidAcl(acl)||!acl->AceCount)return false;
    SECURITY_DESCRIPTOR_CONTROL control=0;DWORD revision=0;
    if(!GetSecurityDescriptorControl(sd,&control,&revision)||!(control&SE_DACL_PROTECTED))return false;
    for(DWORD index=0;index<acl->AceCount;++index) {
        void* ace=nullptr;if(!GetAce(acl,index,&ace))return false;
        const auto* header=static_cast<const ACE_HEADER*>(ace);
        if(header->AceType!=ACCESS_ALLOWED_ACE_TYPE||header->AceSize<sizeof(ACCESS_ALLOWED_ACE))return false;
        const auto* allowed=static_cast<const ACCESS_ALLOWED_ACE*>(ace);PSID sid=const_cast<DWORD*>(&allowed->SidStart);
        if(!IsValidSid(sid)||(!EqualSid(sid,admin)&&!EqualSid(sid,system)))return false;
    }
    return true;
}
inline std::string overrideNameKey(const wchar_t* name,std::size_t length,const std::string& type) {
    if(!length||length>=32700)return {};
    std::string combined=type+"\n";
    combined.reserve(combined.size()+length);
    for(std::size_t i=0;i<length;++i) {
        const auto c=name[i];
        if(c<32)return {};
        if(c>127) {
            // Preserve the original UTF-8 validation and invariant case mapping.
            const auto caller=W2U(std::wstring(name,length));
            if(!argValid(caller))return {};
            const auto normalized=keyName(caller);
            if(normalized.empty())return {};
            return type+"\n"+normalized;
        }
        combined.push_back(static_cast<char>((c>=L'A'&&c<=L'Z')?c-L'A'+L'a':c));
    }
    return combined;
}
inline constexpr wchar_t overrideRegistryPath[]=L"SYSTEM\\CurrentControlSet\\Control\\Power\\PowerRequestOverride";
class OverrideChangeWatch {
    HKEY key_=nullptr;
    HANDLE event_=nullptr;
public:
    OverrideChangeWatch()=default;
    OverrideChangeWatch(const OverrideChangeWatch&)=delete;
    OverrideChangeWatch& operator=(const OverrideChangeWatch&)=delete;
    ~OverrideChangeWatch(){reset();}
    void reset() noexcept {
        if(key_){RegCloseKey(key_);key_=nullptr;}
        if(event_){CloseHandle(event_);event_=nullptr;}
    }
    void arm(HKEY hive=HKEY_LOCAL_MACHINE,const wchar_t* path=overrideRegistryPath) noexcept {
        reset();
        if(RegOpenKeyExW(hive,path,0,KEY_NOTIFY|KEY_WOW64_64KEY,&key_)!=ERROR_SUCCESS)return;
        event_=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        if(!event_||RegNotifyChangeKeyValue(key_,TRUE,REG_NOTIFY_CHANGE_NAME|REG_NOTIFY_CHANGE_LAST_SET|
            REG_NOTIFY_THREAD_AGNOSTIC,event_,TRUE)!=ERROR_SUCCESS)reset();
    }
    bool armed() const noexcept {return event_!=nullptr;}
    bool unchanged() const noexcept {return event_&&WaitForSingleObject(event_,0)==WAIT_TIMEOUT;}
};
struct Native {
    using Overrides=std::map<std::string,Json>;
    ObservationCache<Overrides> softwareObservation;
    OverrideChangeWatch softwareWatch;
    SoftwareSnapshotCircuit softwareCircuit; // reset ONLY at independent operation boundary
    ObservationCache<DeviceObservation> deviceObservation;
    struct WorkTiming {
        std::uint64_t calls=0,elapsedMs=0;
        Json evidence() const {return {{"calls",calls},{"elapsedMs",elapsedMs}};}
    };
    struct WorkSample {
        WorkTiming& total;
        const std::uint64_t started=GetTickCount64();
        ~WorkSample() {++total.calls;total.elapsedMs+=GetTickCount64()-started;}
    };
    WorkTiming planningSnapshots,strictSnapshots,writeWork,journalWork;
    WorkTiming snapshotNames,snapshotCommand,snapshotParse;
    Json overrideMismatch;
    Json operationWorkTiming() const {
        const WorkTiming total{planningSnapshots.calls+strictSnapshots.calls,
            planningSnapshots.elapsedMs+strictSnapshots.elapsedMs};
        auto snapshot=total.evidence();
        if(overrideMismatch.is_object())snapshot["nameMismatchV1"]=overrideMismatch;
        snapshot["byPurpose"]={{"planning",planningSnapshots.evidence()},{"strict",strictSnapshots.evidence()}};
        // Nested breakdown of the same snapshot time, not additional work.
        snapshot["phases"]={{"callerNames",snapshotNames.evidence()},
            {"command",snapshotCommand.evidence()},{"parse",snapshotParse.evidence()}};
        return {{"scope","disjoint-call-uptime;may-include-suspension;not-CPU-time"},
            {"softwareSnapshot",std::move(snapshot)},{"write",writeWork.evidence()},{"journalPersist",journalWork.evidence()}};
    }
    void invalidateObservations() {softwareWatch.reset();softwareObservation.invalidate();deviceObservation.invalidate();}
    CollectionReadPace collectionReadPace;
    bool pacingCollection=false;
    bool paceCollectionRead(std::string& e) {
        if(!pacingCollection)return time(e);
        bool waitCurrent=true;
        return collectionReadPace.before([](){
            return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::steady_clock::now().time_since_epoch()).count());
        },[&](){return waitCurrent&&time(e);},[&](std::uint64_t slice){
            const auto delay=static_cast<DWORD>(slice);
            if(!revocationEvent) {Sleep(delay);return;}
            // The scheduler keeps the borrowed registration alive through the scan.
            const auto outcome=WaitForSingleObject(revocationEvent,delay);
            waitCurrent=outcome==WAIT_TIMEOUT;
            if(!waitCurrent)e=outcome==WAIT_OBJECT_0?"operation-canceled":"operation-revocation-wait-failed";
        });
    }
    using Descriptions=std::map<std::wstring,std::wstring>;
    bool inventoryDescription(HDEVINFO list,SP_DEVINFO_DATA& dev,const wchar_t* id,
                              Descriptions* descriptions,std::wstring& value,std::string& e) {
        if(!time(e))return false;
        std::wstring key;
        if(descriptions){
            key=indirectDescription(id);
            if(!time(e))return false;
            if(!key.empty()){
                const auto found=descriptions->find(key);
                if(found!=descriptions->end()){value=found->second;return true;}
            }
        }
        // Cache hits and strict reads never spend the discovery pacing budget.
        // Extend the next admission only. The existing wait checks revocation.
        ULONG64 begin=0,end=0;
        const bool measured=descriptions && pacingCollection &&
            collectionReadPace.recoveries<CollectionReadPace::maxRecoveries &&
            QueryThreadCycleTime(GetCurrentThread(),&begin);
        value=property(list,dev,SPDRP_DEVICEDESC);
        if(measured && QueryThreadCycleTime(GetCurrentThread(),&end))
            collectionReadPace.afterDescription(begin,end);
        if(!time(e))return false;
        if(!key.empty()&&!value.empty()&&descriptions->size()<512){
            // Do not publish a mapping if the binding changed while resolving it.
            const auto after=indirectDescription(id);
            if(!time(e))return false;
            if(after==key)descriptions->emplace(std::move(key),value);
        }
        return true;
    }
    bool inventoryDevice(HDEVINFO list,SP_DEVINFO_DATA& dev,Node& node,std::string& e,
                         Descriptions* descriptions=nullptr) {
        // Pace the instance ID and properties together for one enumerated device.
        if (!paceCollectionRead(e)) return false;
        wchar_t id[MAX_DEVICE_ID_LEN]{};
        if (CM_Get_Device_IDW(dev.DevInst,id,MAX_DEVICE_ID_LEN,0)!=CR_SUCCESS) {
            e="pnp-instance-id-unavailable";
            return false;
        }
        if (!time(e)) return false;
        node.dn=dev.DevInst;
        node.id=id;
        const auto read = [&](DWORD key, std::wstring& value) {
            if (!time(e)) return false;
            value=property(list,dev,key);
            return time(e);
        };
        if (!read(SPDRP_SERVICE,node.service) || !read(SPDRP_HARDWAREID,node.hardware)) return false;
        for (const auto key:{SPDRP_FRIENDLYNAME,SPDRP_DEVICEDESC}) {
            std::wstring name;
            if(key==SPDRP_DEVICEDESC&&descriptions){
                if(!inventoryDescription(list,dev,id,descriptions,name,e))return false;
            }else if(!read(key,name))return false;
            if (!name.empty()) node.labels.insert(lower(name));
        }
        return true;
    }

    std::uint64_t deadline=GetTickCount64()+180000;
    std::function<bool()> canceled;
    HANDLE revocationEvent=nullptr;
    std::wstring directory,path;
    Native() {
        PWSTR base=nullptr;
        if(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramData,KF_FLAG_DONT_VERIFY,nullptr,&base))&&base) {
            directory=std::wstring(base)+L"\\YeManCC-StaticWakePolicy";path=directory+L"\\journal-v1.json";
        }
        if(base)CoTaskMemFree(base);
    }
    bool isCanceled() const noexcept {try{return canceled&&canceled();}catch(...){return true;}}
    bool time(std::string& e) const {
        if(isCanceled()){e="operation-canceled";return false;}
        if(GetTickCount64()<deadline)return true;e="operation-deadline-180s";return false;
    }
    bool command(const std::vector<std::wstring>& args,std::string& out,std::string& e) {
        if(!time(e))return false;
        wchar_t sys[32768]{};const UINT n=GetSystemDirectoryW(sys,32768);
        if(!n||n>=32768){e="absolute-System32-unavailable";return false;}
        const std::wstring exe=std::wstring(sys,n)+L"\\powercfg.exe";
        if(exe.size()<3||exe[1]!=L':'||exe[2]!=L'\\'){e="System32-path-not-absolute";return false;}
        std::wstring cmd=quote(exe);
        for(const auto& a:args){if(a.find(L'\0')!=std::wstring::npos){e="command-NUL-rejected";return false;}cmd+=L" "+quote(a);}
        const auto now=GetTickCount64();if(now>=deadline){e="operation-deadline-180s";return false;}
        // Only the read-only global overrides snapshot gets compatibility headroom.
        // Writes and other queries stay short; both share the existing 180s deadline.
        const bool snapshotQuery=args.size()==1&&args.front()==L"/requestsoverride";
        const DWORD timeout=static_cast<DWORD>((std::min)(
            std::uint64_t{snapshotQuery?5000u:2500u},deadline-now));
        if(!time(e))return false;
        // The full override list grows during a scan. Let the child finish a
        // typical listing without waiting for the next pipe drain interval.
        const auto run=runCapture(cmd,timeout,[this]{return isCanceled()||GetTickCount64()>=deadline;},
                                  nullptr,nullptr,nullptr,nullptr,snapshotQuery?64u*1024u:0u,
                                  // Only the exact read-only listing on ROG uses the pipe without a console.
                                  // Explicit caller/override validation still gates each decision.
                                  snapshotQuery && ymccIsRogFamily());
        if(!time(e))return false;
        // REQUIRED low-frequency failure evidence. Keep in the ordinary journal/error
        // path; never gate it on verbose logging or remove it as a cost optimization.
        const auto failureDetail=[&]() {
            const auto phase=args.empty()?"unspecified":(args.front()==L"/requestsoverride"?(args.size()==1?"overrides-snapshot":"override-write"):
                (args.front()==L"/devicequery"?"wake-armed":(args.front()==L"/devicedisablewake"?"wake-disable":(args.front()==L"/deviceenablewake"?"wake-enable":
                (args.front()==L"/setacvalueindex"?"timer-ac":(args.front()==L"/setdcvalueindex"?"timer-dc":(args.front()==L"/setactive"?"scheme-activate":"other")))))));
            return ";ran="+std::to_string(run.ran?1:0)+";elapsedMs="+std::to_string(GetTickCount64()-now)+";timeoutMs="+std::to_string(timeout)+";phase="+phase+";completion="+run.completion+";win32Error="+std::to_string(run.win32Error);
        };
        if(!run.ran||run.exitCode!=0){e="powercfg-failed:"+std::to_string(run.exitCode)+failureDetail();return false;}
        if(!decode(run.out,out)){e="powercfg-output-encoding-unrecognized"+failureDetail();return false;}return true;
    }
    bool overrideCallerNames(std::unordered_set<std::string>& names,std::string& e) {
        if(!time(e))return false;
        // Observed namespace used ONLY as corroborating caller-name evidence.
        // A changed/missing layout cannot grant permission: complete CLI/name
        // agreement is mandatory. No registry value is decoded or modified.
        HKEY root=nullptr;
        const auto code=RegOpenKeyExW(HKEY_LOCAL_MACHINE,overrideRegistryPath,0,KEY_READ|KEY_WOW64_64KEY,&root);
        if(code==ERROR_FILE_NOT_FOUND||code==ERROR_PATH_NOT_FOUND)return true;
        if(code!=ERROR_SUCCESS){e="override-name-registry-open:"+std::to_string(code);return false;}
        constexpr DWORD nameCapacity=32768;
        std::unique_ptr<wchar_t[]> name;
        bool ok=true;
        for(DWORD index=0;;++index) {
            if(!time(e)){ok=false;break;}
            wchar_t category[256]{};DWORD count=256;
            const auto next=RegEnumKeyExW(root,index,category,&count,nullptr,nullptr,nullptr,nullptr);
            if(next==ERROR_NO_MORE_ITEMS)break;
            if(next!=ERROR_SUCCESS){e="override-name-category-enumeration:"+std::to_string(next);ok=false;break;}
            const auto cat=lower(category);
            const std::string type=cat==L"process"?"PROCESS":(cat==L"service"?"SERVICE":(cat==L"driver"?"DRIVER":""));
            if(type.empty()){e="override-name-registry-class-unsupported";ok=false;break;}
            HKEY child=nullptr;
            const auto opened=RegOpenKeyExW(root,category,0,KEY_QUERY_VALUE|KEY_WOW64_64KEY,&child);
            if(opened!=ERROR_SUCCESS){e="override-name-class-open:"+std::to_string(opened);ok=false;break;}
            // RegEnumValueW returns an explicit length. Reuse the scratch buffer
            // across categories and read only the characters returned for each value.
            if(!name)name=std::make_unique_for_overwrite<wchar_t[]>(nameCapacity);
            // Keep full storage, but avoid asking Windows for a 32K name on
            // every entry. A long name promotes the rest of this category.
            DWORD requested=256;
            for(DWORD valueIndex=0;;++valueIndex) {
                if(!time(e)){ok=false;break;}
                DWORD length=requested,kind=0,bytes=0;
                auto value=RegEnumValueW(child,valueIndex,name.get(),&length,nullptr,&kind,nullptr,&bytes);
                if(value==ERROR_NO_MORE_ITEMS)break;
                if(value==ERROR_MORE_DATA && requested<nameCapacity){
                    if(!time(e)){ok=false;break;}
                    requested=nameCapacity;
                    length=requested;kind=0;bytes=0;
                    value=RegEnumValueW(child,valueIndex,name.get(),&length,nullptr,&kind,nullptr,&bytes);
                    // A vanished value on retry is an incomplete scan.
                }
                if(value!=ERROR_SUCCESS||kind!=REG_DWORD||bytes!=sizeof(DWORD)){e="override-name-value-layout-unsupported";ok=false;break;}
                auto key=overrideNameKey(name.get(),length,type);
                if(key.empty()||!names.emplace(std::move(key)).second){e="override-registry-caller-ambiguous";ok=false;break;}
            }
            RegCloseKey(child);if(!ok)break;
        }
        RegCloseKey(root);return ok;
    }
    bool overrides(std::map<std::string,Json>& map,std::string& e,bool observation) {
        const WorkSample sample{observation?planningSnapshots:strictSnapshots};
        std::unordered_set<std::string> callers;std::string text;
        {
            const WorkSample names{snapshotNames};
            if(!overrideCallerNames(callers,e))return false;
        }
        {
            const WorkSample query{snapshotCommand};
            if(!command({L"/requestsoverride"},text,e))return false;
        }
        const WorkSample parse{snapshotParse};
        return parseOverrides(text,map,e,&callers,[this](std::string& why){return time(why);},&overrideMismatch);
    }
    bool inventory(Inventory& out,std::string& e,bool discovery=false) {
        // Never share descriptions across inventories, strict reads or writes.
        Descriptions descriptions;
        if(!paceCollectionRead(e))return false;
        const HDEVINFO list=SetupDiGetClassDevsW(nullptr,nullptr,nullptr,DIGCF_ALLCLASSES|DIGCF_PRESENT);
        if(list==INVALID_HANDLE_VALUE){e=winError("pnp-enumeration");return false;}
        bool ok=true;std::set<DEVINST> seeds;
        for(DWORD index=0;;++index) {
            if(!paceCollectionRead(e)){ok=false;break;}
            SP_DEVINFO_DATA d{};d.cbSize=sizeof(d);
            if(!SetupDiEnumDeviceInfo(list,index,&d)){if(GetLastError()!=ERROR_NO_MORE_ITEMS){ok=false;e=winError("pnp-next");}break;}
            Node node;
            if(!inventoryDevice(list,d,node,e,discovery?&descriptions:nullptr)){ok=false;break;}
            const auto hardware=lower(node.hardware);
            if(hardware.find(L"pnp0c0c")!=std::wstring::npos||hardware.find(L"pnp0c0e")!=std::wstring::npos)seeds.insert(node.dn);
            out.nodes.push_back(std::move(node));
        }
        SetupDiDestroyDeviceInfoList(list);
        if(!ok||!time(e))return false;
        // Protect ALL system button interfaces (power and sleep), without sending
        // IOCTLs or touching input state. Their ancestors are also immutable.
        const HDEVINFO buttons=SetupDiGetClassDevsW(&systemButton,nullptr,nullptr,DIGCF_PRESENT|DIGCF_DEVICEINTERFACE);
        if(buttons==INVALID_HANDLE_VALUE){e=winError("system-button-interfaces");return true;}
        bool buttonsOk=true;
        for(DWORD index=0;;++index) {
            if(!paceCollectionRead(e)){buttonsOk=false;break;}
            SP_DEVICE_INTERFACE_DATA iface{};iface.cbSize=sizeof(iface);
            if(!SetupDiEnumDeviceInterfaces(buttons,nullptr,&systemButton,index,&iface)){if(GetLastError()!=ERROR_NO_MORE_ITEMS){buttonsOk=false;e=winError("system-button-next");}break;}
            if(!time(e)){buttonsOk=false;break;}
            DWORD bytes=0;SetupDiGetDeviceInterfaceDetailW(buttons,&iface,nullptr,0,&bytes,nullptr);
            if(!bytes||bytes>131072){buttonsOk=false;e="system-button-detail-size";break;}
            std::vector<BYTE> storage(bytes,0);auto* detail=reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(storage.data());detail->cbSize=sizeof(*detail);
            SP_DEVINFO_DATA d{};d.cbSize=sizeof(d);
            if(!paceCollectionRead(e)){buttonsOk=false;break;}
            if(!SetupDiGetDeviceInterfaceDetailW(buttons,&iface,detail,bytes,nullptr,&d)){buttonsOk=false;e=winError("system-button-detail");break;}
            seeds.insert(d.DevInst);
        }
        SetupDiDestroyDeviceInfoList(buttons);
        if(!time(e))return false;
        if(!buttonsOk||seeds.empty()){if(e.empty())e="human-power-button-path-unproven";return true;}
        DEVINST root=0;
        if(CM_Locate_DevNodeW(&root,nullptr,CM_LOCATE_DEVNODE_NORMAL)!=CR_SUCCESS){e="pnp-root-unavailable";return true;}
        out.root=root;
        for(const auto seed:seeds) {
            DEVINST current=seed;std::set<DEVINST> chain;bool rooted=false;
            for(unsigned depth=0;depth<128;++depth) {
                if(!paceCollectionRead(e))return false;
                if(!chain.insert(current).second)break;
                out.protectedNodes.insert(current);
                if(current==root){rooted=true;break;}
                DEVINST parent=0;if(CM_Get_Parent(&parent,current,0)!=CR_SUCCESS)break;current=parent;
            }
            if(!rooted){e="power-button-ancestor-chain-incomplete";return true;}
        }
        out.protectionReady=true;return true;
    }
    bool excludedPath(const Inventory& inv,const Node& node,std::string& e) const {
        if(excluded(node))return true;
        if(!inv.root){e="device-ancestor-root-unproven";return true;}
        DEVINST current=node.dn;std::set<DEVINST> visited;
        for(unsigned depth=0;depth<128;++depth) {
            if(!time(e))return true;
            if(current==inv.root)return false;
            if(!visited.insert(current).second)break;
            DEVINST parent=0;if(CM_Get_Parent(&parent,current,0)!=CR_SUCCESS)break;
            const auto found=std::find_if(inv.nodes.begin(),inv.nodes.end(),[&](const Node& n){return n.dn==parent;});
            if(found==inv.nodes.end())break;
            if(virtualOrFan(*found))return true;
            current=parent;
        }
        e="device-ancestor-chain-incomplete";return true; // Never guess a virtual/fan ancestor is absent.
    }
    bool armed(Inventory& inv,std::set<std::string>& names,std::string& e) {
        std::string text;return command({L"/devicequery",L"wake_armed"},text,e)&&parseArmed(text,inv,names,e,nullptr,nullptr,&inv.unresolvedBases);
    }
    bool active(GUID& guid,std::string& e) const {
        if(!time(e))return false;
        GUID* value=nullptr;const auto code=PowerGetActiveScheme(nullptr,&value);
        if(code!=ERROR_SUCCESS||!value){if(value)LocalFree(value);e="active-power-scheme:"+std::to_string(code);return false;}
        guid=*value;LocalFree(value);return true;
    }
    static std::string guidText(const GUID& guid) {wchar_t value[40]{};return StringFromGUID2(guid,value,40)?W2U(value):std::string{};}
    static bool guidParse(const std::string& text,GUID& guid) {return text.size()==38&&SUCCEEDED(CLSIDFromString(U2W(text).c_str(),&guid));}
    bool collect(Json& items,Json& protect,Json& failures,std::string& e) {
        // Only discovery collection is deliberately slower. Fresh reads before
        // and after writes, including OFF/restore, keep their original timing.
        struct CollectionScope {
            Native& owner;bool previous;
            explicit CollectionScope(Native& value):owner(value),previous(value.pacingCollection){owner.collectionReadPace.reset();owner.pacingCollection=true;}
            ~CollectionScope(){
                owner.collectionReadPace.finishDiscovery();
                owner.pacingCollection=previous;
            }
        } collectionScope(*this);
        const auto problem=[&](const char* kind,const std::string& why){failures.push_back({{"kind",kind},{"error",why}});};
        // Running process snapshot plus ALL installed service names (including stopped).
        // This cannot enumerate arbitrary future executable names.
        std::set<std::string> callers;
        std::set<DWORD> fanPids;
        const auto add=[&](const std::string& type,const std::string& name,const char* protectedReason) {
            if(!argValid(name)){problem("software","invalid-caller-name");return;}
            const auto normalized=keyName(name);
            if(normalized.empty()){problem("software","invalid-caller-name");return;}
            const auto key=type+"\n"+normalized;
            if(!callers.insert(key).second)return;
            if(protectedReason){
                protect.push_back({{"kind","software"},{"name",name},{"type",type},{"reason",protectedReason}});
                return;
            }
            Json target=Json::object();
            target.emplace("type",type);
            target.emplace("name",name);
            Json item=Json::object();
            item.emplace("key",key);
            item.emplace("kind","software");
            item.emplace("name",name);
            item.emplace("target",std::move(target));
            item.emplace("expected",Json::array({"AWAYMODE","DISPLAY","SYSTEM"}));
            items.push_back(std::move(item));
        };
        const auto addProcess=[&](DWORD pid,const wchar_t* image){
            if(!pid)return;
            const auto name=W2U(image);
            const bool fanHost=fanHostProcessName(name);
            if(fanHost)fanPids.insert(pid);
            add("PROCESS",name,fanHost?"ymcc-fanhost-owner":nullptr);
        };
        // Only accept a whole table of names representable by the original
        // Toolhelp fields. Validate before adding anything, preserving row order.
        if(!paceCollectionRead(e))return false;
        {
            namespace inventory=ymcc::processInventory;
            std::vector<inventory::Entry> rows;
            const bool complete=inventory::owner().tryReadFreshNames(inventory::resolveQuery(),rows)&&
                !rows.empty()&&std::all_of(rows.begin(),rows.end(),[](const auto& row){
                    return !row.pid||(!row.name.empty()&&row.name.size()<MAX_PATH&&
                        row.name.find_first_of(L"\\/:\0",0,4)==std::wstring::npos);
                });
            if(complete){
                for(const auto& row:rows){
                    if(!time(e))return false;
                    addProcess(row.pid,row.name.c_str());
                }
            }else{
                if(!time(e))return false;
                HANDLE snapshot=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);
                if(snapshot==INVALID_HANDLE_VALUE)problem("software",winError("process-snapshot"));
                else {
                    PROCESSENTRY32W process{};process.dwSize=sizeof(process);
                    if(!Process32FirstW(snapshot,&process))problem("software",winError("process-first"));
                    else do {
                        if(!time(e))break;
                        addProcess(process.th32ProcessID,process.szExeFile);
                    }while(Process32NextW(snapshot,&process));
                    if(GetLastError()!=ERROR_NO_MORE_FILES&&time(e))problem("software",winError("process-next"));CloseHandle(snapshot);
                }
            }
        }
        // Do not start another inventory phase after the power scope retires.
        if(!time(e))return false;
        SC_HANDLE manager=OpenSCManagerW(nullptr,nullptr,SC_MANAGER_ENUMERATE_SERVICE);
        if(!manager)problem("software",winError("service-manager"));
        else {
            DWORD resume=0;
            do {
                if(!paceCollectionRead(e))break;
                std::vector<BYTE> buffer(256*1024);DWORD needed=0,count=0;
                if(!time(e))break;
                const BOOL done=EnumServicesStatusExW(manager,SC_ENUM_PROCESS_INFO,SERVICE_TYPE_ALL,SERVICE_STATE_ALL,buffer.data(),static_cast<DWORD>(buffer.size()),&needed,&count,&resume,nullptr);
                const DWORD code=done?ERROR_SUCCESS:GetLastError();
                if(!done&&code!=ERROR_MORE_DATA){problem("software","service-enumeration:"+std::to_string(code));break;}
                const auto* values=reinterpret_cast<ENUM_SERVICE_STATUS_PROCESSW*>(buffer.data());
                // Pace each SCM page request. Its returned rows are local data.
                for(DWORD i=0;i<count;++i) {
                    if(!time(e))break;
                    const char* reason=fanPids.contains(values[i].ServiceStatusProcess.dwProcessId)?"ymcc-fanhost-service-pid-owner":nullptr;
                    add("SERVICE",W2U(values[i].lpServiceName),reason);
                }
                if(done)break;
                if(!count){problem("software","service-enumeration-no-progress");break;}
            }while(resume);
            CloseServiceHandle(manager);
        }
        if(!time(e))return false;
        // Timers/devices are a separate collected subset; individual errors survive.
        GUID scheme{};
        if(active(scheme,e)) {
            const auto guid=guidText(scheme);
            for(const char* mode:{"AC","DC"})items.push_back({{"key","timer\n"+guid+"\n"+mode},{"kind","timers"},{"name",std::string(mode)+" wake timers"},{"target",{{"scheme",guid},{"mode",mode}}},{"expected",0u}});
        }else problem("timers",e);
        Inventory inv;std::string deviceError;
        if(!inventory(inv,deviceError,true))problem("devices",deviceError);
        else {
            std::string text;
            if(!command({L"/devicequery",L"wake_armed"},text,deviceError))problem("devices",deviceError);
            else {
                std::set<std::string> armedNames;
                std::vector<std::string> armedLines;
                // Both outputs refer to this unchanged local inventory.
                std::vector<const Node*> armedNodes;
                if(!parseArmed(text,inv,armedNames,deviceError,&armedLines,&armedNodes,&inv.unresolvedBases))problem("devices",deviceError);
                else if(!armedLines.empty()) {
                    if(!inv.unresolvedBases.empty())problem("devices","wake-armed-numbered-label-base-known");
                    // Keep the first eligible name for each confirmed instance.
                    std::set<std::wstring> collectedInstances;
                    for(std::size_t i=0;i<armedLines.size();++i) {
                        if(!time(e))return false;
                        const auto& name=armedLines[i];
                        const auto* node=armedNodes[i];
                        const auto reason=!inv.protectionReady?"human-power-button-path-unproven":(!node?"ambiguous-device-name":(inv.protectedNodes.count(node->dn)?"human-power-button-or-ancestor":(excludedPath(inv,*node,deviceError)?"excluded-fan-or-virtual-device":"")));
                        if(*reason){protect.push_back({{"name",name},{"reason",reason}});continue;}
                        const auto instanceKey=lower(node->id);
                        if(!collectedInstances.insert(instanceKey).second)continue;
                        items.push_back({{"key","device\n"+W2U(instanceKey)},{"kind","devices"},{"name",name},{"target",{{"instanceId",W2U(node->id)},{"name",name}}},{"expected",false}});
                    }
                }
            }
            if(!inv.protectionReady)problem("devices",deviceError.empty()?"human-power-button-path-unproven":deviceError);
        }
        // Same one-shot candidates/budget: AC/DC and devices lead, then Steam.
        orderScanCandidates(items);
        return time(e);
    }
    bool sample(const Json& item,Json& value,std::string& e,bool observation) {
        if(!time(e))return false;
        const auto kind=item.value("kind",std::string{});const auto& target=item["target"];
        if(kind=="software") {
            const auto type=target.value("type",std::string{}),name=target.value("name",std::string{});
            const auto key=type+"\n"+keyName(name);
            if((type!="PROCESS"&&type!="SERVICE")||!argValid(name)||item["key"]!=key){e="invalid-software-target";return false;}
            if(type=="PROCESS"&&fanHostProcessName(name)){e="protected-ymcc-fanhost-owner";return false;}
            SoftwareSnapshotFailure failure;
            if(softwareCircuit.failure(failure)){e=failure.error;return false;}
            bool extend=false, searched=false;
            const Json* observedValue=nullptr;
            if(observation&&softwareWatch.armed()) {
                if(!softwareWatch.unchanged()) {
                    softwareWatch.reset();softwareObservation.invalidate();
                } else {
                    // Only a known no-op can use the longer planning window.
                    // A missing or differing value cannot extend its baseline age.
                    const auto& prior=softwareObservation.value();
                    const auto found=prior.find(key);
                    searched=true;
                    if(found!=prior.end()) {
                        observedValue=&found->second;
                        extend=*observedValue==item["expected"];
                    }
                }
            }
            const auto load=[this,observation,&searched,&observedValue](Overrides& map,std::string& error) {
                // A refresh replaces the map; never use the prior lookup after it.
                searched=false;observedValue=nullptr;
                if(observation)softwareWatch.arm();else softwareWatch.reset();
                return softwareCircuit.query([&](std::string& why){return overrides(map,why,observation);},error);
            };
            const auto now=GetTickCount64();
            using Cache=ObservationCache<Overrides>;
            const bool ok=observation?softwareObservation.observe(now,load,e,extend?4000:Cache::maxAgeMs,
                extend?256:Cache::maxUses):softwareObservation.refresh(now,load,e);
            if(!ok||!time(e))return false;
            if(!searched) {
                const auto& map=softwareObservation.value();
                const auto it=map.find(key);
                if(it!=map.end())observedValue=&it->second;
            }
            value=observedValue?*observedValue:Json::array();return true;
        }
        if(kind=="timers") {
            GUID scheme{};const auto mode=target.value("mode",std::string{});
            if(!guidParse(target.value("scheme",std::string{}),scheme)||(mode!="AC"&&mode!="DC")){e="invalid-timer-target";return false;}
            DWORD index=0;const auto code=mode=="AC"?PowerReadACValueIndex(nullptr,&scheme,&sleepGroup,&rtcWake,&index):PowerReadDCValueIndex(nullptr,&scheme,&sleepGroup,&rtcWake,&index);
            if(code!=ERROR_SUCCESS){e="timer-read:"+std::to_string(code);return false;}value=index;return true;
        }
        if(kind=="devices") {
            const auto name=target.value("name",std::string{}),instanceId=target.value("instanceId",std::string{});
            const auto now=GetTickCount64();
            const auto readInventory=[this](Inventory& snapshot,std::string& error){return inventory(snapshot,error);};
            const auto readArmed=[this](Inventory& snapshot,std::set<std::string>& names,std::string& error) {
                return armed(snapshot,names,error);
            };
            bool isArmed=false;
            if(observation) {
                const auto load=[&](DeviceObservation& snapshot,std::string& error) {
                    return readInventory(snapshot.inventory,error)&&readArmed(snapshot.inventory,snapshot.armedNames,error);
                };
                if(!deviceObservation.observe(now,load,e)||!time(e))return false;
                if(!readDeviceArmedState(deviceObservation.value(),name,instanceId,isArmed,e))return false;
            } else {
                const auto* confirmed=refreshDeviceTarget(deviceObservation,now,name,instanceId,readInventory,readArmed,e);
                if(!confirmed||!time(e))return false;
                if(!readDeviceArmedState(deviceObservation.value(),*confirmed,isArmed,e))return false;
            }
            value=isArmed;
            return true;
        }
        e="invalid-item-kind";return false;
    }
    bool read(const Json& item,Json& value,std::string& e) {return sample(item,value,e,false);}
    bool observe(const Json& item,Json& value,std::string& e) {
        // Yield between planning candidates, never within a snapshot load. Its
        // age is measured from before loading, including when notification is armed.
        {
            struct RestorePacing {bool& flag;bool previous;~RestorePacing(){flag=previous;}} restore{pacingCollection,pacingCollection};
            pacingCollection=true;
            if(!paceCollectionRead(e))return false;
        }
        return sample(item,value,e,true);
    }
    bool write(const Json& item,const Json& value,std::string& e) {
        const WorkSample sample{writeWork};
        // Every attempt invalidates observations, including a failed lease or a
        // command that fails after changing a setting. Write/readback stay fresh.
        invalidateObservations();
        if(!time(e)||!valueValid(item,value))return false;
        try {
            if(!time(e))return false;
            HardwareWriteLease lease("sleep-static-wake.one-shot");
            if(!time(e))return false;
            const auto kind=item.value("kind",std::string{});const auto& t=item["target"];std::string out;
            if(kind=="software") {
                const auto type=t.value("type",std::string{}),name=t.value("name",std::string{});
                if((type!="PROCESS"&&type!="SERVICE")||!argValid(name)||item["key"]!=type+"\n"+keyName(name)){e="invalid-software-target";return false;}
            if(type=="PROCESS"&&fanHostProcessName(name)){e="protected-ymcc-fanhost-owner";return false;}
                std::vector<std::wstring> args={L"/requestsoverride",U2W(type),U2W(name)};
                for(const auto& flag:value)args.push_back(U2W(flag.get<std::string>()));
                // No-flags removal is attempted only for our saved empty baseline;
                // Policy must confirm the result, otherwise OFF stays pending.
                return command(args,out,e);
            }
            if(kind=="devices") {
                Inventory inv;if(!inventory(inv,e))return false;
                const auto* node=confirmDeviceTarget(inv,t.value("name",std::string{}),t.value("instanceId",std::string{}),e);
                if(!node)return false;
                if(excludedPath(inv,*node,e)||(!value.get<bool>()&&(!inv.protectionReady||inv.protectedNodes.count(node->dn)))){e="protected-device-fail-safe";return false;}
                // This changes wake permission ONLY. Never disable a devnode/router.
                return command({value.get<bool>()?L"/deviceenablewake":L"/devicedisablewake",U2W(t["name"].get<std::string>())},out,e);
            }
            if(kind=="timers") {
                GUID scheme{},current{};const auto mode=t.value("mode",std::string{}),text=t.value("scheme",std::string{});
                if(!guidParse(text,scheme)||(mode!="AC"&&mode!="DC")){e="invalid-timer-target";return false;}
                ymcc::rtcowner::Reservation timerWrite;
                if(!timerWrite.admit(scheme,rtcWake)){e="sleep-timer-reserved";return false;}
                if(value==item["expected"]&&(!active(current,e)||!IsEqualGUID(scheme,current))){e="active-scheme-changed-before-apply";return false;}
                if(!command({mode=="AC"?L"/setacvalueindex":L"/setdcvalueindex",U2W(text),U2W(guidText(sleepGroup)),U2W(guidText(rtcWake)),std::to_wstring(value.get<DWORD>())},out,e))return false;
                // Apply only if it is STILL current. Never switch an external plan.
                if(!active(current,e))return false;
                if(IsEqualGUID(scheme,current))return command({L"/setactive",U2W(text)},out,e);
                return true; // Inactive saved scheme restored without activating it.
            }
        }catch(const std::exception& ex){e=std::string("write-lease-or-command: ")+ex.what();return false;}
        e="invalid-item-kind";return false;
    }
    bool secureDirectory(bool create,std::string& e) {
        if(!time(e))return false;
        if(directory.empty()){e="ProgramData-unavailable";return false;}
        if(create) {
            PSECURITY_DESCRIPTOR sd=nullptr;
            if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(journalSecuritySddl,SDDL_REVISION_1,&sd,nullptr)){e=winError("journal-security");return false;}
            SECURITY_ATTRIBUTES sa{sizeof(sa),sd,FALSE};const BOOL made=CreateDirectoryW(directory.c_str(),&sa);const DWORD code=made?ERROR_SUCCESS:GetLastError();LocalFree(sd);
            if(!made&&code!=ERROR_ALREADY_EXISTS){e="journal-directory:"+std::to_string(code);return false;}
        }
        const auto attrs=GetFileAttributesW(directory.c_str());
        if(attrs==INVALID_FILE_ATTRIBUTES){e=winError("journal-directory-attributes");return false;}
        if(!(attrs&FILE_ATTRIBUTE_DIRECTORY)||(attrs&FILE_ATTRIBUTE_REPARSE_POINT)){e="journal-directory-unsafe";return false;}
        PSECURITY_DESCRIPTOR sd=nullptr;PSID owner=nullptr;PACL acl=nullptr;
        const DWORD code=GetNamedSecurityInfoW(const_cast<LPWSTR>(directory.c_str()),SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,&owner,nullptr,&acl,nullptr,&sd);
        const bool ok=code==ERROR_SUCCESS&&trustedJournalSecurity(sd);
        if(sd)LocalFree(sd);
        if(code!=ERROR_SUCCESS)e="journal-directory-security-read:"+std::to_string(code);
        else if(!ok)e="journal-directory-security-rejected";
        return ok;
    }
    bool fileSecurity(HANDLE file,std::string& e) const {
        PSECURITY_DESCRIPTOR sd=nullptr;
        const auto code=GetSecurityInfo(file,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,nullptr,nullptr,nullptr,nullptr,&sd);
        const bool ok=code==ERROR_SUCCESS&&trustedJournalSecurity(sd);if(sd)LocalFree(sd);
        if(code!=ERROR_SUCCESS)e="journal-file-security-read:"+std::to_string(code);
        else if(!ok)e="journal-file-security-rejected";
        return ok;
    }
    std::string* statusBytes=nullptr;
    SwScanJournal* scanJournal=nullptr;
    static constexpr std::size_t reuseLimit=4*1024*1024;
    bool smallJournal=false;
    bool readJournalBytes(std::string& bytes,std::string& e) {
        smallJournal=false;
        if(!time(e))return false;
        if(path.empty()){e="ProgramData-unavailable";return false;}
        const auto attr=GetFileAttributesW(directory.c_str());
        if(attr==INVALID_FILE_ATTRIBUTES&&(GetLastError()==ERROR_FILE_NOT_FOUND||GetLastError()==ERROR_PATH_NOT_FOUND)){bytes.clear();return true;}
        if(!secureDirectory(false,e))return false;
        HANDLE file=CreateFileW(path.c_str(),GENERIC_READ|READ_CONTROL,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        if(file==INVALID_HANDLE_VALUE){if(GetLastError()==ERROR_FILE_NOT_FOUND){bytes.clear();return true;}e=winError("journal-open");return false;}
        if(!fileSecurity(file,e)){CloseHandle(file);return false;}
        BY_HANDLE_FILE_INFORMATION info{};LARGE_INTEGER size{};
        if(!GetFileInformationByHandle(file,&info)||(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)||info.nNumberOfLinks!=1||!GetFileSizeEx(file,&size)||size.QuadPart<=0||size.QuadPart>32*1024*1024){CloseHandle(file);e="journal-file-invalid-or-too-large";return false;}
        if(!time(e)){CloseHandle(file);return false;}
        bytes.assign(static_cast<std::size_t>(size.QuadPart),'\0');DWORD got=0;
        const BOOL read=ReadFile(file,bytes.data(),static_cast<DWORD>(bytes.size()),&got,nullptr);CloseHandle(file);
        if(!read||got!=bytes.size()){e="journal-short-read";return false;}
        // A retired automatic read cannot reuse or decode the journal for a successor.
        if(!time(e))return false;
        // Even a hit requires the current file, security checks and a complete read.
        smallJournal=bytes.size()<=reuseLimit;
        return true;
    }
    bool decodeJournal(std::string& bytes,Json& value,std::string& e) {
        if(bytes.empty()){value=nullptr;return true;}
        if(scanJournal) {
            auto prior=std::move(*scanJournal);
            if(prior.document.is_object()&&prior.bytes==bytes) {
                if(!time(e))return false;
                value=std::move(prior.document);
                return true;
            }
        }
        value=Json::parse(bytes,nullptr,false);
        if(!time(e))return false;
        if(value.is_discarded()){e="journal-JSON-invalid";return false;}
        if(statusBytes&&value.is_object()&&smallJournal)*statusBytes=std::move(bytes);
        return true;
    }
    bool load(Json& value,std::string& e) {
        std::string bytes;
        return readJournalBytes(bytes,e)&&decodeJournal(bytes,value,e);
    }
    struct ProgressEncoding {
        std::string entries,history;
        std::size_t count=0,lastOffset=0;
        // Row boundaries come from the same compact serializer, never from
        // parsing commas or braces in escaped strings. Bound extra storage.
        std::vector<std::size_t> offsets;
        static constexpr std::size_t maxIndexedRows=16384;
        std::string dump(const Json& value,bool tailChanged=false,std::size_t changed=std::string::npos) {
            // Same compact object order and escaping as Json::dump(), including
            // unknown fields. Reuse bytes only from the last successful commit.
            const auto& rows=value.at("entries");
            if(changed<count && count==rows.size() && offsets.size()==count){
                const auto start=offsets[changed];
                const auto end=changed+1==count?entries.size()-1:offsets[changed+1]-1;
                const auto replacement=rows.at(changed).dump();
                entries.replace(start,end-start,replacement);
                for(auto i=changed+1;i<count;++i)offsets[i]=offsets[i]-(end-start)+replacement.size();
                lastOffset=offsets.back();
            }else if(tailChanged&&!entries.empty()&&rows.size()==count+1){
                entries.pop_back();
                if(count)entries.push_back(',');
                lastOffset=entries.size();
                if(offsets.size()==count && count<maxIndexedRows)offsets.push_back(lastOffset);
                else offsets.clear();
                entries+=rows.back().dump();
                entries.push_back(']');
            }else if(tailChanged&&lastOffset&&count==rows.size()&&count){
                entries.resize(lastOffset);
                entries+=rows.back().dump();
                entries.push_back(']');
            }else if(entries.empty()||tailChanged||changed!=std::string::npos||rows.size()!=count){
                offsets.clear();
                lastOffset=0;
                if(rows.is_array()&&!rows.empty()&&rows.size()<=maxIndexedRows){
                    offsets.reserve(rows.size());
                    entries="[";
                    nlohmann::detail::serializer<Json> rowWriter(
                        nlohmann::detail::output_adapter<char,Json::string_t>(entries),' ',Json::error_handler_t::strict);
                    for(const auto& row:rows){
                        if(!offsets.empty())entries.push_back(',');
                        offsets.push_back(entries.size());
                        rowWriter.dump(row,false,false,0);
                    }
                    entries.push_back(']');
                    lastOffset=offsets.back();
                }else entries=rows.dump();
            }
            count=rows.size();
            if(history.empty())history=value.at("history").dump();
            std::string bytes;
            bytes.reserve(entries.size()+history.size()+512);
            // One strict compact writer per document. Keep escaping and
            // error handling identical for unknown fields and nested values.
            nlohmann::detail::serializer<Json> writer(
                nlohmann::detail::output_adapter<char,Json::string_t>(bytes),' ',Json::error_handler_t::strict);
            bytes.push_back('{');
            for(const auto& [key,field]:value.items()) {
                if(bytes.size()>1)bytes.push_back(',');
                writer.dump(Json(key),false,false,0);
                bytes.push_back(':');
                if(key=="entries")bytes+=entries;
                else if(key=="history")bytes+=history;
                else writer.dump(field,false,false,0);
            }
            bytes.push_back('}');
            return bytes;
        }
    } progressEncoding;
    bool persist(const Json& value,std::string& e,bool progressOnly=false,bool tailChanged=false,
                 std::size_t changed=std::string::npos) {
        const WorkSample sample{journalWork};
        // A normal write, failure or exception drops the previous encoding.
        auto cached=std::exchange(progressEncoding,{});
        const bool incremental=progressOnly||tailChanged||changed!=std::string::npos;
        if(!incremental)cached={};
        if(!time(e)||!secureDirectory(true,e))return false;
        // REQUIRED per-item write-ahead evidence. Atomic replace + disk flush is
        // intentionally independent of all high-frequency logging preferences.
        const bool keep=incremental&&smallJournal&&value.value("scanInProgress",false);
        const auto bytes=(keep||!cached.entries.empty())?cached.dump(value,tailChanged,changed):value.dump();
        if(bytes.size()>32*1024*1024){e="journal-size-budget";return false;}
        if(!time(e))return false;
        const auto temp=path+L".tmp-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
        PSECURITY_DESCRIPTOR sd=nullptr;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(journalSecuritySddl,SDDL_REVISION_1,&sd,nullptr)){e=winError("journal-file-security");return false;}
        SECURITY_ATTRIBUTES sa{sizeof(sa),sd,FALSE};
        HANDLE file=CreateFileW(temp.c_str(),GENERIC_WRITE|READ_CONTROL,0,&sa,CREATE_NEW,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_WRITE_THROUGH,nullptr);
        const auto openError=file==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;LocalFree(sd);
        if(file==INVALID_HANDLE_VALUE){e="journal-temp-create:"+std::to_string(openError);return false;}
        if(!fileSecurity(file,e)){CloseHandle(file);DeleteFileW(temp.c_str());return false;}
        if(!time(e)){CloseHandle(file);DeleteFileW(temp.c_str());return false;}
        DWORD wrote=0,code=ERROR_SUCCESS;
        const char* failure=nullptr;
        if(!WriteFile(file,bytes.data(),static_cast<DWORD>(bytes.size()),&wrote,nullptr)) {
            code=GetLastError();failure="journal-write";
        }else if(wrote!=bytes.size()) {
            failure="journal-short-write";
        }else if(!time(e)) {
            CloseHandle(file);DeleteFileW(temp.c_str());return false;
        }else if(!FlushFileBuffers(file)) {
            code=GetLastError();failure="journal-flush";
        }
        CloseHandle(file);
        // The temporary file is still private after flush. Preserve the
        // previously committed journal if the power scope retired during I/O.
        if(!failure&&!time(e)){DeleteFileW(temp.c_str());return false;}
        if(!failure&&!MoveFileExW(temp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)) {
            code=GetLastError();failure="journal-replace";
        }
        if(!failure) {
            if(keep&&bytes.size()<=reuseLimit)progressEncoding=std::move(cached);
            return true;
        }
        DeleteFileW(temp.c_str());
        e=failure;if(code!=ERROR_SUCCESS)e+=":"+std::to_string(code);
        return false;
    }
    Ports ports() {
        Ports p;
        p.load=[this](Json& v,std::string& e){return load(v,e);};p.persist=[this](const Json& v,std::string& e){return persist(v,e);};
        p.persistScanProgress=[this](const Json& v,std::string& e){return persist(v,e,true);};
        p.persistScanRow=[this](const Json& v,std::string& e,std::size_t i){return persist(v,e,false,false,i);};
        p.persistScanTail=[this](const Json& v,std::string& e){return persist(v,e,false,true);};
        p.collect=[this](Json& a,Json& b,Json& c,std::string& e){return collect(a,b,c,e);};
        p.read=[this](const Json& a,Json& b,std::string& e){return read(a,b,e);};p.write=[this](const Json& a,const Json& b,std::string& e){return write(a,b,e);};
        p.monotonicMs=[](){return static_cast<std::uint64_t>(GetTickCount64());};p.epoch=[](){return static_cast<std::uint64_t>(std::time(nullptr));};
        p.sourceReady=[this](){return !isCanceled()&&sgAbnormalSourceReady();};
        p.canceled=[this](){return isCanceled();};
        p.observe=[this](const Json& a,Json& b,std::string& e){return observe(a,b,e);};
        p.beginOperation=[this](){progressEncoding={};invalidateObservations();softwareCircuit.reset();};
        p.softwareSnapshotFailure=[this](SoftwareSnapshotFailure& failure){
            if(!softwareCircuit.failure(failure))return false;
            if(failure.error=="override-name-evidence-ambiguous-or-mismatched")
                failure.nameMismatch=overrideMismatch;
            return true;
        };return p;
    }
};
// This list is only a preference. Never replay targets, ownership or baseline
// values from the user settings folder into the privileged wake policy.
static std::wstring wakeListPath() {
    return POWER_CONTROL_DIR+L"\\sleep-wake-sources.backup.json";
}
static bool exportWakeList(const Json& journal) {
    if(!journal.value("enabled",false))return true;
    Json sources=Json::array();
    for(const auto& entry:journal.at("entries")) {
        if(entry["stage"]!="applied" && entry["stage"]!="preexisting" && !entry.value("owned",false))continue;
        sources.push_back({{"kind",entry["kind"]},{"key",entry["key"]},{"name",entry["name"]}});
    }
    if(sources.empty() && (journal.value("scanInProgress",false)||!journal.at("scanErrors").empty()))return true;
    const Json backup={{"version",1},{"lastScanEpoch",journal.at("lastScanEpoch")},{"sources",std::move(sources)}};
    return sgWriteFileAtomic(wakeListPath(),backup.dump(2));
}
static size_t preferWakeList(Json& items) {
    const auto path=wakeListPath();
    WIN32_FILE_ATTRIBUTE_DATA info{};
    if(!GetFileAttributesExW(path.c_str(),GetFileExInfoStandard,&info)||
        (info.dwFileAttributes&(FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_DIRECTORY))||
        info.nFileSizeHigh||info.nFileSizeLow>32*1024*1024)return 0;
    const auto doc=Json::parse(sgReadFile(path),nullptr,false);
    if(!doc.is_object()||!doc.contains("version")||doc["version"]!=1||
       !doc.contains("sources")||!doc["sources"].is_array())return 0;
    std::set<std::pair<std::string,std::string>> preferred;
    for(const auto& row:doc["sources"]) {
        if(!row.contains("kind")||!row["kind"].is_string()||!row.contains("key")||!row["key"].is_string())return 0;
        preferred.emplace(row["kind"].get<std::string>(),row["key"].get<std::string>());
    }
    if(preferred.empty())return 0;
    const auto boundary=std::stable_partition(items.begin(),items.end(),[&](const Json& item) {
        return itemValid(item)&&preferred.contains({item["kind"].get<std::string>(),item["key"].get<std::string>()});
    });
    return static_cast<size_t>(boundary-items.begin());
}
static std::timed_mutex inProcess;
struct MachineLock {
    HANDLE handle=nullptr;bool acquired=false;
    MachineLock() {
        PSECURITY_DESCRIPTOR sd=nullptr;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(A;;GA;;;SY)(A;;GA;;;BA)",SDDL_REVISION_1,&sd,nullptr))return;
        SECURITY_ATTRIBUTES sa{sizeof(sa),sd,FALSE};handle=CreateMutexW(&sa,FALSE,L"Global\\YeManCC.StaticWakePolicy.v1");LocalFree(sd);
    }
    DWORD wait(DWORD waitMs) {
        if(!handle)return WAIT_FAILED;
        const auto result=WaitForSingleObject(handle,waitMs);
        acquired=result==WAIT_OBJECT_0||result==WAIT_ABANDONED;
        return result;
    }
    ~MachineLock(){if(acquired)ReleaseMutex(handle);if(handle)CloseHandle(handle);}
    MachineLock(const MachineLock&)=delete;MachineLock& operator=(const MachineLock&)=delete;
};
inline Json run(bool restore,std::function<bool()> canceled,HANDLE revocationEvent=nullptr,SwScanJournal* prior=nullptr) {
    const auto started=GetTickCount64();
    Native native;native.canceled=std::move(canceled);native.revocationEvent=revocationEvent;
    // REQUIRED low-frequency receipt. Reuses existing counters; no new queries,
    // timers or per-item records. Elapsed includes sleep and is not CPU time.
    const auto completed=[&](Json result) {
        result["operationEvidence"]={{"action",restore?"restore":"scan"},
            {"elapsedMs",GetTickCount64()-started},
            {"elapsedScope","operation-uptime;may-include-suspension;not-CPU-time"},
            {"softwareSnapshot",native.softwareCircuit.evidence()},
            {"workTimingV1",native.operationWorkTiming()},
            {"collectionReadPacing",{{"minimumGapMs",ymcc::staticwake::CollectionReadPace::gapMs},
                {"admittedReads",native.collectionReadPace.admitted},{"requestedWaitMs",native.collectionReadPace.requestedWaitMs},
                {"phases",{
                    {"discovery",{{"admittedReads",native.collectionReadPace.discoveryReads},
                                  {"requestedWaitMs",native.collectionReadPace.discoveryWaitMs}}},
                    {"betweenObservations",{{"admittedReads",native.collectionReadPace.admitted-native.collectionReadPace.discoveryReads},
                                            {"requestedWaitMs",native.collectionReadPace.requestedWaitMs-native.collectionReadPace.discoveryWaitMs}}}}},
                {"scope","discovery-collection-and-between-observations-only;snapshot-loads-unpaced;not-CPU-time;strict-readback-and-restore-unpaced"}}},
            {"diagnosticOnly",true},{"mandatoryEvidence",true},{"detailLogsRequired",false}};
        return result;
    };
    const auto lockFailure=[&](const char* error) {
        Policy policy(native.ports());
        auto status=policy.status(false);
        status["lastError"]=error;
        status["failed"]=status["failed"].get<std::size_t>()+1;
        return completed({{"ok",false},{"status",status}});
    };
    // Both locks share the original worker-only budget. Check revocation
    // between waits while an earlier scan or another process owns the lock.
    const auto lockDeadline=GetTickCount64()+(restore?5000:1);
    std::string lockError;
    const auto waitForLock=[&](auto&& wait) {
        for(;;) {
            if(!native.time(lockError))return false;
            const auto now=GetTickCount64();
            const auto remaining=now<lockDeadline?lockDeadline-now:0;
            const auto slice=static_cast<DWORD>(std::min<std::uint64_t>(remaining,50));
            const DWORD outcome=wait(slice);
            if(!native.time(lockError))return false;
            if(outcome==WAIT_OBJECT_0||outcome==WAIT_ABANDONED)return true;
            if(outcome!=WAIT_TIMEOUT||GetTickCount64()>=lockDeadline)return false;
        }
    };
    std::unique_lock<std::timed_mutex> local(inProcess,std::defer_lock);
    if(!waitForLock([&](DWORD slice) {
        return local.try_lock_for(std::chrono::milliseconds(slice))?WAIT_OBJECT_0:WAIT_TIMEOUT;
    }))return lockFailure(lockError.empty()?"static-wake-operation-busy":lockError.c_str());
    MachineLock machine;
    if(!waitForLock([&](DWORD slice) {return machine.wait(slice);}))
        return lockFailure(lockError.empty()?"machine-journal-owner-lock-unavailable":lockError.c_str());
    if(!restore)native.scanJournal=prior;
    auto ports=native.ports();
    bool exported=true;
    size_t matched=0;
    ports.beforeRestore=[&](const Json& journal){
        try{exported=exportWakeList(journal);}catch(...){exported=false;}
    };
    ports.prioritizeReopened=[&](Json& items){
        matched=preferWakeList(items);
    };
    Policy policy(std::move(ports));
    const auto now=GetTickCount64();
    if(now>=native.deadline)return lockFailure("operation-deadline-180s");
    auto result=restore?policy.restore(native.deadline-now,false):policy.scan(native.deadline-now,false);
    result["wakeListBackupOk"]=exported;
    result["wakeListMatched"]=matched;
    return completed(std::move(result));
}
}}} // namespace ymcc::staticwake::native

// Parent IPC wrapper MUST retain default low-frequency scan start/end, bounded
// failure summary and restore result logs. These are REQUIRED diagnostic records;
// do not gate them on verbose/frequent logs or delete them for performance.
static const std::wstring SW_STATIC_WAKE_JOURNAL_PATH = ymcc::staticwake::native::Native().path;
// Ordinary export copies this existing file only. No rescan, mkdir or config reads.
static std::wstring swExportJournalPath() {return SW_STATIC_WAKE_JOURNAL_PATH;}
static json swStatusSummary(const json& input) {
    json out;
    for(const auto* field:{"enabled","phase","lastScanEpoch","devices","software","timers","protectedDevices","failed","restorePending","diagnosticSourceReady","lastError"})out[field]=input.at(field);
    auto error=out["lastError"].get<std::string>();
    if(error.size()>512) {
        error.resize(512);
        while(!error.empty()&&(static_cast<unsigned char>(error.back())&0xc0)==0x80)error.pop_back();
        if(!error.empty()&&static_cast<unsigned char>(error.back())>=0xc0)error.pop_back();
    }
    out["lastError"]=std::move(error);return out;
}
// Read-only UI projection. The file is authenticated and read on every request.
// Neither the scan/restore policy nor the operation receipt owns this memo.
class StaticWakeStatusMemo {
    struct Published { std::string bytes; json summary; };
    std::atomic<std::shared_ptr<const Published>> last_{};
public:
    template<class Reader>
    json read(Reader& native) {
        using ymcc::staticwake::Policy;
        auto ports=native.ports();
        std::string bytes,error;
        bool ok=false;
        std::exception_ptr failure;
        try { ok=native.readJournalBytes(bytes,error); }
        catch (...) { failure=std::current_exception(); }
        const bool eligible=ok&&!bytes.empty()&&bytes.size()<=1024*1024;
        if(eligible) {
            const auto held=last_.load(std::memory_order_acquire);
            const bool hit=held&&held->bytes==bytes;
            if(hit)ok=native.time(error);
            if(ok&&hit) {
                auto status=held->summary;
                status["diagnosticSourceReady"]=ports.sourceReady&&ports.sourceReady();
                return status;
            }
        }
        bool parsedObject=false;
        ports.load=[&](json& value,std::string& e) {
            if(failure)std::rethrow_exception(failure);
            if(!ok){e=std::move(error);return false;}
            const bool decoded=native.decodeJournal(bytes,value,e);
            parsedObject=decoded&&value.is_object();
            return decoded;
        };
        json document;
        auto status=swStatusSummary(Policy::loadStatus(std::move(ports),eligible?&document:nullptr));
        if(eligible&&parsedObject&&document.is_object()) {
            try {
                auto next=std::make_shared<Published>();
                next->summary=status;
                next->summary.erase("diagnosticSourceReady");
                next->bytes=std::move(bytes);
                last_.store(std::move(next),std::memory_order_release);
            }catch(...){} // The already computed result remains usable.
        }
        return status;
    }
};
static ymcc::staticwake::OperationReceipts g_swOperationReceipts;
static json swGetStatus(const std::string& requestId = {},SwScanJournal* prior=nullptr,std::function<bool()> canceled={}) {
    ymcc::staticwake::native::Native native;
    native.canceled=std::move(canceled);
    if(prior){*prior={};native.statusBytes=&prior->bytes;}
    json document;
    auto status=swStatusSummary(ymcc::staticwake::Policy::loadStatus(native.ports(),prior?&document:nullptr));
    if(prior&&!prior->bytes.empty())prior->document=std::move(document);
    if(!requestId.empty())status["operation"]=g_swOperationReceipts.get(requestId);
    return status;
}
// Correlate completion only; the existing machine/process locks still own all
// writes. A timed-out frontend can read this receipt without reissuing a write.
static json swManualOperation(bool restore,const std::string& requestId,const std::function<json()>& work) {
    if(requestId.empty())return work(); // Older callers keep their original contract.
    const std::string action=restore?"restore":"scan";
    if(!g_swOperationReceipts.begin(requestId,action)) {
        const auto receipt=g_swOperationReceipts.get(requestId);
        const bool same=receipt.value("action",std::string{})==action;
        const bool completed=same&&receipt.value("state",std::string{})=="completed";
        return {{"ok",completed&&receipt.value("ok",false)},{"status",swGetStatus(requestId)}};
    }
    try {
        auto result=work();
        g_swOperationReceipts.complete(requestId,action,result.value("ok",false));
        result["status"]["operation"]=g_swOperationReceipts.get(requestId);
        return result;
    }catch(...) {
        g_swOperationReceipts.complete(requestId,action,false);
        throw;
    }
}
static json swPublicOperation(bool restore,std::function<bool()> canceled,HANDLE revocationEvent=nullptr,SwScanJournal* prior=nullptr) {
    try {auto result=ymcc::staticwake::native::run(restore,std::move(canceled),revocationEvent,prior);result["status"]=swStatusSummary(result["status"]);return result;}
    catch(const std::exception& e) {
        auto status=ymcc::staticwake::emptyJournal();
        ymcc::staticwake::native::Native native;status=ymcc::staticwake::Policy(native.ports()).status();
        status["lastError"]=std::string("static-wake-exception: ")+e.what();status["failed"]=status["failed"].get<std::size_t>()+1;
        status["phase"]=restore?"restore-pending":"partial";
        return {{"ok",false},{"status",swStatusSummary(status)}};
    }
}
static json swScan(std::function<bool()> canceled,HANDLE revocationEvent,SwScanJournal* prior=nullptr) {
    return swPublicOperation(false,std::move(canceled),revocationEvent,prior);
}
static json swRestore(std::function<bool()> canceled = {}) {return swPublicOperation(true,std::move(canceled));}
