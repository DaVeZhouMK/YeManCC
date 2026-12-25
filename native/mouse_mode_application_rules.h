#pragma once
#include "mouse_mode_policy.h"
#include "game_application_catalog.h"
#include <utility>
#include <bit>
namespace ymcc::mousePolicy {
struct AutoOverrides {
 bool valid=true;std::uint64_t epoch=0;
 std::vector<std::wstring> blacklist,whitelist;
 // Set only after validating both lists. Raw and partially parsed rules keep the path-aware matcher.
 bool validatedExeNames=false;
};
// Match the same basename as gameApplications::base without making a copy.
inline wchar_t autoOverrideLower(wchar_t c){return static_cast<wchar_t>(towlower(c));}
inline bool sameMouseImageChar(wchar_t a,wchar_t b){
 return a==b||autoOverrideLower(a)==autoOverrideLower(b);
}
// The held image is usually already folded. Preserve the current CRT fold
// without copying unless a character actually changes.
inline std::wstring_view borrowFoldedMouseImage(std::wstring_view image,std::wstring& storage){
 for(std::size_t i=0;i<image.size();++i){
  const auto folded=autoOverrideLower(image[i]);
  if(folded==image[i])continue;
  storage.assign(image);
  storage[i]=folded;
  for(++i;i<image.size();++i)storage[i]=autoOverrideLower(image[i]);
  return storage;
 }
 return image;
}
inline std::wstring_view autoOverrideName(std::wstring_view path){
 const auto slash=path.find_last_of(L"\\/");
 if(slash!=std::wstring_view::npos)path.remove_prefix(slash+1);
 constexpr std::wstring_view suffix=L".exe";
 if(path.size()>=suffix.size()&&std::equal(suffix.begin(),suffix.end(),path.end()-suffix.size(),
    [](wchar_t a,wchar_t b){return a==autoOverrideLower(b);}))path.remove_suffix(suffix.size());
 return path;
}
inline bool matchesAutoOverrideName(std::wstring_view name,const std::vector<std::wstring>& rules,bool validatedExeNames){
 return std::any_of(rules.begin(),rules.end(),[&](const auto& rule){
  const auto other=validatedExeNames?std::wstring_view(rule).substr(0,rule.size()-4):autoOverrideName(rule);
  return std::equal(name.begin(),name.end(),other.begin(),other.end(),
   sameMouseImageChar);
 });
}
// Reject impossible literal names before the manual and Auto catalog lookups.
// Collisions only cost an exact lookup. A future wildcard disables this shortcut.
inline constexpr auto kLibraryInitialLengths=[] {
 std::array<std::uint64_t,128> masks{};
 for(auto name:ymcc::gameApplications::kGameLibraryRules){
  if(name.empty()||name.front()>=masks.size()||name.find_first_of(L"*?")!=name.npos){
   masks.fill(~std::uint64_t{});break;
  }
  masks[name.front()]|=std::uint64_t{1}<<(name.size()%64);
 }
 return masks;
}();
inline bool possibleLibraryName(wchar_t initial,std::size_t length){
 return initial>=kLibraryInitialLengths.size()||
  (kLibraryInitialLengths[initial]&(std::uint64_t{1}<<(length%64)))!=0;
}
// Manual mode matches literal entries. Group by length once so unrelated
// names never need a fold or allocation, even for a long foreground basename.
inline constexpr auto kManualLibraryByLength=[] {
 auto rules=ymcc::gameApplications::kGameLibraryRules;
 std::sort(rules.begin(),rules.end(),[](auto a,auto b){return a.size()<b.size();});
 return rules;
}();
inline constexpr auto kManualLibraryOffsets=[] {
 std::array<std::size_t,kManualLibraryByLength.back().size()+2> offsets{};
 std::size_t i=0;
 for(std::size_t len=0;len<offsets.size();++len){
  while(i<kManualLibraryByLength.size()&&kManualLibraryByLength[i].size()<len)++i;
  offsets[len]=i;
 }
 return offsets;
}();
inline bool manualMouseGameLibraryName(std::wstring_view name){
 if(name.size()>kManualLibraryByLength.back().size())return false;
 if(!name.empty()&&!possibleLibraryName(autoOverrideLower(name.front()),name.size()))return false;
 const auto match=[&](std::wstring_view platform){
  return std::equal(name.begin(),name.end(),platform.begin(),platform.end(),
   [](wchar_t a,wchar_t b){return autoOverrideLower(a)==b;});
 };
 constexpr auto first=ymcc::gameApplications::kGameLibraryRules.front();
 if(match(first))return true;
 const auto begin=kManualLibraryByLength.begin()+kManualLibraryOffsets[name.size()];
 const auto end=kManualLibraryByLength.begin()+kManualLibraryOffsets[name.size()+1];
 return std::any_of(begin,end,[&](auto candidate){return candidate!=first&&match(candidate);});
}
inline bool nativeMouseLibrarySurface(const Context& context,std::wstring_view executable){
 if(!context.exclusiveDesktop||!context.identityKnown||!context.pid||!context.created||
    context.foregroundClass!="YeManSteamLibraryWorkspace")return false;
 const auto matches=[&](std::wstring_view name){
  return std::equal(executable.begin(),executable.end(),name.begin(),name.end(),
    [](wchar_t a,wchar_t b){return autoOverrideLower(a)==b;});
 };
 return matches(L"customsteamlibrary")||matches(L"steamlibraryworkspace");
}
inline void applyAutoOverrideName(Context& context,std::wstring_view name,bool imagePresent,const AutoOverrides& rules){
 context.customRulesKnown=rules.valid;context.customRulesEpoch=rules.epoch;
 if(!context.identityKnown||!imagePresent)return;
 if(rules.blacklist.empty()&&rules.whitelist.empty()){context.customRule=0;return;}
 context.customRule=matchesAutoOverrideName(name,rules.blacklist,rules.validatedExeNames)?-1:
  matchesAutoOverrideName(name,rules.whitelist,rules.validatedExeNames)?1:0;
}
inline Context applyAutoOverrides(Context context,std::wstring_view image,const AutoOverrides& rules){
 const bool usable=context.identityKnown&&!image.empty();
 applyAutoOverrideName(context,usable?autoOverrideName(image):std::wstring_view{},usable,rules);
 return context;
}
struct GameContextRules{
 bool observationKnown=false;std::uint32_t targetPid=0;std::uint64_t targetCreated=0,rulesEpoch=0;
 std::wstring_view targetPath;std::vector<std::wstring> whitelist,configured;
 std::string observation;
};
// The foreground image is already lowercased. The target path borrows the
// held game observation and uses the same CRT fold without building a copy.
inline bool matchesGameTarget(const Context& context,std::wstring_view image,const GameContextRules& rules){
 return context.pid==rules.targetPid&&context.created==rules.targetCreated&&
  std::equal(image.begin(),image.end(),rules.targetPath.begin(),rules.targetPath.end(),
   [](wchar_t a,wchar_t b){return a==autoOverrideLower(b);});
}
struct ApplicationClassification {
 bool applies=false,emulator=false,gameLibrary=false,game=false;
};
// Index the immutable emulator patterns only. Each candidate still uses
// the original wildcard matcher, in catalog order.
inline bool matchesMouseEmulator(std::wstring_view executable){
 using namespace ymcc::gameApplications;
 const auto& rules=emulators();
 static const auto first=[]{
  std::array<std::uint64_t,128> masks{};
  const auto& entries=ymcc::gameApplications::emulators();
  if(entries.size()<=64)for(std::size_t i=0;i<entries.size();++i){
   const auto& rule=entries[i];
   if(rule.empty()||rule.front()>=128||rule.front()==L'*'||rule.front()==L'?'){
    masks.fill(~std::uint64_t{});break;
   }
   masks[rule.front()]|=std::uint64_t{1}<<i;
  }
  return masks;
 }();
 const auto mask=executable.empty()||executable.front()>=128?~std::uint64_t{}:first[executable.front()];
 if(rules.size()>64||mask==~std::uint64_t{})
  return std::any_of(rules.begin(),rules.end(),[&](const auto& rule){return patternMatches(executable,rule);});
 for(auto bits=mask;bits;bits&=bits-1)
  if(patternMatches(executable,rules[std::countr_zero(bits)]))return true;
 return false;
}
inline ApplicationClassification classifyExecutableFacts(const Context& context,std::wstring_view executable,
 const std::vector<std::wstring>& whitelist,const std::vector<std::wstring>& configured,bool targetMatches){
 using namespace ymcc::gameApplications;
 const auto matchesName=[&](const std::vector<std::wstring>& patterns){
  return std::any_of(patterns.begin(),patterns.end(),[&](const auto& rule){return patternMatches(executable,rule);});
 };
 const bool emulator=matchesMouseEmulator(executable);
 const bool gameLibrary=nativeMouseLibrarySurface(context,executable)||(!emulator&&
  (executable.empty()||possibleLibraryName(executable.front(),executable.size()))&&matchesGameLibraryName(executable));
 // A matching PID, process birth and full path already prove this foreground game.
 // Keep that proof through a shared observation refresh and skip the name rules.
 // Explicit whitelist and configured names still qualify other foreground games.
 const bool game=!isNonGameUtility(executable)&&(!gameLibrary||!isOemFrontend(executable))&&
  ((context.created!=0&&targetMatches)||matchesName(whitelist)||matchesName(configured));
 return {true,emulator,gameLibrary,game};
}
inline std::wstring_view applicationFilename(std::wstring_view image){
 const auto slash=image.find_last_of(L"\\/");
 return slash==std::wstring_view::npos?image:image.substr(slash+1);
}
// Strip exactly one suffix from the already folded filename, not the path.
inline std::wstring_view foldedApplicationExecutable(std::wstring_view filename){
 if(filename.ends_with(L".exe"))filename.remove_suffix(4);
 return filename;
}
inline std::wstring_view foldedForegroundExecutable(std::wstring_view foldedImage){
 return foldedApplicationExecutable(applicationFilename(foldedImage));
}
// Only a matching PID and birth need the directory fold. Compare the full
// path, reusing the filename folded by the same foreground observation.
inline bool matchesGameTargetWithFoldedFilename(const Context& context,std::wstring_view image,
 std::wstring_view foldedFilename,const GameContextRules& rules){
 if(context.pid!=rules.targetPid||context.created!=rules.targetCreated||image.size()!=rules.targetPath.size()||
    foldedFilename.size()>image.size())return false;
 const auto prefix=image.size()-foldedFilename.size();
 const auto imageDirectory=image.substr(0,prefix);
 const auto targetDirectory=rules.targetPath.substr(0,prefix);
 return (imageDirectory==targetDirectory||
  std::equal(imageDirectory.begin(),imageDirectory.end(),targetDirectory.begin(),sameMouseImageChar))&&
  std::equal(foldedFilename.begin(),foldedFilename.end(),rules.targetPath.begin()+prefix,
   [](wchar_t a,wchar_t b){return a==autoOverrideLower(b);});
}
inline ApplicationClassification classifyFoldedApplicationFacts(const Context& context,std::wstring_view foldedImage,
 const std::vector<std::wstring>& whitelist,const std::vector<std::wstring>& configured,bool targetMatches){
 if(!context.identityKnown||foldedImage.empty())return {};
 return classifyExecutableFacts(context,foldedForegroundExecutable(foldedImage),whitelist,configured,targetMatches);
}
inline ApplicationClassification classifyApplicationFacts(const Context& context,std::wstring_view image,
 const std::vector<std::wstring>& whitelist,const std::vector<std::wstring>& configured,bool targetMatches){
 if(!context.identityKnown||image.empty())return {};
 const auto executable=ymcc::gameApplications::normalizeExecutableName(std::wstring(applicationFilename(image)));
 return classifyExecutableFacts(context,executable,whitelist,configured,targetMatches);
}
inline void applyApplicationFacts(Context& context,const GameContextRules& rules,const ApplicationClassification& facts){
 context.rulesEpoch=rules.rulesEpoch;context.gameTargetPid=rules.targetPid;context.gameObservation=rules.observation;
 if(!facts.applies)return;
 context.emulator=facts.emulator;context.gameLibrary=facts.gameLibrary;
 context.classificationKnown=rules.observationKnown;context.game=facts.game;
 context.applicationCategory=context.emulator?"emulator":context.gameLibrary?"game-library":context.game?"game":"ordinary";
}
inline Context classifyApplicationsBorrowed(Context context,const std::wstring& image,const GameContextRules& rules,
 const std::vector<std::wstring>& whitelist,const std::vector<std::wstring>& configured,bool targetMatches){
 const auto facts=classifyApplicationFacts(context,image,whitelist,configured,targetMatches);
 applyApplicationFacts(context,rules,facts);
 return context;
}
inline Context classifyApplications(Context context,const std::wstring& image,const GameContextRules& rules){
 const bool targetMatches=matchesGameTarget(context,image,rules);
 return classifyApplicationsBorrowed(std::move(context),image,rules,rules.whitelist,rules.configured,targetMatches);
}
}
