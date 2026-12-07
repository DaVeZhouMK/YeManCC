#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "shared_game_media.h"
#include <iostream>

using namespace ymcc::media;

int wmain(int argc,wchar_t** argv){
    try{
        if(argc!=2)throw std::runtime_error("owned scratch directory required");
        const auto root=fs::path(argv[1]);
        const auto path=root/L"index.json";
        const auto write=[&](const std::string& bytes){
            std::ofstream out(path,std::ios::binary|std::ios::trunc);
            out.write(bytes.data(),static_cast<std::streamsize>(bytes.size()));
            if(!out)throw std::runtime_error("seed write failed");
        };
        const auto require=[](bool value,const char* message){if(!value)throw std::runtime_error(message);};
        const auto parsed=[](Json){return std::string{};};
        const auto fresh=[](std::string bytes){return bytes;};
        const auto demand=[&]{return readMediaObserved(path,parsed,fresh);};
        require(read(path)==Json::object(),"missing document changed");
        fs::create_directory(path);
        bool directoryRejected=false;
        try{read(path);}catch(const std::runtime_error& error){directoryRejected=std::string_view(error.what())=="media-index-unreadable";}
        require(directoryRejected,"directory not refused");
        fs::remove(path);
        write("{\"v\":1}");
        const auto stamp=fs::last_write_time(path);
        require(read(path).at("v")==1,"initial read changed");
        write("{\"v\":2}");
        fs::last_write_time(path,stamp);
        require(read(path).at("v")==2,"same-size same-time replacement not observed");
        write("{");
        bool invalidRejected=false;
        try{read(path);}catch(const Json::parse_error&){invalidRejected=true;}
        require(invalidRejected,"invalid JSON not refused");
        std::string seed="{\"entries\":{},\"padding\":\"";
        seed+=std::string(189215-seed.size()-2,'x');seed+="\"}";
        write(seed);
        unsigned long long total=0;
        Json costs=Json::array();
        for(int sample=0;sample<11;++sample){
            ULONG64 before=0,after=0;
            const auto begin=std::chrono::steady_clock::now();
            require(QueryThreadCycleTime(GetCurrentThread(),&before)!=FALSE,"initial cycle query failed");
            for(int i=0;i<160;++i){
                const auto bytes=demand();
                require(bytes==seed,"fresh bytes changed");
                total+=bytes.size();
            }
            require(QueryThreadCycleTime(GetCurrentThread(),&after)!=FALSE,"final cycle query failed");
            const double wallMs=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-begin).count();
            costs.push_back({{"cycles",after-before},{"wallMs",wallMs}});
        }
        std::cout<<Json{{"status","PASS"},{"totalFreshBytes",total},{"samples",costs}}.dump()<<'\n';
        return 0;
    }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
