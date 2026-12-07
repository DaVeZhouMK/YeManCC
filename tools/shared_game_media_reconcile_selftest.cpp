#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "../native/shared_game_media_server.h"
#include <iostream>

using namespace ymcc::media;

static void require(bool ok,const char* what){if(!ok)throw std::runtime_error(what);}

static int head(const std::string& url){
    const auto colon=url.find(':',7),slash=url.find('/',colon);
    require(colon!=std::string::npos&&slash!=std::string::npos,"URL missing");
    const auto port=url.substr(colon+1,slash-colon-1);
    struct Socket {SOCKET fd=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);~Socket(){if(fd!=INVALID_SOCKET)closesocket(fd);}} client;
    sockaddr_in dest{};dest.sin_family=AF_INET;dest.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    dest.sin_port=htons(static_cast<unsigned short>(std::stoi(port)));
    require(client.fd!=INVALID_SOCKET&&connect(client.fd,reinterpret_cast<sockaddr*>(&dest),sizeof dest)==0,"fixture connect");
    const DWORD timeout=3000;
    require(setsockopt(client.fd,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<const char*>(&timeout),sizeof timeout)==0,"fixture timeout");
    const auto request="HEAD "+url.substr(slash)+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\nConnection: close\r\n\r\n";
    require(send(client.fd,request.data(),static_cast<int>(request.size()),0)==static_cast<int>(request.size()),"fixture send");
    std::string response;
    char buffer[512];
    while(response.find('\n')==std::string::npos&&response.size()<512){
        const int got=recv(client.fd,buffer,sizeof buffer,0);
        require(got>0,"fixture response");
        response.append(buffer,got);
    }
    require(response.starts_with("HTTP/1.1 ")&&response.size()>=12,"fixture HTTP status");
    return std::stoi(response.substr(9,3));
}

static ULONG64 cycles(){ULONG64 n=0;require(QueryThreadCycleTime(GetCurrentThread(),&n)!=FALSE,"thread cycles");return n;}

int wmain(int argc,wchar_t** argv){try{
    require(argc==2,"fresh root required");
    const auto root=fs::absolute(argv[1]);
    require(fs::create_directory(root),"fixture root not fresh");
    Store store(root);
    Server server;
    const Json still={{"id","still"},{"extension","jpg"},{"kind","image"},{"mime","image/jpeg"}};
    const Json reduced={{"id","0123456789abcdef0123456789abcdef"},{"extension","mp4"},{"kind","video"},{"mime","video/mp4"},
                        {"cadence",{{"schema",1},{"exceeds30",false}}}};
    const Json oldVideo={{"id","video"},{"revision","a"},{"extension","mp4"},{"kind","video"},{"mime","video/mp4"}};
    auto video=oldVideo;
    video["playback30"]={{"policy",playback30Policy},{"sourceId","video"},{"sourceRevision","a"},{"asset",reduced}};
    auto stillOther=still;stillOther["id"]="other";
    for(const auto* asset:{&still,&reduced,&oldVideo,static_cast<const Json*>(&stillOther)}){
        const auto path=store.assetPath(*asset);
        fs::create_directories(path.parent_path());
        std::ofstream stream(path,std::ios::binary);stream<<"fixture";require(static_cast<bool>(stream),"fixture write");
    }
    const Json entry={{"key","steam-570"},{"bindingRevision",4},{"asset",video},{"assets",{{"static",still},{"dynamic",video}}}};
    const Json other={{"key","steam-571"},{"bindingRevision",4},{"asset",stillOther},{"assets",{{"static",stillOther}}}};
    auto early=entry;early["asset"]=oldVideo;early["assets"]["dynamic"]=oldVideo;
    const auto a=server.exposeSlot(store,entry,"static"),b=server.expose(store,entry),d=server.expose(store,entry,&reduced),o=server.expose(store,other);
    Json checks=Json::object();
    auto verify=[&](const char* name,bool ok){require(ok,name);checks[name]=ok;};
    verify("initial",head(a)==200&&head(b)==200&&head(d)==200&&head(o)==200);
    server.reconcile(early);
    verify("late-same-revision",head(a)==200&&head(b)==200&&head(d)==200);

    auto warm=[&](int n){for(int i=0;i<n;++i){server.reconcile(early);server.reconcile(entry);}};
    warm(2000);
    Json measurements=Json::array();
    for(int i=0;i<7;++i){const auto first=cycles();warm(16000);measurements.push_back(cycles()-first);}
    verify("retained-after-timing",head(a)==200&&head(b)==200&&head(d)==200);

    auto duplicate=early;
    duplicate["assets"]["static"]=oldVideo;
    duplicate["assets"]["static"]["playback30RejectedPolicy"]=playback30Policy;
    server.reconcile(duplicate);
    verify("duplicate-with-eligible-source",head(a)==404&&head(b)==200&&head(d)==200);
    auto rejected=duplicate;rejected["assets"]["dynamic"]["playback30RejectedPolicy"]=playback30Policy;
    server.reconcile(rejected);
    verify("rejected-sources-keep-original",head(b)==200&&head(d)==404);
    auto invalid=entry;invalid["bindingRevision"]=5;invalid["invalidSlots"]={{"dynamic","video"}};
    server.reconcile(invalid);
    verify("invalid-source-revokes",head(b)==404&&head(d)==404);
    verify("stale-cannot-republish",server.expose(store,entry).empty()&&server.expose(store,entry,&reduced).empty());
    verify("unrelated-key-unaffected",head(o)==200);
    std::cout<<Json({{"ok",true},{"checks",checks},{"cycles",measurements},{"callsPerMeasurement",32000}}).dump()<<'\n';
    return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
