#pragma once
#include "custom-steam-library/custom_steam_library_identity_cache.h"
#include "custom-steam-library/custom_steam_library_console_video.h"

// Read-only display relationship. Never use this for process targeting, Steam IDs or writes.
namespace ymcc::artwork {
inline std::string primaryForRuntime(const nlohmann::json& games,const std::string& executable,
                                     const std::function<void()>& check) {
    if(!games.is_array()||games.size()>10000)return {};
    auto key=[](const std::string& s){
        try{return custom_steam_library::identity_cache::executableKey(s);}
        catch(...){return std::string{};}
    };
    auto field=[](const nlohmann::json& row,const char* name){
        auto i=row.find(name);return i!=row.end()&&i->is_string()?i->get<std::string>():std::string{};
    };
    const auto wanted=key(executable);
    if(!wanted.ends_with("\\bin\\ps4rt.exe"))return {};
    std::string result;
    const nlohmann::json* owner=nullptr;
    for(const auto& game:games){
        if(check)check();
        if(!game.is_object())continue;
        const auto path=field(game,"primaryExecutable"),primary=key(path);
        if(primary==wanted)return {};
        auto rows=game.find("candidates");
        if(rows==game.end()||!rows->is_array())continue;
        unsigned selected=0,child=0;
        for(const auto& row:*rows){
            if(check)check();
            auto file=key(field(row,"path"));
            if(file!=wanted&&file!=primary)continue;
            if(file==wanted)++child;
            if(file==primary&&row.contains("selected")&&row.at("selected")==true&&field(row,"role")=="main-game")++selected;
        }
        if(!child)continue;
        const auto dir=key(field(game,"gameDirectory"));
        if(owner||dir.empty()||primary.empty()||!primary.ends_with(".exe")||
           primary.substr(0,primary.rfind('\\'))!=dir||!wanted.starts_with(dir+"\\")||
           wanted.find('\\',dir.size()+1)==std::string::npos||
           child!=1||selected!=1||rows->size()!=2||field(game,"status")!="ready"||
           field(game,"contentType")!="game"||field(game,"primaryRole")!="main-game"||
           !game.value("scanComplete",false)||!game.value("uniquePrimaryInvariant",false)||
           game.value("candidateLimitReached",false)||custom_steam_library::builtinExcludedSteamTool(game))return {};
        for(const auto& row:*rows)if(key(field(row,"path"))==wanted&&
            (field(row,"role")!="main-game"||!row.contains("selected")||row.at("selected")!=false))return {};
        // A shared runtime alone cannot identify a title. Require both catalog names.
        const auto folder=field(game,"gameDirectory");
        const auto stem=path.substr(path.find_last_of("\\/")+1);
        if(stem.size()<=4||!custom_steam_library::console_video::matchLocalGame(
            folder.substr(folder.find_last_of("\\/")+1),stem.substr(0,stem.size()-4)))return {};
        owner=&game;result=path;
    }
    if(!owner)return {};
    const auto primary=key(result);
    for(const auto& game:games){
        if(check)check();
        if(&game==owner)continue;
        if(key(field(game,"primaryExecutable"))==primary)return {};
        auto rows=game.find("candidates");
        if(rows!=game.end()&&rows->is_array())for(const auto& row:*rows)
            if(key(field(row,"path"))==primary)return {};
    }
    return result;
}
}
