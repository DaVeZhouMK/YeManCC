// Real loopback socket workers with a controlled shared reader. No browser,
// installed application, real power changes or remote Internet access.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <windows.h>
#include <atomic>
#include <iostream>
static std::atomic<unsigned> acceptEntered{0};
static SOCKET WSAAPI acceptFixture(SOCKET s,sockaddr* address,int* length){
    ++acceptEntered;return ::accept(s,address,length);
}
#define accept acceptFixture
#include "shared_game_media_server.h"
#undef accept
using namespace ymcc::media;
namespace power=ymcc::sleeppower;
static std::atomic<unsigned> phase{0};
static int __cdecl readPower(power::SharedPowerV1* value,uint32_t size){
    if(!value||size!=sizeof(*value))return 0;
    const auto current=phase.load();if(current==3)return 0;
    *value={};value->generation=1;value->suspendSerial=1;
    value->observedNotificationSequence=current==0?1:2;
    value->publicationRevision=current+1;
    value->flags=power::kKnown|(current==1?power::kNotificationPending:power::kHardwareAllowed);
    return 1;
}
struct Peer {
    SOCKET socket=INVALID_SOCKET;
    ~Peer(){if(socket!=INVALID_SOCKET)closesocket(socket);}
    Peer(const Peer&)=delete;Peer& operator=(const Peer&)=delete;
    explicit Peer(unsigned short port){
        socket=::socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);
        sockaddr_in target{};target.sin_family=AF_INET;target.sin_port=htons(port);target.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
        const DWORD timeout=3000;setsockopt(socket,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<const char*>(&timeout),sizeof timeout);
        if(connect(socket,reinterpret_cast<sockaddr*>(&target),sizeof target)){
            if(socket!=INVALID_SOCKET)closesocket(socket);socket=INVALID_SOCKET;throw std::runtime_error("connect");
        }
    }
    std::string request(const std::string& url,bool range=false) const {
        const auto slash=url.find('/',17);const auto port=url.substr(17,slash-17);
        const auto request="GET "+url.substr(slash)+" HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\n"+(range?"Range: bytes=0-3\r\n":"")+"Connection: close\r\n\r\n";
        if(send(socket,request.data(),static_cast<int>(request.size()),0)!=static_cast<int>(request.size()))throw std::runtime_error("send");
        std::string response;char bytes[4096];
        for(int n;(n=recv(socket,bytes,sizeof bytes,0))>0;)response.append(bytes,n);
        return response;
    }
};
static void awaitAccept(unsigned next){
    const auto end=GetTickCount64()+2000;
    while(acceptEntered.load()<next&&GetTickCount64()<end)Sleep(1);
    if(acceptEntered.load()<next)throw std::runtime_error("accept-barrier-timeout");
}
int wmain(int argc,wchar_t** argv){try{
    if(argc!=2)throw std::runtime_error("fresh fixture root required");
    const auto root=fs::absolute(argv[1]);if(fs::exists(root))throw std::runtime_error("root exists");fs::create_directories(root);
    Store store(root);Server server(readPower);
    const auto clip=root/L"source.mp4",still=root/L"source.png";
    {std::ofstream out(clip,std::ios::binary);out.write("\0\0\0\x18" "ftypisom-fixture-data",24);}
    {std::ofstream out(still,std::ios::binary);out.write("\x89PNG\r\n\x1a\n" "fixture",15);}
    auto video=store.publish(store.begin({{"appId",38801},{"name","Video ingress fixture"}}),clip,true);store.finish(video);
    auto image=store.publish(store.begin({{"appId",38802},{"name","Still ingress fixture"}}),still,false);store.finish(image);
    const auto url=server.expose(store,video),imageUrl=server.expose(store,image);
    const auto port=static_cast<unsigned short>(std::stoi(url.substr(17,url.find('/',17)-17)));
    Json cases=Json::array();bool all=true;
    const auto check=[&](const char* name,const std::string& response,const char* expected){
        const auto result=response.starts_with(expected);cases.push_back({{"case",name},{"ok",result},{"status",response.substr(0,response.find("\r\n"))}});all=all&&result;
    };
    awaitAccept(1);
    Peer incomplete(port);awaitAccept(2);
    Peer second(port);awaitAccept(3);
    Peer queued(port);awaitAccept(4); // both workers wait for HTTP, third socket is already enqueued.
    phase=1;server.sleepChanged();phase=2;server.sleepChanged();
    check("accepted-before-revocation-cannot-borrow-later-ready",incomplete.request(url,true),"HTTP/1.1 403");
    check("static-route-keeps-existing-policy",second.request(imageUrl),"HTTP/1.1 200");
    check("queued-before-revocation-cannot-borrow-later-ready",queued.request(url,true),"HTTP/1.1 403");
    phase=3;
    {Peer unknown(port);awaitAccept(5);phase=2;check("accepted-with-no-ready-stays-denied",unknown.request(url),"HTTP/1.1 403");}
    {Peer current(port);awaitAccept(6);const auto response=current.request(url,true);
        check("fresh-ready-uses-original-url-and-range",response,"HTTP/1.1 206");
        const auto end=response.find("\r\n\r\n");const bool size=end!=std::string::npos&&response.size()==end+4+4;
        all=all&&size;cases.push_back({{"case","range-body-is-four-bytes"},{"ok",size}});}
    std::cout<<Json({{"ok",all},{"cases",cases}}).dump(2)<<'\n';return all?0:1;
}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 2;}}
