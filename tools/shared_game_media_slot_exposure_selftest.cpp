#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../native/shared_game_media_server.h"
#include <iostream>

using namespace ymcc::media;

int wmain(int argc,wchar_t** argv){try{
    unsigned checks=0;
    auto check=[&](bool ok,const char* message){++checks;if(!ok)throw std::runtime_error(message);};
    check(argc==2,"fresh root argument required");
    const auto root=fs::absolute(argv[1]);
    check(fs::create_directory(root),"fixture root must be fresh");
    const auto artwork=root/L"artwork"/L"video";
    fs::create_directories(artwork);
    std::ofstream(artwork/L"media-static.jpg",std::ios::binary)<<"fixture";
    std::ofstream(artwork/L"media-dynamic.mp4",std::ios::binary)<<"fixture";
    Store store(root);
    Server server;
    const Json still={{"kind","image"},{"id","media-static"},{"extension","jpg"},{"mime","image/jpeg"},
                      {"storage","artwork/video/media-static.jpg"}};
    const Json video={{"kind","video"},{"id","media-dynamic"},{"extension","mp4"},{"mime","video/mp4"}};
    const Json entry={{"key","steam-570"},{"bindingRevision",4},{"asset",video},{"assets",{{"static",still},{"dynamic",video}}},
                      {"staticReady",true},{"dynamicReady",true},{"name","fixture"},{"playback",{{"start",8},{"end",38},{"fit","cover"}}}};
    auto expose=[&](const Json& row,const char* slot,bool candidate,fs::path& checked){
        if(candidate)return server.exposeSlot(store,row,slot,&checked);
        auto projection=row;
        projection["asset"]=row.at("assets").at(slot);
        return server.expose(store,projection,nullptr,&checked);
    };
    auto compare=[&](const Json& row,const char* slot,bool published,bool hadPath){
        fs::path a=L"sentinel",b=a;
        const auto old=expose(row,slot,false,a);
        const auto next=expose(row,slot,true,b);
        check(old==next&&old.empty()!=published,"old/new URL mismatch");
        check(a==b&&a.empty()!=hadPath,"old/new checked path mismatch");
        return old;
    };
    const auto stillUrl=compare(entry,"static",true,true);
    const auto videoUrl=compare(entry,"dynamic",true,true);
    check(stillUrl!=videoUrl,"fixture assets must have distinct URLs");
    check(server.expose(store,entry)==videoUrl,"slot exposure changed selected asset");
    auto noSelection=entry;noSelection.erase("asset");
    compare(noSelection,"static",true,true);
    auto deleted=entry;deleted["deleted"]=true;
    compare(deleted,"static",false,false);
    auto invalid=entry;invalid["invalidSlots"]={{"static","media-static"}};
    compare(invalid,"static",false,false);
    compare(invalid,"dynamic",true,true);
    auto stale=entry;stale["bindingRevision"]=3;
    compare(stale,"static",false,true);
    auto escaping=entry;escaping["assets"]["static"]["storage"]="artwork/../elsewhere.jpg";
    for(bool candidate:{false,true}){
        fs::path path=L"sentinel";
        bool rejected=false;
        try{expose(escaping,"static",candidate,path);}catch(const std::runtime_error& e){rejected=std::string_view(e.what())=="media-invalid-storage";}
        check(rejected&&path.empty(),"storage rejection differs");
    }

    auto cycles=[](){ULONG64 ticks=0;if(!QueryThreadCycleTime(GetCurrentThread(),&ticks))throw std::runtime_error("thread cycle query failed");return ticks;};
    auto measure=[&](bool candidate){
        const auto start=cycles();
        for(int i=0;i<256;++i){
            fs::path a,b;
            if(expose(entry,"static",candidate,a)!=stillUrl||expose(entry,"dynamic",candidate,b)!=videoUrl||a.empty()||b.empty())
                throw std::runtime_error("timed publication changed output");
        }
        return cycles()-start;
    };
    measure(false);measure(true);
    Json pairs=Json::array();
    for(int pair=0;pair<24;++pair){
        const bool first=(pair%2)==0;
        const auto a=measure(first),b=measure(!first);
        pairs.push_back({{"baseline",first?b:a},{"candidate",first?a:b}});
    }
    std::cout<<Json({{"ok",true},{"checks",checks},{"requestsPerArm",256},{"cycles",pairs}}).dump()<<'\n';
    return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
