#pragma once
#include "mouse_mode_policy.h"
#include "game_application_catalog.h"
#include <utility>
namespace ymcc::mousePolicy {
struct AutoOverrides {
 bool valid=true;std::uint64_t epoch=0;
 std::vector<std::wstring> blacklist,whitelist;
};
// Match the same basename as gameApplications::base without making a copy.
inline wchar_t autoOverrideLower(wchar_t c){return static_cast<wchar_t>(towlower(c));}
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
inline bool matchesAutoOverrideName(std::wstring_view name,const std::vector<std::wstring>& rules){
 return std::any_of(rules.begin(),rules.end(),[&](const auto& rule){
  const auto other=autoOverrideName(rule);
  return std::equal(name.begin(),name.end(),other.begin(),other.end(),
   [](wchar_t a,wchar_t b){return autoOverrideLower(a)==autoOverrideLower(b);});
 });
}
inline bool manualMouseGameLibrary(std::wstring_view image){
 // Manual mode has always compared against literal catalog entries, not patterns.
 const auto name=autoOverrideName(image);
 const auto& platforms=ymcc::gameApplications::gameLibraries();
 return std::any_of(platforms.begin(),platforms.end(),[&](const auto& platform){
  return std::equal(name.begin(),name.end(),platform.begin(),platform.end(),
   [](wchar_t a,wchar_t b){return autoOverrideLower(a)==b;});
 });
}
inline Context applyAutoOverrides(Context context,std::wstring_view image,const AutoOverrides& rules){
 context.customRulesKnown=rules.valid;context.customRulesEpoch=rules.epoch;
 if(!context.identityKnown||image.empty())return context;
 const auto name=autoOverrideName(image);
 context.customRule=matchesAutoOverrideName(name,rules.blacklist)?-1:
  matchesAutoOverrideName(name,rules.whitelist)?1:0;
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
// Keep observed identity and rule inputs intact until the caller's final check.
inline ApplicationClassification classifyApplicationFacts(const Context& context,std::wstring_view image,
 const std::vector<std::wstring>& whitelist,const std::vector<std::wstring>& configured,bool targetMatches){
 using namespace ymcc::gameApplications;
 if(!context.identityKnown||image.empty())return {};
 // Copy only the filename, then apply the catalog's normal case and suffix rules.
 auto filename=std::wstring_view(image);
 const auto slash=filename.find_last_of(L"\\/");
 if(slash!=std::wstring_view::npos)filename.remove_prefix(slash+1);
 const auto executable=normalizeExecutableName(std::wstring(filename));
 const auto matchesName=[&](const std::vector<std::wstring>& patterns){
  return std::any_of(patterns.begin(),patterns.end(),[&](const auto& rule){return patternMatches(executable,rule);});
 };
 const bool emulator=matchesName(emulators());
 const bool gameLibrary=!emulator&&matchesName(gameLibraries());
 // Whitelisted executable names are explicit games, including renamed emulators.
 // A game blacklist alone does not exclude ordinary browser/office mouse use.
 const bool game=matchesName(whitelist)||matchesName(configured)||
  // Keep a positively identified game blocked during a shared observation refresh.
  // PID, process birth and full path must still identify the current foreground.
  (context.created!=0&&targetMatches);
 return {true,emulator,gameLibrary,game};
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
