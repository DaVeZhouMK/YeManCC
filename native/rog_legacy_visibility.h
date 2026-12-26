#pragma once
#include "legacy_native_visibility_parser.h"

// RC73XA 232805: old desktop mouse hides predate nativeVisibility. Discover
// ONE historical delta, never a command or authorization. No arbitrary log
// paths, timestamps, inferred PID continuity or "clean exit" shortcut.
namespace ymcc::rogLegacyVisibility {
using J=nlohmann::json;
using Claim=nativeRefreshWriter::Visibility;
using Owner=targetReturn::ProcessIdentity;
namespace old=legacyNativeVisibility;
namespace nw=nativeRefreshWriter;
struct Binding {
    std::string profile,targetPath,cliPath;
    std::uint64_t targetRevision=0;
};
inline std::optional<Claim> find(const std::vector<std::string_view>& files,const Binding& binding){
    using old::detail::boolean;
    using old::detail::count;
    using old::detail::snapshot;
    const bool xbox=binding.profile==nw::kXboxAllyXVisibility;
    if((!xbox && binding.profile!=nw::kAllyXVisibility) || !binding.targetRevision ||
       binding.targetPath.empty() || binding.cliPath.empty() || files.empty() || files.size()>old::maxFiles)return {};
    struct Evidence {
        Claim claim;
        std::uint64_t edge=0,power=0,revision=0;
        bool command=false,confirmed=false,ended=false,needsLeafReadback=false;
        std::string rootReservation;
        Owner rootWriter;
    };
    std::optional<Evidence> candidate;
    Owner board,ledger;
    std::uint64_t revision=0;
    std::size_t lines=0,bytes=0;
    try {
        for(auto file:files){
            if(file.size()>old::maxBytes-bytes)return {};
            bytes+=file.size();
            while(!file.empty()){
                const auto end=file.find('\n');
                if(end==std::string_view::npos || end>old::maxLineBytes || ++lines>old::maxLines)return {};
                auto row=file.substr(0,end);file.remove_prefix(end+1);
                if(!row.empty() && row.back()=='\r')row.remove_suffix(1);
                if(row.empty() || row.front()!='{' || row.back()!='}' || row.find('\0')!=row.npos)return {};
                // Canonical writer rows only. Do not deserialize unrelated
                // UI/input samples. Escaped/duplicate event keys are ambiguous.
                const auto at=row.find("\"event\":\"");
                if(at==row.npos || row.find("\"event\":",at+9)!=row.npos)return {};
                auto kind=row.substr(at+9);kind=kind.substr(0,kind.find('"'));
                if(kind!="machine-identity" && kind!="input-host-target-return-record" &&
                   kind!="native-foreground-isolation" && kind!="hidhide-cli-writer" &&
                   kind!="input-host-exit-fence" && kind!="session-clean-exit" &&
                   kind!="input-host-rog-visibility-return")continue;
                const auto j=old::detail::parse(row);
                if(j.at("event").get_ref<const std::string&>()!=kind)return {};
                std::uint64_t pid=0;
                if(!targetReturn::detail::uintValue(j.at("pid"),UINT32_MAX,pid))return {};
                Owner writer{static_cast<std::uint32_t>(pid),j.value("writerProcessCreation100ns","")};
                if(!targetReturn::detail::process(writer))return {};
                const auto same=[&](const Owner& other){return targetReturn::detail::sameProcess(writer,other);};
                const auto phase=j.value("phase","");
                if(kind=="machine-identity"){
                    board={};ledger={};
                    if(boolean(j,"resolved",true) && j.value("product","")==(xbox?"RC73XA":"RC72LA") &&
                       j.value("deviceClass","")==(xbox?"HandheldCompanion.Devices.XboxROGAllyX":"HandheldCompanion.Devices.ROGAllyX"))
                        board=writer;
                    else candidate.reset();
                    continue;
                }
                if(kind=="input-host-target-return-record"){
                    const auto next=j.value("revision",std::uint64_t{});
                    if(!next || !count(j,"revision",next) || !boolean(j,"ready",true) ||
                       !boolean(j,"historyBindingMatched",true) || j.value("recordPath","")!=binding.targetPath){
                        ledger={};candidate.reset();continue;
                    }
                    if(phase=="loaded"){
                        if(!same(board) || !count(j,"origins",0) || j.value("reason","")!="historical-duties-loaded"){
                            ledger={};candidate.reset();continue;
                        }
                        ledger=writer;
                    }
                    revision=next;
                    if(!candidate)continue;
                    auto& c=*candidate;
                    if(!same(ledger) || next!=c.revision+(phase=="loaded"?0:1))return {};
                    c.revision=next;
                    if(phase=="physical-path-reserved" || phase=="physical-path-settled"){
                        // 224233: a later Hosted switch temporarily borrowed
                        // the USB root only. This never grants root authority.
                        if(j.value("pathInstanceId","")!=c.claim.physicalRoot ||
                           j.value("physicalRoot","")!=c.claim.physicalRoot || !c.ended)return {};
                        const auto id=j.value("originKey","");
                        if(id.empty())return {};
                        if(phase=="physical-path-reserved"){
                            if(!c.rootReservation.empty())return {};
                            c.rootReservation=id;c.rootWriter=writer;
                        }else{
                            if(!same(c.rootWriter) || c.rootReservation!=id ||
                               j.value("reason","")!="exact-owned-path-readback-not-hidden")return {};
                            c.rootReservation.clear();
                        }
                    }else if(phase!="loaded" && phase!="target-reserved" &&
                             phase!="target-settled" && phase!="accepted-pin-recorded")return {};
                    continue;
                }
                if(kind=="native-foreground-isolation" && phase=="before-hide" && j.value("family","")=="rog" &&
                   j.contains("beforeConfigurationEvidence") &&
                   snapshot(j.at("beforeConfigurationEvidence"),0,0,"no-filter-for-selected-paths")){
                    candidate.reset();
                    if(!same(board) || !same(ledger) || !boolean(j,"desktopMouse",true) ||
                       j.value("desktopMouseBackend","")!="ymcc" || j.at("ownedPaths")!=J::array() ||
                       !boolean(j,"configurationReturned",false))continue;
                    const auto ids=j.at("xusbGameTargets").get<std::vector<std::string>>();
                    const auto root=j.value("sourceRoot","");
                    if(ids.size()!=1 || !nw::detail::allyXInstance(ids.front()) || !nw::detail::allyXInstance(root,true))continue;
                    Evidence e;e.revision=revision;e.edge=j.at("edge");e.power=j.at("powerGeneration");
                    if(!e.edge || !e.power || !count(j,"edge",e.edge) || !count(j,"powerGeneration",e.power))continue;
                    auto& v=e.claim;v.parent=writer;v.profile=binding.profile;v.physicalRoot=root;
                    v.locationPaths=j.at("locationPaths").get<std::vector<std::string>>();
                    v.transactionId=std::string(xbox?"nv-rc73xa-legacy-":"nv-rc72la-legacy-")+
                        std::to_string(pid)+"-"+writer.creationTime+"-"+std::to_string(e.edge);
                    v.paths.push_back({ids.front(),nw::VisibilityPathPhase::MayHaveIssued});
                    if(nw::detail::visibility(v))candidate=std::move(e);
                    continue;
                }
                if(!candidate)continue;
                auto& c=*candidate;const auto& v=c.claim;
                const auto& leaf=v.paths.front().instanceId;
                const bool original=same(v.parent);
                if(kind=="hidhide-cli-writer"){
                    const auto cmd=j.value("writerNormalCommandV1","");
                    if(phase!="settled" || j.value("recordPath","")!=binding.cliPath ||
                       j.value("reason","")!="exact-owned-CLI-root-and-subtree-exited"){
                        candidate.reset();continue;
                    }
                    if(cmd=="visibility-snapshot-batch" || cmd=="dev-all" || cmd=="app-reg" || cmd=="cloak-on")continue;
                    if(cmd=="dev-hide" && original && !c.command && !c.ended && count(j,"powerGeneration",c.power) &&
                       !j.value("attemptId","").empty() && j.value("childPid",0U) &&
                       targetReturn::detail::decimal(j.value("childBirth",""))){c.command=true;continue;}
                    if((cmd=="dev-hide" || cmd=="dev-unhide") && !c.rootReservation.empty() && same(c.rootWriter)){
                        c.needsLeafReadback=true;continue;
                    }
                    candidate.reset();continue;
                }
                if(kind=="input-host-rog-visibility-return" &&
                   (boolean(j,"unhideAttempted",true) || boolean(j,"configurationReturned",true) ||
                    j.value("stage","")=="observed-game-path-clear")){candidate.reset();continue;}
                if(kind=="input-host-exit-fence" && original && phase=="raised"){
                    if(!c.confirmed || !count(j,"powerGeneration",c.power) || j.value("trigger","")!="end-session"){
                        candidate.reset();continue;
                    }
                    c.ended=true;continue;
                }
                if(kind=="session-clean-exit" && original && !boolean(j,"deviceReturnProven",false)){
                    candidate.reset();continue;
                }
                if(kind!="native-foreground-isolation")continue;
                if(!original){
                    if(!c.ended || !j.contains("xusbGameTargets") || j.at("xusbGameTargets")!=J::array({leaf}))continue;
                    if(j.at("ownedPaths")!=J::array() || j.value("sourceRoot","")!=v.physicalRoot)return {};
                    for(const char* key:{"beforeConfigurationEvidence","hiddenConfigurationEvidence","returnConfigurationEvidence"})
                        if(j.contains(key) && !j.at(key).is_null() &&
                           (!count(j.at(key),"selectedHiddenCount",1) || !count(j.at(key),"unownedSelectedHiddenCount",1)))return {};
                    if(c.rootReservation.empty() && phase=="before-hide"){
                        const auto& check=j.at("beforeConfigurationEvidence");
                        if(boolean(check,"snapshotRead",true) && boolean(check,"selectedPathsComplete",true) &&
                           check.value("selectedConfiguration","")=="hidden-from-unlisted-readers" &&
                           count(check,"selectedHiddenCount",1) && count(check,"unownedSelectedHiddenCount",1) &&
                           count(check,"ownedStillHiddenCount",0))c.needsLeafReadback=false;
                    }
                    continue;
                }
                if(!count(j,"powerGeneration",c.power) || !count(j,"edge",c.edge) || c.ended ||
                   !boolean(j,"configurationReturned",false) || phase=="before-return" ||
                   j.value("sourceRoot","")!=v.physicalRoot || j.at("xusbGameTargets")!=J::array({leaf})){
                    candidate.reset();continue;
                }
                if(phase=="config-cycle-accepted" && c.command && j.at("ownedPaths")==J::array({leaf}) &&
                   j.value("helperGameTarget","")==leaf && boolean(j,"desktopMouse",true) &&
                   j.value("desktopMouseBackend","")=="ymcc" && boolean(j,"cycleAccepted",true) &&
                   boolean(j,"cycleForRestore",false) && count(j,"helperExitCode",0) &&
                   j.at("locationPaths")==v.locationPaths &&
                   snapshot(j.at("beforeConfigurationEvidence"),0,0,"no-filter-for-selected-paths") &&
                   snapshot(j.at("hiddenConfigurationEvidence"),1,1,"hidden-from-unlisted-readers"))
                    c.confirmed=true;
            }
        }
    }catch(...){return {};}
    if(!candidate || !candidate->ended || candidate->needsLeafReadback || !candidate->rootReservation.empty() ||
       candidate->revision!=binding.targetRevision)return {};
    return candidate->claim;
}
} // namespace ymcc::rogLegacyVisibility
