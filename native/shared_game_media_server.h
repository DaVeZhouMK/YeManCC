#pragma once
#include <winsock2.h>
#include <ws2tcpip.h>
#include <array>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <map>
#include <mutex>
#include <thread>
#include <set>
#include "shared_game_media.h"
#include "shared_game_media_prewarm.h"
#include "sleep_power_state.h"
#pragma comment(lib, "ws2_32.lib")
namespace ymcc::media {
struct ByteRange { uint64_t first=0,last=0;bool partial=false,valid=true; };
inline ByteRange parseRange(const std::string& text,uint64_t size) {
    ByteRange r{0,size?size-1:0,false,size>0};if(text.empty())return r;
    r.partial=true;if(text.rfind("bytes=",0)!=0||text.find(',')!=std::string::npos){r.valid=false;return r;}
    auto v=text.substr(6);auto dash=v.find('-');if(dash==std::string::npos){r.valid=false;return r;}
    auto number=[](const std::string& s,uint64_t& n){if(s.empty()||s.size()>20||!std::all_of(s.begin(),s.end(),[](char c){return c>='0'&&c<='9';}))return false;try{n=std::stoull(s);return true;}catch(...){return false;}};
    auto a=v.substr(0,dash),b=v.substr(dash+1);uint64_t n=0;
    if(a.empty()){if(!number(b,n)||n==0){r.valid=false;return r;}r.first=n>=size?0:size-n;}
    else {if(!number(a,r.first)||r.first>=size){r.valid=false;return r;}if(!b.empty()){if(!number(b,n)||n<r.first){r.valid=false;return r;}r.last=std::min(n,size-1);}}
    return r;
}
class Server {
    struct Asset {fs::path path;std::string mime,key,fallback;powerPolicy::Ticket power;};
    struct Connection {SOCKET socket; sleeppower::SharedPowerV1 sleep;};
    const sleeppower::Reader sleepPower_;
    SOCKET listener_=INVALID_SOCKET;unsigned short port_=0;std::string token_=randomId()+randomId();
    std::atomic<bool> stopping_{false};std::thread acceptor_;std::vector<std::thread> workers_;
    std::mutex mutex_;std::condition_variable ready_;std::deque<Connection> queue_;std::set<SOCKET> active_;std::map<SOCKET,sleeppower::SharedPowerV1> activeVideos_;std::map<std::string,Asset> assets_;
    std::map<std::string,uint64_t> bindingRevisions_;
    bool reconcileLocked(const Json& entry,const std::string& key){
        // A resolve worker may finish after a newer edit has revoked its URLs.
        // Keep the revision even when that edit leaves no exposable assets.
        const auto revision=entry.value("bindingRevision",uint64_t{0});
        if(!key.empty()){
            const auto current=bindingRevisions_.find(key);
            if(current!=bindingRevisions_.end()){
                if(revision<current->second)return false;
                current->second=revision;
            }else if(revision)bindingRevisions_.emplace(key,revision);
        }
        const auto prefix=key+":";
        struct Slot {std::string id;bool eligibleSource;};
        std::array<Slot,2> valid{};
        std::size_t count=0;
        if(entry.contains("assets")&&!entry.value("deleted",false))for(const auto* slot:{"static","dynamic"})if(entry["assets"].contains(slot)&&(!entry.contains("deletedSlots")||!entry["deletedSlots"].value(slot,false))){
            const auto& asset=entry["assets"][slot];if(entry.contains("invalidSlots")&&entry["invalidSlots"].value(slot,std::string{})==asset.value("id",std::string{}))continue;
            valid[count++]={asset.value("id",std::string{})+"."+asset.value("extension",std::string{}),
                           asset.value("playback30RejectedPolicy",0)!=playback30Policy};
        }
        // A read started before publication can have the same binding revision
        // and no derivative metadata. Its original is still current.
        for(auto it=assets_.begin();it!=assets_.end();){
            const auto kept=[&](const Slot& slot){return slot.id==it->first||(slot.eligibleSource&&slot.id==it->second.fallback);};
            if(it->second.key.rfind(prefix,0)==0&&!std::any_of(valid.begin(),valid.begin()+count,kept))it=assets_.erase(it);
            else ++it;
        }
        return true;
    }
    static bool sendAll(SOCKET s,const char* p,size_t n){while(n){int sent=send(s,p,static_cast<int>(std::min<size_t>(n,65536)),0);if(sent<=0)return false;p+=sent;n-=sent;}return true;}
    static void error(SOCKET s,int code,const std::string& reason,const std::string& extra={}){auto text="HTTP/1.1 "+std::to_string(code)+" "+reason+"\r\nContent-Length: 0\r\nConnection: close\r\n"+extra+"\r\n";sendAll(s,text.data(),text.size());}
    void serve(const Connection& connection){
        const auto s=connection.socket;
        DWORD timeout=5000;setsockopt(s,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<char*>(&timeout),sizeof timeout);setsockopt(s,SOL_SOCKET,SO_SNDTIMEO,reinterpret_cast<char*>(&timeout),sizeof timeout);
        std::string h;char buffer[8192];while(h.find("\r\n\r\n")==std::string::npos){auto n=recv(s,buffer,sizeof buffer,0);if(n<=0)return;h.append(buffer,n);if(h.size()>8192){error(s,431,"Headers Too Large");return;}}
        auto e=h.find("\r\n");auto line=h.substr(0,e);auto sp=line.find(' '),last=line.rfind(' ');if(sp==std::string::npos||last==sp){error(s,400,"Bad Request");return;}
        auto method=line.substr(0,sp),path=line.substr(sp+1,last-sp-1);if(method!="GET"&&method!="HEAD"&&method!="OPTIONS"){error(s,405,"Method Not Allowed");return;}
        std::map<std::string,std::string> headers;for(size_t p=e+2;p<h.size();){auto end=h.find("\r\n",p);if(end==std::string::npos||end==p)break;auto colon=h.find(':',p);if(colon>=end){error(s,400,"Bad Request");return;}auto name=h.substr(p,colon-p);for(auto& c:name)c=static_cast<char>(tolower(static_cast<unsigned char>(c)));auto value=h.substr(colon+1,end-colon-1);auto first=value.find_first_not_of(" \t");value=first==std::string::npos?"":value.substr(first);if(!headers.emplace(name,value).second){error(s,400,"Bad Request");return;}p=end+2;}
        if(headers["host"]!="127.0.0.1:"+std::to_string(port_)){error(s,403,"Forbidden");return;}
        const auto origin=headers["origin"];if(!origin.empty()&&origin!="https://steamloopback.host"&&origin!="https://app.localhost"&&origin!="http://app.localhost"){error(s,403,"Forbidden");return;}
        const auto suffix="?token="+token_;if(path.rfind("/asset/",0)!=0||path.size()<=7+suffix.size()||path.substr(path.size()-suffix.size())!=suffix){error(s,403,"Forbidden");return;}
        auto id=path.substr(7,path.size()-7-suffix.size());Asset asset;bool found=false;
        {std::lock_guard lock(mutex_);auto it=assets_.find(id);if(it!=assets_.end()){asset=it->second;found=true;}}
        if(!found){error(s,404,"Not Found");return;}
        if(method=="OPTIONS"){
            if(origin.empty()||(headers["access-control-request-method"]!="GET"&&headers["access-control-request-method"]!="HEAD")){error(s,403,"Forbidden");return;}
            error(s,204,"No Content","Access-Control-Allow-Origin: "+origin+"\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nAccess-Control-Allow-Private-Network: true\r\nVary: Origin\r\n");return;
        }
        const bool video=asset.mime.rfind("video/",0)==0;
        const auto& sleep=connection.sleep;
        if(video){
            if(sleepPower_&&!sleeppower::powerAdmitted(sleep)){error(s,403,"Wallpaper Paused");return;}
            std::lock_guard lock(mutex_);activeVideos_.emplace(s,sleep);
        }
        const auto admitted=[&]{return !video||(powerPolicy::current(asset.power)&&
            (!sleepPower_||sleeppower::powerCurrent(sleepPower_,sleep)));};
        if(!admitted()){error(s,403,"Wallpaper Paused");return;}
        const auto disk=custom_steam_library::ioPath(asset.path);std::error_code ec;auto size=fs::file_size(disk,ec);if(ec||!size){error(s,404,"Not Found");return;}
        auto range=parseRange(headers["range"],size);if(!range.valid){error(s,416,"Range Not Satisfiable","Content-Range: bytes */"+std::to_string(size)+"\r\n");return;}
        struct OpenFile {
            HANDLE handle;
            ~OpenFile(){if(handle!=INVALID_HANDLE_VALUE)CloseHandle(handle);}
        } file{CreateFileW(disk.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,
            nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr)};
        if(file.handle==INVALID_HANDLE_VALUE){error(s,404,"Not Found");return;}
        auto count=range.last-range.first+1;std::string response=range.partial?"HTTP/1.1 206 Partial Content\r\n":"HTTP/1.1 200 OK\r\n";
        response+="Content-Type: "+asset.mime+"\r\nContent-Length: "+std::to_string(count)+"\r\nAccept-Ranges: bytes\r\nCache-Control: private, max-age=31536000, immutable\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n";
        if(range.partial)response+="Content-Range: bytes "+std::to_string(range.first)+"-"+std::to_string(range.last)+"/"+std::to_string(size)+"\r\n";
        if(!origin.empty())response+="Access-Control-Allow-Origin: "+origin+"\r\nVary: Origin\r\n";
        response+="\r\n";if(!admitted()||!sendAll(s,response.data(),response.size())||method=="HEAD")return;
        LARGE_INTEGER offset{};offset.QuadPart=static_cast<LONGLONG>(range.first);
        if(range.first&&!SetFilePointerEx(file.handle,offset,nullptr,FILE_BEGIN))return;
        // Read directly into the existing send chunk without a CRT file buffer.
        char chunk[65536];
        while(count&&!stopping_&&admitted()){
            const auto requested=static_cast<DWORD>(std::min<uint64_t>(count,sizeof chunk));
            DWORD got=0;
            if(!ReadFile(file.handle,chunk,requested,&got,nullptr)||!got||!admitted()||!sendAll(s,chunk,got))return;
            count-=got;
        }
    }
public:
    explicit Server(sleeppower::Reader sleepPower=nullptr):sleepPower_(sleepPower){WSADATA w{};if(WSAStartup(MAKEWORD(2,2),&w))throw std::runtime_error("media-winsock-failed");listener_=socket(AF_INET,SOCK_STREAM,IPPROTO_TCP);if(listener_==INVALID_SOCKET){WSACleanup();throw std::runtime_error("media-socket-failed");}BOOL exclusive=TRUE;setsockopt(listener_,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<char*>(&exclusive),sizeof exclusive);sockaddr_in a{};a.sin_family=AF_INET;a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);if(bind(listener_,reinterpret_cast<sockaddr*>(&a),sizeof a)||listen(listener_,8)){closesocket(listener_);WSACleanup();throw std::runtime_error("media-listen-failed");}int n=sizeof a;getsockname(listener_,reinterpret_cast<sockaddr*>(&a),&n);port_=ntohs(a.sin_port);
        for(int i=0;i<2;i++)workers_.emplace_back([this]{for(;;){
            Connection connection{};
            {std::unique_lock lock(mutex_);ready_.wait(lock,[this]{return stopping_||!queue_.empty();});if(stopping_)return;
             connection=queue_.front();queue_.pop_front();active_.insert(connection.socket);}
            const auto s=connection.socket;
            try{serve(connection);}catch(...){error(s,500,"Media Error");}
            {std::lock_guard lock(mutex_);active_.erase(s);activeVideos_.erase(s);}shutdown(s,SD_BOTH);closesocket(s);
        }});
        acceptor_=std::thread([this]{while(!stopping_){
            const auto s=accept(listener_,nullptr,nullptr);if(s==INVALID_SOCKET)break;
            Connection connection{s,{}};
            // HTTP headers and a worker can both be late. Video may only use
            // this original socket's scope; static assets ignore the receipt.
            if(sleepPower_) (void)sleeppower::capturePower(sleepPower_,connection.sleep);
            bool accepted=false;{std::lock_guard lock(mutex_);if(!stopping_&&queue_.size()<4){queue_.push_back(connection);accepted=true;}}
            if(accepted)ready_.notify_one();else closesocket(s);
        }});
    }
    ~Server(){stopping_=true;shutdown(listener_,SD_BOTH);closesocket(listener_);{std::lock_guard lock(mutex_);for(auto s:active_)shutdown(s,SD_BOTH);for(const auto& connection:queue_)closesocket(connection.socket);queue_.clear();}ready_.notify_all();if(acceptor_.joinable())acceptor_.join();for(auto& t:workers_)if(t.joinable())t.join();WSACleanup();}
    void powerChanged(){if(!powerPolicy::blocked())return;std::lock_guard lock(mutex_);for(const auto& video:activeVideos_)shutdown(video.first,SD_BOTH);}
    void sleepChanged(){
        if(!sleepPower_)return;
        std::lock_guard lock(mutex_);
        if(activeVideos_.empty())return;
        sleeppower::SharedPowerV1 current;
        const bool admitted=sleeppower::capturePower(sleepPower_,current);
        for(const auto& [socket,opened]:activeVideos_)
            if(!admitted||!sleeppower::samePowerRevocation(opened,current))shutdown(socket,SD_BOTH);
    }
    // Old clients may still send a warm request. It cannot schedule file reads.
    size_t prewarm(const Store&,const Json&){return 0;}
    CachePrewarmer::Stats prewarmStats(){return {};}
    void reconcile(const Json& entry,const std::function<void()>& check={}){if(check)check();std::lock_guard lock(mutex_);if(check)check();reconcileLocked(entry,entry.value("key",std::string{}));}
    std::string expose(const Store& store,const Json& entry,const Json* playback30=nullptr,fs::path* checkedPath=nullptr,const std::function<void()>& check={}){
        return exposeImpl(store,entry,playback30,checkedPath,nullptr,nullptr,check);
    }
    std::string exposeSlot(const Store& store,const Json& entry,const char* slot,fs::path* checkedPath=nullptr,const std::function<void()>& check={}){
        return exposeImpl(store,entry,nullptr,checkedPath,nullptr,&entry.at("assets").at(slot),check);
    }
    template<class PrepareLocal>
    std::string exposeSelectedWithLocalPath(const Store& store,const Json& entry,PrepareLocal&& prepareLocal,const std::function<void()>& check={}){
        if(check)check();auto path=store.assetPath(entry.at("asset"));
        // Finish local URL generation before HTTP reconciliation or publication.
        prepareLocal(static_cast<const fs::path&>(path));
        return exposeImpl(store,entry,nullptr,nullptr,&path,nullptr,check);
    }
private:
    std::string exposeImpl(const Store& store,const Json& entry,const Json* playback30,fs::path* checkedPath,fs::path* selectedPath,const Json* slotAsset,const std::function<void()>& check){
        if(check)check();if(checkedPath)checkedPath->clear();
        if((!slotAsset&&!entry.contains("asset"))||entry.value("deleted",false)){reconcile(entry,check);return {};}
        const auto& original=slotAsset?*slotAsset:entry["asset"];
        const auto slot=original.value("kind",std::string{})=="video"?"dynamic":"static";
        if(entry.contains("invalidSlots")&&entry["invalidSlots"].value(slot,std::string{})==original.value("id",std::string{})){reconcile(entry,check);return {};}
        if(playback30){const auto* match=Store::playback30Asset(original);if(!match||*match!=*playback30)return {};}
        const auto& asset=playback30?*playback30:original;
        auto id=asset.value("id",std::string{})+"."+asset.value("extension",std::string{});auto path=selectedPath?std::move(*selectedPath):store.assetPath(asset);
        if(checkedPath)*checkedPath=path;
        const auto entryKey=entry.value("key",std::string{}),key=entryKey+":"+asset.value("kind",std::string{});
        std::lock_guard lock(mutex_);
        if(check)check();if(!reconcileLocked(entry,entryKey))return {};
        const auto fallback=playback30?original.value("id",std::string{})+"."+original.value("extension",std::string{}):std::string{};
        for(auto it=assets_.begin();it!=assets_.end();)if(it->second.key==key&&it->second.fallback==fallback&&it->first!=id)it=assets_.erase(it);else ++it;
        assets_[id]={path,asset.value("mime",std::string{}),key,fallback,powerPolicy::ticket()};
        return "http://127.0.0.1:"+std::to_string(port_)+"/asset/"+id+"?token="+token_;
    }
};
} // namespace ymcc::media
