#pragma once
#include <mutex>
#include <atomic>
#include <cstdint>
#include <string>
#include <string_view>
namespace fan_history {
using U=std::uint64_t;
struct Identity {
 U scopeHigh,scopeLow,requestHigh,requestLow,pid,birth;
 bool valid() const noexcept {return (scopeHigh||scopeLow)&&(requestHigh||requestLow)&&pid&&birth;}
 bool operator==(const Identity&)const=default;
};
// Sole writer at admitted physical close. No process handles, scope references
// or host callbacks. Losing a diagnostic under contention is preferable to waiting.
enum class Partial : unsigned char { None, Unspecified, Mid };
// This describes the Host snapshot returned by this POST, NOT a per-channel
// physical measurement. The last write may predate an already closed session.
template<class Json> Partial lastPartial(const Json& response) noexcept {
 try{
  if(!response.is_object()||response.at("ok")!=true||response.contains("deduplicated"))return Partial::None;
  const auto& s=response.at("state");
  if(!s.is_object()||s.at("state")!="Suspended"||s.at("hardwareWritesObserved")!=true||
     s.at("mockZeroHardwareEvidence")!=false||s.at("hardwareWritesEnabled")!=false||
     s.at("lastControlWriteEvidence")!="partial-channel-evidence-not-success")return Partial::None;
  const auto it=s.find("oemReleaseActionEvidence");
  if(it==s.end()||!it->is_string())return Partial::Unspecified;
  const std::string_view raw=it->template get_ref<const std::string&>();
  constexpr std::string_view prefix="primary[hc-profile verdict=partial receipts=3 explicitFailure=False unknown=False noneTransported=False detail=operation=oem-restore scope=scope-";
  constexpr std::string_view suffix=" receipts=[CPU:TransportedComplete,GPU:TransportedComplete,Mid:InitiatedFailed/win32=1] explicitFailures=[Mid:InitiatedFailed] unknown=[] transported=2] fallback[skipped-hc-native-path-available] merged=proven-by-scope-receipts";
  if(raw.size()<=prefix.size()+suffix.size()||raw.size()>prefix.size()+suffix.size()+20||
     !raw.starts_with(prefix)||!raw.ends_with(suffix))return Partial::Unspecified;
  const auto scope=raw.substr(prefix.size(),raw.size()-prefix.size()-suffix.size());
  if(scope.front()=='0'||scope.find_first_not_of("0123456789")!=scope.npos)return Partial::Unspecified;
  return Partial::Mid;
 }catch(...){return Partial::None;}
}
class Journal {
 struct Slot {Identity key; U entry,gen,closed,returned; bool ambiguous,minimumSkipped; U partialAt{}; Partial partial{};};
 Slot slots[64]{};
 unsigned cursor{};
 std::mutex mx;
public:
 void close(Identity id,U entry,U gen,U now,bool minimumSkipped=false) noexcept {
  if(!id.valid()||!entry||!gen||now<entry)return;
  try {
   std::unique_lock lock(mx,std::try_to_lock); if(!lock)return;
   bool conflict=false;
   for(auto& s:slots)if(s.entry&&(s.entry==entry||s.gen==gen||s.key==id)){
    if(s.entry==entry&&s.gen==gen&&s.key==id)return;
    s.ambiguous=conflict=true;
   }
   slots[cursor++%64]={id,entry,gen,now,0,conflict,minimumSkipped};
  }catch(...){}
 }
 // Only after authenticated provider settlement Returned + AllReturned.
 void returned(Identity id,U now) noexcept {
  if(!id.valid())return;
  try {
   std::unique_lock lock(mx,std::try_to_lock); if(!lock)return;
   for(auto& s:slots)if(s.key==id&&!s.ambiguous&&!s.returned&&now>=s.closed)s.returned=now;
  }catch(...){}
 }
 void notePartial(U gen,U now,Partial value) noexcept {
  if(!gen||!now||value==Partial::None)return;
  try{
   std::unique_lock lock(mx,std::try_to_lock); if(!lock)return;
   for(auto& s:slots)if(s.gen==gen&&!s.ambiguous&&now>=s.closed){
    if(!s.partialAt){s.partialAt=now;s.partial=value;}
    else if(s.partial!=value)s.partial=Partial::Unspecified;
   }
  }catch(...){}
 }
 struct Close { U at{}; bool minimumSkipped{}; Partial partial{}; U partialAt{}; };
 U read(U entry,U end,Close* closeInfo=nullptr) noexcept {
  if(closeInfo)*closeInfo={};
  if(!entry||end<=entry)return 0;
  try {
   std::unique_lock lock(mx,std::try_to_lock); if(!lock)return 0;
   for(const auto& s:slots)if(s.entry==entry&&!s.ambiguous&&s.closed<end){
    if(closeInfo)*closeInfo={s.closed,s.minimumSkipped,s.partialAt&&s.partialAt<end?s.partial:Partial::None,s.partialAt<end?s.partialAt:0};
    return s.returned<end?s.returned:0;
   }
  }catch(...){}
  return 0;
 }
};

inline Journal journal;
// Single latest successful Host cleanup response. No retained handles, no
// waiting and no inference about physical RPM or actual OEM write time.
class CleanupReceipt {
 std::mutex guard;
 U generation{},edge{},returned{};
public:
 void note(U g,U e,U at) noexcept {
  if(!g||!e||at<=e)return;
  try{
   std::unique_lock lock(guard,std::try_to_lock);
   if(!lock||e<=edge)return;
   generation=g;edge=e;returned=at;
  }catch(...){}
 }
 U afterWake(U g,U e,U wake,U end) noexcept {
  if(!g||!e||wake<=e||end<=wake)return 0;
  try{
   std::unique_lock lock(guard,std::try_to_lock);
   if(lock&&generation==g&&edge==e&&returned>wake&&returned<end)return returned;
  }catch(...){}
  return 0;
 }
};
inline CleanupReceipt cleanup;
// A bare PBT has no 506 identity yet. Keep only the actual skip decision,
// not a fabricated Close or a controller-return receipt.
inline std::atomic<U> unavailableAt{0};
inline bool unavailableFor(U entry,U exit,U boundary,U resume) noexcept {
    return entry&&boundary>=entry&&boundary-entry<10000000ULL&&boundary<exit&&
        (!resume||boundary<resume)&&unavailableAt.load(std::memory_order_acquire)==boundary;
}
struct Boundary {U entry,gen;bool minimumSkipped=false;};
inline thread_local Boundary pending{};
struct Disarm {
 Boundary previous;
 Disarm(U entry,U gen,bool skipped=false) noexcept : previous(pending){pending={entry,gen,skipped};}
 ~Disarm(){pending=previous;}
};
template<class Binding> Identity identity(const Binding& b) noexcept {
 return {b.scope.high,b.scope.low,b.request.high,b.request.low,b.consumer.pid,b.consumer.birth100ns};
}
}
