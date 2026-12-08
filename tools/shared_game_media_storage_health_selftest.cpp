#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <algorithm>
#include <string>
#include <map>
#include <vector>
#include <fstream>
// All transport handles below are heap objects in this process. URL parsing
// still uses production WinHTTP validation; no socket or session is opened.
namespace memory_wire {
struct Handle {std::wstring path,requestHeaders;std::string body;std::map<DWORD,std::string> headers;DWORD status=200;size_t at=0;bool video=false;};
static std::vector<std::wstring> ranges;
static int sidecarWrites=0,sidecarReplaces=0,failWriteAt=0,liveHandles=0;
static std::string lastSavedMetadata;
static bool modifiedValidator=false;
static bool omitVideoLength=false,omitVideoValidator=false,sawVideoEof=false;
static uint64_t deliveredVideoBytes=0;
static bool armResumeGuardDenial=false;
static bool armReadDenial=false;static std::wstring readDenialPath;static HANDLE readDenialHandle=INVALID_HANDLE_VALUE;static DWORD actualReadDenial=0;
static bool replaceFailure=false,failRead=false,multipleVideos=false;static std::wstring ownerEofReady,ownerEofContinue;static unsigned actualIndexDenials=0;static DWORD firstIndexError=0,lastIndexError=0;static int failedIndexReplaces=0;static bool armIndexFailure=false;
static void establishReadDenial(){ readDenialHandle=CreateFileW(readDenialPath.c_str(),GENERIC_READ,FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 if(readDenialHandle==INVALID_HANDLE_VALUE)throw std::runtime_error("fixture-read-denial-lock-failed");
 HANDLE probe=CreateFileW(readDenialPath.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);actualReadDenial=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);
}
static std::string movie(){
 const auto box=[](const std::string& type,const std::string& body){const auto n=static_cast<unsigned>(body.size()+8);std::string text;for(int shift:{24,16,8,0})text.push_back(static_cast<char>(n>>shift));return text+type+body;};
 return box("ftyp",std::string("isom")+std::string(12,'\0'))+box("moov",std::string(16,'\0'))+box("mdat",std::string(40,'q'));
}
static const std::string url="https://cdn.steamstatic.com/store_trailers/570/fixture.mp4";
static bool hlsFixture=false,hlsCorrupt=false;
static const std::string hlsUrl="https://cdn.steamstatic.com/store_trailers/570/fixture.m3u8",hlsInit="https://cdn.steamstatic.com/store_trailers/570/init.mp4",hlsFragment="https://cdn.steamstatic.com/store_trailers/570/fragment.m4s";
static std::string hlsLeaf(){return "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2,\nfragment.m4s\n#EXT-X-ENDLIST\n";}
static HINTERNET handle(){++liveHandles;return reinterpret_cast<HINTERNET>(new Handle);}
static HINTERNET WINAPI open(LPCWSTR,DWORD,LPCWSTR,LPCWSTR,DWORD){return handle();}
static HINTERNET WINAPI connect(HINTERNET,LPCWSTR,INTERNET_PORT,DWORD){return handle();}
static HINTERNET WINAPI request(HINTERNET,LPCWSTR,LPCWSTR path,LPCWSTR,LPCWSTR,LPCWSTR*,DWORD){auto h=handle();reinterpret_cast<Handle*>(h)->path=path;return h;}
static BOOL WINAPI close(HINTERNET h){delete reinterpret_cast<Handle*>(h);--liveHandles;return TRUE;}
static BOOL WINAPI timeouts(HINTERNET,int,int,int,int){return TRUE;}
static BOOL WINAPI option(HINTERNET,DWORD,LPVOID,DWORD){return TRUE;}
static BOOL WINAPI add(HINTERNET h,LPCWSTR text,DWORD,DWORD){reinterpret_cast<Handle*>(h)->requestHeaders=text;return TRUE;}
static BOOL WINAPI send(HINTERNET,LPCWSTR,DWORD,LPVOID,DWORD,DWORD,DWORD_PTR){return TRUE;}
static BOOL WINAPI receive(HINTERNET h,LPVOID){auto& r=*reinterpret_cast<Handle*>(h);
 if(r.path.find(L"/api/appdetails")!=std::wstring::npos){r.body=R"({"570":{"success":true,"data":{"steam_appid":570,"type":"game","name":"Memory fixture","movies":[{"mp4":{"720":")"+url+R"("}}]}}})";if(multipleVideos){const auto needle=std::string("\"720\":\"")+url+"\"";const auto at=r.body.find(needle);if(at==std::string::npos)throw std::runtime_error("fixture-alternate-source-anchor");r.body.replace(at,needle.size(),needle+",\"480\":\""+url+"?backup=1\"");}}
 else if(hlsFixture&&r.path.ends_with(L".m3u8")){r.body=hlsLeaf();}
 else {r.video=true;r.body=movie();if(hlsFixture&&r.path.ends_with(L"/init.mp4"))r.body=movie().substr(0,48);else if(hlsFixture&&r.path.ends_with(L"/fragment.m4s")){r.body=movie().substr(48);if(hlsCorrupt)r.body[3]=char(60);}const auto start=r.requestHeaders.find(L"Range: bytes=");
  ranges.push_back(start==std::wstring::npos?L"":r.requestHeaders.substr(start));
  if(start!=std::wstring::npos){const auto offset=std::stoull(r.requestHeaders.substr(start+13));
   if(offset>=r.body.size()){r.status=416;r.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes */"+std::to_string(r.body.size());r.body.clear();}
   else {r.status=206;r.headers[WINHTTP_QUERY_CONTENT_RANGE]="bytes "+std::to_string(offset)+"-"+std::to_string(r.body.size()-1)+"/"+std::to_string(r.body.size());r.body=r.body.substr(offset);}}
  if(modifiedValidator){r.headers[WINHTTP_QUERY_LAST_MODIFIED]="Wed, 21 Oct 2015 07:28:00 GMT";r.headers[WINHTTP_QUERY_DATE]="Wed, 21 Oct 2015 07:30:00 GMT";}else if(!omitVideoValidator)r.headers[WINHTTP_QUERY_ETAG]="\"v1\"";
 }
 if(hlsFixture&&r.path.find(L"/api/appdetails")!=std::wstring::npos)r.body=std::string(R"({"570":{"success":true,"data":{"steam_appid":570,"type":"game","name":"HLS fixture","movies":[{"hls_h264":")")+hlsUrl+R"("}]}}})";
 if(r.video&&armResumeGuardDenial){armResumeGuardDenial=false;establishReadDenial();}
 if(!r.video||!omitVideoLength)r.headers[WINHTTP_QUERY_CONTENT_LENGTH]=std::to_string(r.body.size());return TRUE;
}
static BOOL WINAPI query(HINTERNET h,DWORD key,LPCWSTR,LPVOID data,LPDWORD size,LPDWORD){auto& r=*reinterpret_cast<Handle*>(h);
 if(key==(WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER)){if(*size<sizeof(DWORD))return FALSE;*reinterpret_cast<DWORD*>(data)=r.status;*size=sizeof(DWORD);return TRUE;}
 auto it=r.headers.find(key);if(it==r.headers.end()){SetLastError(ERROR_WINHTTP_HEADER_NOT_FOUND);return FALSE;}
 const std::wstring text(it->second.begin(),it->second.end());const DWORD need=static_cast<DWORD>((text.size()+1)*sizeof(wchar_t));
 if(*size<need){*size=need;SetLastError(ERROR_INSUFFICIENT_BUFFER);return FALSE;}memcpy(data,text.c_str(),need);*size=need-sizeof(wchar_t);return TRUE;
}
static BOOL WINAPI read(HINTERNET h,LPVOID buffer,DWORD count,LPDWORD got){auto& r=*reinterpret_cast<Handle*>(h);
 if(r.video&&failRead&&r.at>=16){*got=0;SetLastError(ERROR_WINHTTP_CONNECTION_ERROR);return FALSE;}
 auto n=(std::min)(size_t(count),r.body.size()-r.at);if(r.video&&failRead)n=(std::min)(n,size_t(16));memcpy(buffer,r.body.data()+r.at,n);r.at+=n;*got=static_cast<DWORD>(n);if(r.video){deliveredVideoBytes+=n;if(!n)sawVideoEof=true;}if(r.video&&!n&&!ownerEofReady.empty()){
 const auto readyName=std::move(ownerEofReady),continueName=std::move(ownerEofContinue);ownerEofReady.clear();ownerEofContinue.clear();
 HANDLE ready=OpenEventW(EVENT_MODIFY_STATE,FALSE,readyName.c_str()),next=OpenEventW(SYNCHRONIZE,FALSE,continueName.c_str());
 if(!ready||!next){if(ready)CloseHandle(ready);if(next)CloseHandle(next);throw std::runtime_error("owned-publication-event-unavailable");}
 SetEvent(ready);const auto acknowledged=WaitForSingleObject(next,5000);CloseHandle(ready);CloseHandle(next);if(acknowledged!=WAIT_OBJECT_0)throw std::runtime_error("owned-publication-event-timeout");
}if(r.video&&!n&&armReadDenial){
 armReadDenial=false;establishReadDenial();
}if(r.video&&!n&&armIndexFailure){armIndexFailure=false;failedIndexReplaces=1;}return TRUE;
}
static BOOL WINAPI power(LPSYSTEM_POWER_STATUS p){*p={};p->ACLineStatus=1;return TRUE;}
static bool sidecar(HANDLE h){wchar_t name[32768]{};const auto n=GetFinalPathNameByHandleW(h,name,32768,FILE_NAME_NORMALIZED);return n&&n<32768&&std::wstring_view(name).find(L".resume.json.tmp.")!=std::wstring_view::npos;}
static BOOL WINAPI write(HANDLE h,LPCVOID data,DWORD size,LPDWORD done,LPOVERLAPPED overlap){
 if(sidecar(h)&&++sidecarWrites==failWriteAt){*done=0;SetLastError(ERROR_DISK_FULL);return FALSE;}return WriteFile(h,data,size,done,overlap);
}
static BOOL WINAPI replace(LPCWSTR from,LPCWSTR to,DWORD flags){
 const bool meta=std::wstring_view(to).ends_with(L".resume.json");
 if(failedIndexReplaces>0&&std::wstring_view(to).ends_with(L"game-media.json")){--failedIndexReplaces;SetLastError(ERROR_ACCESS_DENIED);return FALSE;}
 if(meta){++sidecarReplaces;if(replaceFailure||(failWriteAt&&sidecarReplaces==failWriteAt)){SetLastError(replaceFailure?ERROR_ACCESS_DENIED:ERROR_DISK_FULL);return FALSE;}}
 const auto ok=MoveFileExW(from,to,flags);const auto error=GetLastError();if(!ok&&std::wstring_view(to).ends_with(L"game-media.json")){if(!actualIndexDenials)firstIndexError=error;++actualIndexDenials;lastIndexError=error;}if(!ok)SetLastError(error);if(ok&&meta){std::ifstream in(to,std::ios::binary);lastSavedMetadata={std::istreambuf_iterator<char>(in),{}};}return ok;
}
}
#define WinHttpOpen memory_wire::open
#define WinHttpConnect memory_wire::connect
#define WinHttpOpenRequest memory_wire::request
#define WinHttpCloseHandle memory_wire::close
#define WinHttpSetTimeouts memory_wire::timeouts
#define WinHttpSetOption memory_wire::option
#define WinHttpAddRequestHeaders memory_wire::add
#define WinHttpSendRequest memory_wire::send
#define WinHttpReceiveResponse memory_wire::receive
#define WinHttpQueryHeaders memory_wire::query
#define WinHttpReadData memory_wire::read
#define GetSystemPowerStatus memory_wire::power
#define WriteFile memory_wire::write
#define MoveFileExW memory_wire::replace
#include "shared_game_media_download_worker.h"
#undef WinHttpOpen
#undef WinHttpConnect
#undef WinHttpOpenRequest
#undef WinHttpCloseHandle
#undef WinHttpSetTimeouts
#undef WinHttpSetOption
#undef WinHttpAddRequestHeaders
#undef WinHttpSendRequest
#undef WinHttpReceiveResponse
#undef WinHttpQueryHeaders
#undef WinHttpReadData
#undef GetSystemPowerStatus
#undef WriteFile
#undef MoveFileExW
#include "shared_game_media_download_supervisor.h"
#include <iostream>
using namespace ymcc::media;

// Release this fixture's real sharing lock at the first C++ throw on its own
// thread, before the Queue catch retries its read. This is an external transient
// lock boundary, not a replacement for the production checkpoint reader.
static HANDLE transientTemporaryLock=INVALID_HANDLE_VALUE;
static DWORD transientTemporaryThread=0;
static unsigned transientTemporaryReleases=0;
static LONG CALLBACK releaseTemporaryAtThrow(EXCEPTION_POINTERS* event){
 if(event&&event->ExceptionRecord&&event->ExceptionRecord->ExceptionCode==0xe06d7363u&&GetCurrentThreadId()==transientTemporaryThread&&transientTemporaryLock!=INVALID_HANDLE_VALUE){const auto held=transientTemporaryLock;transientTemporaryLock=INVALID_HANDLE_VALUE;CloseHandle(held);++transientTemporaryReleases;}
 return EXCEPTION_CONTINUE_SEARCH;
}
static int checks=0;
static void check(bool value,const char* label){++checks;if(!value)throw std::runtime_error(label);}
static void file(const fs::path& p,const std::string& value){fs::create_directories(p.parent_path());std::ofstream out(p,std::ios::binary);out<<value;}

static std::string raw(const fs::path& p){std::ifstream in(p,std::ios::binary);return {std::istreambuf_iterator<char>(in),{}};}
static bool preserved(const fs::path& p,const std::string& bytes){
 if(fs::is_regular_file(p)&&raw(p)==bytes)return true;
 for(const auto& e:fs::directory_iterator(p.parent_path()))if(e.path().filename().wstring().starts_with(p.filename().wstring()+L".corrupt.")&&raw(e.path())==bytes)return true;
 return false;
}
static int ownedStorageChild(int argc,wchar_t** argv){
 using namespace downloads;if(argc!=5)return 91;const auto root=custom_steam_library::configuredDataRoot();if(root.empty())return 92;
 const auto control=read(root/L"fixture-owned-storage.json");if(control.value("marker",std::string{})!="owned-storage-v1"||control.value("parentPid",DWORD{0})!=wcstoul(argv[2],nullptr,10)||control.value("parentBirth",std::string{})!=utf8(argv[3]))return 93;
 const auto pid=GetCurrentProcessId();const auto birth=processBirthToken(pid);atomicWrite(root/wide("fixture-child-start-"+std::to_string(pid)+".json"),{{"pid",pid},{"birth",birth},{"holdIndex",control.value("holdIndex",false)}});
 HANDLE ready=OpenEventW(EVENT_MODIFY_STATE,FALSE,wide(control.value("startReady",std::string{})).c_str()),next=OpenEventW(SYNCHRONIZE,FALSE,wide(control.value("startContinue",std::string{})).c_str());
 if(!ready||!next){if(ready)CloseHandle(ready);if(next)CloseHandle(next);return 94;}SetEvent(ready);const auto allowed=WaitForSingleObject(next,5000);CloseHandle(ready);CloseHandle(next);if(allowed!=WAIT_OBJECT_0)return 95;
 if(control.value("holdIndex",false)){memory_wire::ownerEofReady=wide(control.value("eofReady",std::string{}));memory_wire::ownerEofContinue=wide(control.value("eofContinue",std::string{}));}
 wchar_t image[32768]{};if(!GetModuleFileNameW(nullptr,image,32768))return 96;
 const auto code=backgroundEntrypoint(fs::path(image).parent_path()).value_or(97);atomicWrite(root/wide("fixture-child-exit-"+std::to_string(pid)+".json"),{{"pid",pid},{"birth",birth},{"workerCode",code},{"wireHandles",memory_wire::liveHandles},{"actualIndexDenials",memory_wire::actualIndexDenials},{"firstIndexError",memory_wire::firstIndexError},{"lastIndexError",memory_wire::lastIndexError}});return code;
}
static void persistentIndexOwner(const fs::path& lane){
 using namespace downloads;check(!fs::exists(lane),"owned storage owner root must be fresh");const auto data=lane/L"data",bin=lane/L"bin";fs::create_directories(bin);
 wchar_t self[32768]{};check(GetModuleFileNameW(nullptr,self,32768)>0,"owned storage consumer image exists");const auto executable=bin/L"CustomSteamLibrary.exe";fs::copy_file(fs::path(self),executable);
 atomicWrite(bin/L"package-manifest.json",{{"backgroundMediaProtocol",1},{"backgroundCatalogProtocol",1},{"backgroundIdentityProtocol",1},{"backgroundVideoQualityPolicy",videoQualityPolicy},{"backgroundManualProtocol",1},{"backgroundVideoSelectionProtocol",1}});
 const auto prefix=L"Local\\YMCC-Owned-Storage-"+wide(randomId());const auto startReady=prefix+L"-start",startContinue=prefix+L"-continue",eofReady=prefix+L"-eof",eofContinue=prefix+L"-publish";
 struct Resources{
  HANDLE start=nullptr,next=nullptr,eof=nullptr,publish=nullptr,notice=nullptr,held=INVALID_HANDLE_VALUE,first=nullptr,second=nullptr;std::wstring previous;
  ~Resources(){if(next)SetEvent(next);if(publish)SetEvent(publish);if(held!=INVALID_HANDLE_VALUE)CloseHandle(held);for(const auto h:{first,second,start,next,eof,publish,notice})if(h)CloseHandle(h);SetEnvironmentVariableW(L"YEMAN_STEAM_BIG_PICTURE_DATA_ROOT",previous.empty()?nullptr:previous.c_str());}
 }resources;
 wchar_t previous[32768]{};const auto previousSize=GetEnvironmentVariableW(L"YEMAN_STEAM_BIG_PICTURE_DATA_ROOT",previous,32768);if(previousSize&&previousSize<32768)resources.previous.assign(previous,previousSize);
 resources.start=CreateEventW(nullptr,FALSE,FALSE,startReady.c_str());resources.next=CreateEventW(nullptr,FALSE,FALSE,startContinue.c_str());resources.eof=CreateEventW(nullptr,FALSE,FALSE,eofReady.c_str());resources.publish=CreateEventW(nullptr,FALSE,FALSE,eofContinue.c_str());resources.notice=CreateEventW(nullptr,FALSE,FALSE,eventName(data,L"library").c_str());check(resources.start&&resources.next&&resources.eof&&resources.publish&&resources.notice,"owned storage event routes created");
 Json control={{"marker","owned-storage-v1"},{"parentPid",GetCurrentProcessId()},{"parentBirth",processBirthToken(GetCurrentProcessId())},{"holdIndex",true},{"startReady",utf8(startReady)},{"startContinue",utf8(startContinue)},{"eofReady",utf8(eofReady)},{"eofContinue",utf8(eofContinue)}};atomicWrite(data/L"fixture-owned-storage.json",control);
 check(SetEnvironmentVariableW(L"YEMAN_STEAM_BIG_PICTURE_DATA_ROOT",data.c_str())!=FALSE,"owned child data root is explicit");
 const auto sample=ymcc::powerSource::owner().sample(memory_wire::power,GetTickCount64(),true);check(ymcc::powerSource::channel::startPublisher()&&ymcc::powerSource::channel::publish(sample),"real child receives its verified parent's fixed AC receipt");
 const Json target={{"appId",570},{"name","owned storage lifecycle"},{"verified",true}};Store store(data);const auto poster=data/L"retained.jpg";file(poster,std::string("\xff\xd8\xff")+"retained static bytes");auto entry=store.registerEntry(target);entry=store.publish(entry,poster,true);const auto originalStatic=entry["assets"]["static"];const auto originalStaticBytes=raw(store.assetPath(originalStatic));
 Queue q(data);q.enqueue(Json::array({target}));auto debt=q.document();debt["jobs"]["steam-570"]["attempts"]=2;debt["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(data/L"config"/L"game-media-downloads.json",debt);q.configure(true,"");
 const auto readStarted=[&](){Json found;for(const auto& file:fs::directory_iterator(data)){const auto name=file.path().filename().wstring();if(name.starts_with(L"fixture-child-start-")&&name.ends_with(L".json")){auto row=read(file.path());const auto pid=row.value("pid",DWORD{0});if(pid&&(!resources.first||row.value("birth",std::string{})!=processBirthToken(GetProcessId(resources.first))))found=row;}}check(!found.empty(),"current actual storage child start record exists");return found;};
 const auto openExact=[&](const Json& row){HANDLE handle=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,row.value("pid",DWORD{0}));check(handle!=nullptr,"actual child process handle is retained");wchar_t image[32768]{};DWORD size=32768;check(QueryFullProcessImageNameW(handle,0,image,&size)&&normalized(utf8(std::wstring(image,size)))==normalized(utf8(executable.wstring()))&&processBirthToken(row.value("pid",DWORD{0}))==row.value("birth",std::string{}),"actual child image and birth match this owned fixture");return handle;};
 const auto waitMetrics=[&](const char* why){const auto until=GetTickCount64()+5000;for(;;){const auto state=q.document();if(state.value("workerPid",DWORD{0})==0&&state.value("lastWorkerMetrics",Json::object()).value("outcome",std::string{})=="exited")return state;if(GetTickCount64()>=until)throw std::runtime_error(why);WaitForSingleObject(resources.notice,100);}};
 Json first,second,failed,completed;const auto begin=GetTickCount64();
 {
  Limits limits;limits.startup=0;Supervisor owner(data,executable,limits,ResourcePorts{[]{return 1;},[](uint64_t){return std::optional<double>{0};},[]{return false;}});owner.wake(true);
  check(WaitForSingleObject(resources.start,5000)==WAIT_OBJECT_0,"original supervisor starts first real child");first=readStarted();resources.first=openExact(first);SetEvent(resources.next);
  check(WaitForSingleObject(resources.eof,5000)==WAIT_OBJECT_0,"actual child reached EOF before publication");const auto index=data/L"config"/L"game-media.json";resources.held=CreateFileW(custom_steam_library::ioPath(index).c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(resources.held!=INVALID_HANDLE_VALUE,"actual shared index replacement remains denied across both writes");SetEvent(resources.publish);
  check(WaitForSingleObject(resources.first,7000)==WAIT_OBJECT_0,"index denial child exits naturally without releasing the denial");DWORD firstCode=99;check(GetExitCodeProcess(resources.first,&firstCode)&&firstCode==0,"persistent publication and failure-journal denial is a clean storage deferral");failed=waitMetrics("original supervisor did not consume natural storage child exit");const auto actualFirstExit=read(data/wide("fixture-child-exit-"+std::to_string(first.value("pid",DWORD{0}))+".json"));check(actualFirstExit.value("actualIndexDenials",0u)==2&&actualFirstExit.value("wireHandles",-1)==0&&(actualFirstExit.value("firstIndexError",DWORD{0})==ERROR_SHARING_VIOLATION||actualFirstExit.value("firstIndexError",DWORD{0})==ERROR_ACCESS_DENIED)&&(actualFirstExit.value("lastIndexError",DWORD{0})==ERROR_SHARING_VIOLATION||actualFirstExit.value("lastIndexError",DWORD{0})==ERROR_ACCESS_DENIED),"OS denied both publication and failure-journal replacement in the actual child");atomicWrite(lane/L"failed-queue.json",failed);
  const auto failedJob=failed["jobs"]["steam-570"];check(failedJob.value("attempts",0)==2&&failedJob.value("automaticElapsedMs",int64_t{0})==1234&&!failedJob.value("autoStopped",false)&&failedJob.value("lastError",std::string{})=="media-storage-unavailable","original supervisor preserves debt after persistent write refusal");
  const auto retained=read(index)["entries"]["steam-570"];atomicWrite(lane/L"retained-media.json",retained);check(retained.value("leasePid",DWORD{0})==first.value("pid",DWORD{0})&&retained.value("leaseBirth",std::string{})==first.value("birth",std::string{})&&leaseOwnerGone(retained),"unwritten failure journal keeps a proved-dead owner lease for normal recovery");check(retained["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"persistent index failure preserves exact cached static asset");check(q.start().empty()&&failed.value("cooldownUntil",int64_t{0})>now(),"first process cannot trigger an immediate retry");
  CloseHandle(resources.held);resources.held=INVALID_HANDLE_VALUE;control["holdIndex"]=false;atomicWrite(data/L"fixture-owned-storage.json",control);
  check(WaitForSingleObject(resources.start,30000)==WAIT_OBJECT_0,"original owner automatically starts the next child after storage backoff");second=readStarted();resources.second=openExact(second);check(second.value("birth",std::string{})!=first.value("birth",std::string{}),"recovery uses a new actual child process");SetEvent(resources.next);
  check(WaitForSingleObject(resources.second,7000)==WAIT_OBJECT_0,"recovered actual worker exits naturally");DWORD secondCode=99;check(GetExitCodeProcess(resources.second,&secondCode)&&secondCode==0,"recovered original entry completes successfully");completed=waitMetrics("original supervisor did not consume recovered child exit");const auto actualSecondExit=read(data/wide("fixture-child-exit-"+std::to_string(second.value("pid",DWORD{0}))+".json"));check(actualSecondExit.value("actualIndexDenials",1u)==0&&actualSecondExit.value("wireHandles",-1)==0,"recovered actual child has no storage refusal or transport handle leak");atomicWrite(lane/L"completed-queue.json",completed);
  const auto result=store.resolve(target);check(result.value("dynamicReady",false)&&result.value("staticReady",false)&&result.value("leaseUntil",int64_t{-1})==0&&result["assets"]["static"]==originalStatic&&completed["jobs"]["steam-570"].value("state",std::string{})=="done","dead prior lease is reacquired and only the current real worker publishes");check(GetTickCount64()-begin>=20000,"automatic recovery kept the original storage cooldown");
 }
 check(WaitForSingleObject(resources.first,0)==WAIT_OBJECT_0&&WaitForSingleObject(resources.second,0)==WAIT_OBJECT_0,"owner teardown leaves both actual storage workers exited");size_t starts=0;for(const auto& f:fs::directory_iterator(data))if(f.path().filename().wstring().starts_with(L"fixture-child-start-"))++starts;check(starts==2,"persistent IO recovery does not spawn extra download workers");
 atomicWrite(lane/L"result.json",{{"ok",true},{"first",first},{"second",second},{"elapsedMs",GetTickCount64()-begin},{"starts",starts},{"failed",failed},{"completed",completed},{"sourceScope","actual Supervisor and production backgroundEntrypoint, same parent power channel, real index sharing denial and two naturally exited actual workers; in-memory HTTP only"}});
}
enum class StorageReadCase { none, resumeRecord, stagingCensus, ownershipRecords, ownershipTracking, watcherCollection, mediaIndex, indexTrailing, checkpointTrailing };
static int sidecarStorm(const fs::path& base,const std::string& only={},bool owned=false,bool unknownLength=false,bool readDenial=false,bool hlsRead=false,StorageReadCase readCase=StorageReadCase::none){
 using namespace downloads;using namespace memory_wire;
 ymcc::powerSource::setExternalReader(+[]() noexcept {ymcc::powerSource::Snapshot s;s.readable=s.known=true;s.ac=1;s.status.ACLineStatus=1;return s;});
 struct ResetPower{~ResetPower(){ymcc::powerSource::setExternalReader(nullptr);}}resetPower;
 if(fs::exists(base))throw std::runtime_error("fresh sidecar evidence directory required");fs::create_directories(base);Json results=Json::array();
 const std::string identity="steam-570\ndynamic\n"+url;
 const auto hex=[](std::string v){return std::string(16-v.size(),'0')+v;};const auto id=hex(digestKey(identity))+hex(digestKey("resume:"+identity));
 const Json valid={{"resumeProtocol",1},{"identity",identity},{"finalSource",url},{"validatorType","etag"},{"validator","\"v1\""},{"validatorDate",""},{"expectedSize",movie().size()},{"complete",false},{"unknown",{{"keep",7}}}};
 const Json target={{"appId",570},{"name","Memory fixture"},{"verified",true}};
 auto run=[&](const std::string& name,const std::function<void(const fs::path&,const fs::path&,const fs::path&)>& fn){if(!only.empty()&&only!=name)return;const auto start=GetTickCount64();const auto root=base/wide(name);const auto part=root/L"cache"/L"jobs"/L"game-media"/wide(id+".part");auto meta=part;meta.replace_extension(L".resume.json");
  ranges.clear();multipleVideos=false;failedIndexReplaces=0;modifiedValidator=false;omitVideoLength=false;omitVideoValidator=false;sawVideoEof=false;deliveredVideoBytes=0;lastSavedMetadata.clear();sidecarWrites=0;sidecarReplaces=0;failWriteAt=0;replaceFailure=false;failRead=false;
  try{fn(root,part,meta);check(liveHandles==0,"all in-memory transport handles released");results.push_back({{"case",name},{"status","PASS"},{"ms",GetTickCount64()-start}});}
  catch(const std::exception& e){results.push_back({{"case",name},{"status","FAIL"},{"error",e.what()},{"ms",GetTickCount64()-start}});}
  failWriteAt=0;replaceFailure=false;failRead=false;std::cout<<results.back().dump()<<std::endl;
 };
 auto consume=[&](const fs::path& root){Queue q(root);q.enqueue(Json::array({target}));const auto token=q.start();check(!token.empty(),"real queue admits verified fixture");const auto code=Worker(root,token,GetCurrentProcess()).run();return code;};
 std::vector<std::pair<std::string,std::string>> bad={{"broken-json","{\"resumeProtocol\":"},{"wrong-root","[]"},{"trailing-json",valid.dump()+" false"},{"oversized",std::string(65537,' ')}};
 for(const auto& [name,field,value]:std::vector<std::tuple<std::string,std::string,Json>>{
  {"wrong-protocol-type","resumeProtocol","1"},{"missing-validator","validator",""},{"wrong-validator-type","validator",42},{"weak-validator","validator","W/\"v1\""},{"control-validator","validator","\"v\t1\""},
  {"wrong-length-type","expectedSize","96"},{"negative-length","expectedSize",-1},{"too-large-length","expectedSize",capacity::maxAssetBytes+1},{"short-complete","complete",true},
  {"wrong-complete-type","complete","true"},{"wrong-identity","identity","steam-730\ndynamic\n"+url},{"wrong-source","finalSource","https://cdn.steamstatic.com/store_trailers/730/foreign.mp4"}}){auto j=valid;j[field]=value;bad.emplace_back(name,j.dump());}
 auto overrun=valid;overrun["expectedSize"]=8;bad.emplace_back("part-exceeds-length",overrun.dump());
 for(const auto& [name,text]:bad)run(name,[&](const fs::path& root,const fs::path& part,const fs::path& meta){const auto bytes=movie().substr(0,16);file(part,bytes);file(meta,text);consume(root);
  check(!ranges.empty()&&ranges.front().empty(),"invalid sidecar cannot authorize Range or If-Range");check(preserved(meta,text)&&preserved(part,bytes),"corrupt sidecar and original partial preserved");
  check(Store(root).resolve(target).value("dynamicReady",false),"fresh validated fake transfer actually publishes after recovery");
 });
 run("future-protocol",[&](const fs::path& root,const fs::path& part,const fs::path& meta){auto j=valid;j["resumeProtocol"]=99;file(part,movie().substr(0,16));file(meta,j.dump());const auto before=raw(meta),bytes=raw(part);fs::last_write_time(part,fs::file_time_type::clock::now()-std::chrono::hours(48));consume(root);
  check(raw(meta)==before&&raw(part)==bytes,"future protocol and partial remain byte exact");check(ranges.empty(),"future protocol is rejected before asset request");check(!Store(root).resolve(target).value("dynamicReady",false),"future protocol cannot fabricate ready media");
 });
 run("valid-resume-unknown",[&](const fs::path& root,const fs::path& part,const fs::path& meta){file(part,movie().substr(0,16));file(meta,valid.dump());consume(root);
  check(!ranges.empty()&&ranges.front().find(L"Range: bytes=16-")!=std::wstring::npos,"valid partial resumes through real Worker");check(downloads::Queue(root).snapshot().value("resumedBytes",uint64_t{0})==16,"resumed receipt reflects proven original bytes");
  check(Json::parse(lastSavedMetadata)["unknown"]==valid["unknown"],"unknown sidecar fields survive actual persistence");file(root/L"saved-sidecar-receipt.json",lastSavedMetadata);
 });
 run("last-modified-validator",[&](const fs::path& root,const fs::path& part,const fs::path& meta){auto j=valid;j["validatorType"]="last-modified";j["validator"]="Wed, 21 Oct 2015 07:28:00 GMT";j["validatorDate"]="Wed, 21 Oct 2015 07:30:00 GMT";modifiedValidator=true;file(part,movie().substr(0,16));file(meta,j.dump());consume(root);
  check(!ranges.empty()&&ranges.front().find(L"Range: bytes=16-")!=std::wstring::npos&&Store(root).resolve(target).value("dynamicReady",false),"legal strong Last-Modified resumes and publishes");
 });
 run("complete-416-revalidation",[&](const fs::path& root,const fs::path& part,const fs::path& meta){auto j=valid;j["complete"]=true;file(part,movie());file(meta,j.dump());consume(root);
  check(!ranges.empty()&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&Store(root).resolve(target).value("dynamicReady",false),"complete checkpoint requires matching 416 validator and container proof");
  if(unknownLength){
   for(const bool validator:{true,false}){
    const auto lane=root/(validator?L"unknown-strong-validator":L"unknown-no-validator"),cache=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=cache/wide(id+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");
    Queue q(lane);q.enqueue(Json::array({target}));Store(lane).edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});
    auto debt=q.document();debt["jobs"]["steam-570"]["attempts"]=2;debt["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",debt);
    ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;omitVideoLength=true;omitVideoValidator=!validator;armIndexFailure=true;
    const auto token=q.start();check(!token.empty(),"unknown-length initial worker admitted");const auto code=Worker(lane,token,GetCurrentProcess()).run();
    const auto failed=q.document(),job=failed["jobs"]["steam-570"],saved=read(heldMeta);const auto firstBytes=deliveredVideoBytes;const bool firstEof=sawVideoEof;
    atomicWrite(lane/L"failed-queue.json",failed);atomicWrite(lane/L"failed-sidecar.json",saved);
    check(code==0&&job.value("lastError",std::string{})=="media-storage-unavailable"&&job.value("attempts",0)==2&&job.value("automaticElapsedMs",int64_t{0})==1234,"unknown-length publication IO preserves original attempt and time debt");
    check(!job.value("autoStopped",false)&&failed.value("activeCount",-1)==0&&failed.value("workerPid",DWORD{1})==0&&liveHandles==0,"unknown-length publication IO releases worker and handles");
    check(firstEof&&firstBytes==movie().size()&&raw(heldPart)==movie()&&!Store(lane).resolve(target).value("dynamicReady",false),"unknown-length EOF retains complete bytes without premature publication");
    check(q.start().empty(),"unknown-length publication failure retains storage cooldown");
    const auto due=(std::max)({job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}),Store(lane).resolve(target).value("retryAt",int64_t{0})});check(due>now(),"unknown-length recovery has real future deadline");
    const auto waitStarted=now();while(now()<=due)Sleep(20);const auto waitFinished=now();
    ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;const auto retry=q.start();check(!retry.empty(),"unknown-length retry admitted after original deadline");const auto recoveredCode=Worker(lane,retry,GetCurrentProcess()).run();
    Json observedRanges=Json::array();for(const auto& range:ranges)observedRanges.push_back(utf8(range));
    atomicWrite(lane/L"observed.json",{{"validator",validator},{"failedMetadata",saved},{"firstBytes",firstBytes},{"firstEof",firstEof},{"waitStarted",waitStarted},{"due",due},{"waitFinished",waitFinished},{"recoveryRanges",observedRanges},{"recoveryBytes",deliveredVideoBytes},{"recoveryEof",sawVideoEof},{"recoveryCode",recoveredCode},{"resolved",Store(lane).resolve(target)},{"queue",q.document()}});
    check(recoveredCode==0&&Store(lane).resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done","unknown-length recovery publishes through original worker");
    check(saved.value("complete",false)&&saved.value("expectedSize",uint64_t{0})==movie().size(),"normal unknown-length EOF must retain complete checkpoint size");
    if(validator)check(ranges.size()==1&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==0,"strong validator 416 reuses complete unknown-length bytes without redownload");
    else check(ranges.size()==1&&ranges.front().empty()&&deliveredVideoBytes==movie().size()&&sawVideoEof,"missing validator cannot authorize unknown-length checkpoint reuse");
    check(liveHandles==0&&q.document().value("activeCount",-1)==0&&q.document().value("workerPid",DWORD{1})==0,"unknown-length recovery returns ownership");
   }
   const auto lane=root/L"unknown-interrupted",cache=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=cache/wide(id+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");
   Queue q(lane);q.enqueue(Json::array({target}));Store(lane).edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;omitVideoLength=true;omitVideoValidator=false;failRead=true;
   const auto token=q.start();check(!token.empty(),"unknown-length interrupted worker admitted");const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto saved=read(heldMeta);atomicWrite(lane/L"observed.json",{{"code",code},{"metadata",saved},{"deliveredBytes",deliveredVideoBytes},{"sawEof",sawVideoEof},{"queue",q.document()},{"resolved",Store(lane).resolve(target)}});
   check(!sawVideoEof&&raw(heldPart)==movie().substr(0,16)&&!saved.value("complete",true)&&saved.value("expectedSize",uint64_t{1})==0,"interrupted unknown-length body cannot become complete");
   check(!Store(lane).resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})!="done"&&liveHandles==0,"unknown-length interrupted transfer remains unavailable and releases handles");
   omitVideoLength=false;omitVideoValidator=false;failRead=false;
  }
 });
 run("old-orphan-ownership",[&](const fs::path& root,const fs::path& part,const fs::path& meta){file(part,movie().substr(0,16));file(meta,"{");fs::last_write_time(part,fs::file_time_type::clock::now()-std::chrono::hours(48));
  auto orphan=part.parent_path()/wide(std::string(32,'a')+".part");file(orphan,"old orphan");fs::last_write_time(orphan,fs::file_time_type::clock::now()-std::chrono::hours(48));
  WorkerContext context(root);const auto before=context.used;context.collectAbandoned(root);check(!fs::exists(orphan)&&fs::exists(part)&&context.used==before-10,"old unowned orphans reclaimed while corrupt checkpoint bytes remain budgeted");
 });
 run("budget-trim-protects-unconfirmed",[&](const fs::path& root,const fs::path& part,const fs::path& meta){file(part,movie().substr(0,16));file(meta,valid.dump());
  std::vector<fs::path> protectedParts;
  for(char kind:{'a','b','c'}){const auto foreign=part.parent_path()/wide(std::string(32,kind)+".part");auto sidecar=foreign;sidecar.replace_extension(L".resume.json");file(foreign,"owned evidence");auto data=valid;if(kind=='c')data["resumeProtocol"]=99;file(sidecar,kind=='b'?"{":data.dump());protectedParts.push_back(foreign);}
  WorkerContext context(root);context.used=WorkerContext::stagingLimit;context.trim(root);
  check(!fs::exists(part)&&context.used==WorkerContext::stagingLimit-16,"budget trim reclaims only a fully validated owned checkpoint");
  for(const auto& p:protectedParts)check(fs::exists(p),"corrupt future and identity-mismatched originals survive budget trim");
 });
 for(const auto mode:{"disk-full","atomic-replace-failure","interrupted-read"})run(mode,[&](const fs::path& root,const fs::path& part,const fs::path& meta){

  if(readCase==StorageReadCase::checkpointTrailing){
   const auto lane=root/L"checkpoint-tail",queuePath=lane/L"config"/L"game-media-downloads.json",resumePath=lane/L"resume.json";
   Queue q(lane);q.enqueue(Json::array({target}));auto seeded=q.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;seeded["unknownFuture"]=Json{{"escapedNull",std::string("a\0b",3)},{"keep",17}};
   const auto good=seeded.dump(2);file(queuePath,good);const auto future=Json{{"schemaVersion",99},{"jobs",Json::object()}}.dump();
   std::vector<std::pair<std::string,std::string>> poison={
    {"nul-before-future-checkpoint",good+std::string(1,'\0')+future},
    {"single-nul-tail",good+std::string(1,'\0')},
    {"nul-before-text",good+std::string(1,'\0')+"stale partial bytes"},
    {"leading-nul",std::string(1,'\0')+good},
    {"two-json-documents",good+future},
    {"trailing-bool",good+" false"},
    {"trailing-comment",good+" /* stale */"}
   };
   Json observations=Json::array();
   for(const auto& [name,text]:poison){
    file(queuePath,text);bool refused=false;std::string error;try{(void)checkpoint::read(queuePath);}catch(const std::exception& e){refused=true;error=e.what();}
    const auto state=q.document(),status=q.snapshot();const auto owner=q.start();const auto after=raw(queuePath);
    observations.push_back({{"case",name},{"refused",refused},{"error",error},{"checkpointReadable",status.value("checkpointReadable",true)},{"recoveryRequired",state.value("recoveryRequired",false)},{"jobs",state.value("jobs",Json::object()).size()},{"admittedToken",!owner.empty()},{"originalBytesRetained",after==text}});
    atomicWrite(lane/L"observed.json",{{"checks",observations},{"transportRequests",ranges.size()}});
    check(refused,"NUL tail must not authorize a readable download checkpoint");
    check(state.value("recoveryRequired",false)&&!status.value("checkpointReadable",true)&&owner.empty()&&state.value("jobs",Json::object()).empty()&&after==text,"Malformed checkpoint prefix admitted work or rewrote original bytes");
    checkpoint::guardQueue(queuePath);bool preserved=false;for(const auto& entry:fs::directory_iterator(queuePath.parent_path()))if(entry.path().filename().wstring().find(L"game-media-downloads.json.corrupt.")==0&&raw(entry.path())==text)preserved=true;
    check(preserved&&raw(queuePath)==text,"Checkpoint quarantine did not preserve complete original bytes");
   }
   for(const auto& text:std::vector<std::string>{good,good+" \r\n\t",std::string("\xef\xbb\xbf")+good}){
    file(queuePath,text);const auto readback=checkpoint::read(queuePath);const auto state=q.document();
    check(readback["unknownFuture"]==seeded["unknownFuture"]&&state["jobs"]["steam-570"]["attempts"]==2&&state["jobs"]["steam-570"]["automaticElapsedMs"]==1234&&q.snapshot().value("checkpointReadable",false)&&raw(queuePath)==text,"Legal JSON whitespace, BOM, escaped NUL, metadata or retry debt changed");
   }
   file(resumePath,valid.dump()+std::string(1,'\0')+future);bool badResume=false;try{(void)checkpoint::read(resumePath,65536,1,"resumeProtocol");}catch(...){badResume=true;}
   check(badResume,"Resume checkpoint accepted a hidden future tail");
   file(resumePath,valid.dump());check(checkpoint::read(resumePath,65536,1,"resumeProtocol")==valid,"Valid resume metadata changed");
   auto next=seeded;next["schemaVersion"]=99;file(queuePath,next.dump());bool upgraded=false;try{(void)checkpoint::read(queuePath);}catch(const checkpoint::UpgradeRequired&){upgraded=true;}
   check(upgraded,"Future checkpoint version lost its independent refusal");
   file(queuePath,good);bool sized=false;try{(void)checkpoint::read(queuePath,good.size()-1);}catch(const std::exception& e){sized=std::string(e.what())=="media-checkpoint-size-invalid";}
   check(sized,"Checkpoint read byte limit changed");
   check(checkpoint::read(lane/L"absent.json").empty(),"Missing checkpoint changed its first-use observation");
   HANDLE held=CreateFileW(custom_steam_library::ioPath(queuePath).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held!=INVALID_HANDLE_VALUE,"Checkpoint sharing lock established");bool unavailable=false;try{(void)checkpoint::read(queuePath);}catch(const checkpoint::ReadUnavailable&){unavailable=true;}catch(...){}CloseHandle(held);
   check(unavailable&&checkpoint::read(queuePath)==seeded&&raw(queuePath)==good,"IO-unavailable observation or unlocked recovery changed");
   check(ranges.empty()&&liveHandles==0,"Checkpoint parser probe invoked media transport");
   return;
  }
  if(owned){persistentIndexOwner(root/L"owner");return;}
  if(readCase==StorageReadCase::indexTrailing){
   const auto lane=root/L"trailing-index",index=lane/L"config"/L"game-media.json";Store store(lane);const auto poster=lane/L"poster.png",video=lane/L"video.mp4";const std::string posterBytes=std::string("\x89PNG\r\n\x1a\n",8)+std::string(16,'p');file(poster,posterBytes);file(video,movie());auto entry=store.registerEntry(target);entry["slot"]="static";entry=store.publish(entry,poster,true);entry["slot"]="dynamic";entry=store.publish(entry,video,true);const auto staticAsset=entry["assets"]["static"],dynamicAsset=entry["assets"]["dynamic"];const auto staticPath=store.assetPath(staticAsset),dynamicPath=store.assetPath(dynamicAsset),orphan=dynamicPath.parent_path()/L"00000000000000000000000000000001.mp4";file(orphan,movie());for(const auto& p:{staticPath,dynamicPath,orphan})fs::last_write_time(p,fs::file_time_type::clock::now()-std::chrono::hours(48));auto original=read(index);original["unknownTop"]={{"preserved",true},{"nested",Json::array({1,"fixture",false})},{"escapedNull",std::string("a\0b",3)}};original["entries"]["steam-570"]["unknownEntry"]={{"preserved",7}};atomicWrite(index,original);const auto originalBytes=raw(index);check(store.resolve(target).value("staticReady",false)&&store.resolve(target).value("dynamicReady",false),"trailing-index fixture publishes two real cached assets before corruption");
   const auto concatenated=std::string(R"({"schemaVersion":1,"entries":{}})")+"\n"+originalBytes;file(index,concatenated);bool rejected=false;std::string reason;Json cleaned=Json::object();try{cleaned=store.collectOrphans([]{return true;});}catch(const std::exception& e){rejected=true;reason=e.what();}atomicWrite(lane/L"failed-observed.json",{{"rejected",rejected},{"reason",reason.substr(0,160)},{"cleanup",cleaned},{"videoExists",fs::exists(dynamicPath)},{"posterExists",fs::exists(staticPath)},{"orphanExists",fs::exists(orphan)},{"indexExact",raw(index)==concatenated}});
   check(rejected&&raw(index)==concatenated&&raw(dynamicPath)==movie()&&raw(staticPath)==posterBytes&&raw(orphan)==movie(),"trailing JSON content must not authorize cache collection");
   const std::vector<std::pair<std::string,std::string>> invalid={{"number",originalBytes+"\n0"},{"object",originalBytes+"\n{}"},{"nul",originalBytes+std::string("\0retained",9)},{"bare-nul",originalBytes+std::string(1,'\0')},{"text",originalBytes+"\ntrailing"},{"comment",originalBytes+"// retained"},{"late-bom",originalBytes+std::string("\xef\xbb\xbf",3)},{"malformed","{"},{"wrong-root","[]"}};
   for(const auto& [name,bytes]:invalid){file(index,bytes);bool direct=false,collected=false;try{ymcc::media::read(index);}catch(const std::exception&){direct=true;}try{store.collectOrphans([]{return true;});}catch(const std::exception&){collected=true;}atomicWrite(lane/wide(name+"-observed.json"),{{"directReadRejected",direct},{"collectionRejected",collected},{"indexExact",raw(index)==bytes},{"videoExact",raw(dynamicPath)==movie()},{"posterExact",raw(staticPath)==posterBytes},{"orphanExact",raw(orphan)==movie()}});check(direct&&collected&&raw(index)==bytes&&raw(dynamicPath)==movie()&&raw(staticPath)==posterBytes&&raw(orphan)==movie(),"nonwhitespace tails and malformed roots remain rejected before any cache deletion");}
   const std::vector<std::pair<std::string,std::string>> legal={{"exact",originalBytes},{"whitespace"," \t\r\n"+originalBytes+"\r\n\t "},{"bom",std::string("\xef\xbb\xbf",3)+"\n "+originalBytes+" \r\n"}};
   for(const auto& [name,bytes]:legal){file(index,bytes);const auto parsed=ymcc::media::read(index),resolved=store.resolve(target);atomicWrite(lane/wide(name+"-observed.json"),{{"documentExact",parsed==original},{"indexExact",raw(index)==bytes},{"staticReady",resolved.value("staticReady",false)},{"dynamicReady",resolved.value("dynamicReady",false)},{"unknownTop",parsed["unknownTop"]},{"unknownEntry",resolved["unknownEntry"]}});check(parsed==original&&raw(index)==bytes&&resolved.value("staticReady",false)&&resolved.value("dynamicReady",false)&&resolved["unknownEntry"]==original["entries"]["steam-570"]["unknownEntry"],"strict streaming parse preserves valid BOM whitespace and unknown fields");}
   file(index,originalBytes);const auto recovered=store.collectOrphans([]{return true;});atomicWrite(lane/L"recovered-observed.json",{{"cleanup",recovered},{"indexExact",raw(index)==originalBytes},{"videoExact",raw(dynamicPath)==movie()},{"posterExact",raw(staticPath)==posterBytes},{"orphanExists",fs::exists(orphan)},{"resolved",store.resolve(target)}});check(recovered.value("removed",0)==1&&!fs::exists(orphan)&&raw(dynamicPath)==movie()&&raw(staticPath)==posterBytes&&raw(index)==originalBytes,"restored complete index still reclaims only its one genuine old orphan");check(store.collectOrphans([]{return true;}).value("removed",99)==0,"restored strict index collection remains idempotent");
   const auto absent=lane/L"absent.json";check(ymcc::media::read(absent).empty()&&!fs::exists(absent),"truly absent shared document retains original empty observation");
   struct HeldRead{HANDLE value=INVALID_HANDLE_VALUE;~HeldRead(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}}held;held.value=CreateFileW(custom_steam_library::ioPath(index).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held.value!=INVALID_HANDLE_VALUE,"strict shared reader real read lock established");HANDLE probe=CreateFileW(custom_steam_library::ioPath(index).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);const auto actual=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);std::string io;try{ymcc::media::read(index);}catch(const std::exception& e){io=e.what();}CloseHandle(held.value);held.value=INVALID_HANDLE_VALUE;atomicWrite(lane/L"read-io-observed.json",{{"actualReadError",actual},{"reason",io},{"indexExact",raw(index)==originalBytes}});check(actual==ERROR_SHARING_VIOLATION&&io=="media-index-unreadable"&&raw(index)==originalBytes&&ymcc::media::read(index)==original,"strict document end validation retains existing IO error and unlock recovery");
   check(liveHandles==0&&ranges.empty(),"strict shared document checks make no asset requests");return;
  }
  if(readCase==StorageReadCase::mediaIndex){
   const auto lane=root/L"initial-read",folder=lane/L"cache"/L"jobs"/L"game-media",index=lane/L"config"/L"game-media.json";const auto cached=folder/wide(id+".part"),cachedMeta=resumeMetadata(cached);file(cached,movie());auto complete=valid;complete["complete"]=true;const auto metadataBytes=complete.dump(2);file(cachedMeta,metadataBytes);Store store(lane);const auto poster=lane/L"retained.png";const std::string posterBytes=std::string("\x89PNG\r\n\x1a\n",8)+std::string(16,'p');file(poster,posterBytes);auto entry=store.registerEntry(target);entry["slot"]="static";entry=store.publish(entry,poster,true);const auto originalStatic=entry["assets"]["static"],originalIndex=read(index);const auto originalIndexBytes=raw(index);Queue q(lane);q.enqueue(Json::array({target}));auto debt=q.document();debt["jobs"]["steam-570"]["attempts"]=2;debt["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",debt);const auto token=q.start();check(!token.empty(),"media index read fixture starts original owner");
   struct HeldIndex{HANDLE value=INVALID_HANDLE_VALUE;~HeldIndex(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}}held;held.value=CreateFileW(custom_steam_library::ioPath(index).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held.value!=INVALID_HANDLE_VALUE,"shared media index real read lock established");HANDLE probe=CreateFileW(custom_steam_library::ioPath(index).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);const auto actual=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);check(actual==ERROR_SHARING_VIOLATION,"shared media index is actually unreadable with OS sharing32");ranges.clear();deliveredVideoBytes=0;const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto failed=q.document(),job=failed["jobs"]["steam-570"];const auto firstRequests=ranges.size(),firstBytes=deliveredVideoBytes;CloseHandle(held.value);held.value=INVALID_HANDLE_VALUE;atomicWrite(lane/L"failed-observed.json",{{"code",code},{"actualReadError",actual},{"assetRequests",firstRequests},{"bodyBytes",firstBytes},{"indexExact",raw(index)==originalIndexBytes},{"partExact",raw(cached)==movie()},{"metadataExact",raw(cachedMeta)==metadataBytes},{"posterExact",raw(store.assetPath(originalStatic))==posterBytes},{"queue",failed}});
   check(job.value("attempts",-1)==2&&!itemStopped(job)&&job.value("automaticElapsedMs",int64_t{0})==1234,"unreadable media index must not exhaust the game's retry budget");
   check(code==0&&stringField(job,"lastError")=="media-storage-unavailable"&&stringField(failed,"reason")=="media-storage-unavailable"&&failed.value("workerPid",DWORD{1})==0&&failed["active"].empty()&&liveHandles==0,"media index read IO follows original storage end and returns all ownership");
   check(firstRequests==0&&firstBytes==0&&raw(index)==originalIndexBytes&&raw(cached)==movie()&&raw(cachedMeta)==metadataBytes&&raw(store.assetPath(originalStatic))==posterBytes,"initial index read refusal preserves exact index checkpoint and poster before any asset request");
   check(q.start().empty(),"media index IO retains original storage cooldown");const auto due=(std::max)(job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}));const auto waitStarted=now();check(due>waitStarted,"media index IO keeps a real future retry deadline");while(now()<=due)Sleep(20);ranges.clear();deliveredVideoBytes=0;const auto retry=q.start();check(!retry.empty(),"unlocked media index retries after original deadline");const auto recoveredCode=Worker(lane,retry,GetCurrentProcess()).run();Json requested=Json::array();for(const auto& range:ranges)requested.push_back(utf8(range));atomicWrite(lane/L"recovered-observed.json",{{"code",recoveredCode},{"ranges",requested},{"bodyBytes",deliveredVideoBytes},{"waitStarted",waitStarted},{"due",due},{"waitFinished",now()},{"queue",q.document()},{"resolved",store.resolve(target)}});
   check(recoveredCode==0&&store.resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done"&&ranges.size()==1&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==0,"same complete video recovers after index unlock with validator416 and no body download");
   check(store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==posterBytes&&q.document()["active"].empty()&&q.document().value("workerPid",DWORD{1})==0&&liveHandles==0,"media index recovery preserves cached poster and releases worker handles");
   const auto journalRoot=root/L"failure-journal",journalIndex=journalRoot/L"config"/L"game-media.json",journalPart=journalRoot/L"cache"/L"jobs"/L"game-media"/wide(id+".part");Store journalStore(journalRoot);const auto journalPoster=journalRoot/L"retained.png";file(journalPoster,posterBytes);auto journalEntry=journalStore.registerEntry(target);journalEntry["slot"]="static";journalEntry=journalStore.publish(journalEntry,journalPoster,true);const auto journalStatic=journalEntry["assets"]["static"];Queue journal(journalRoot);journal.enqueue(Json::array({target}));auto seeded=journal.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(journalRoot/L"config"/L"game-media-downloads.json",seeded);ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;actualReadDenial=0;readDenialPath=custom_steam_library::ioPath(journalIndex).wstring();armReadDenial=true;struct ReleaseIndexRead{~ReleaseIndexRead(){armReadDenial=false;if(readDenialHandle!=INVALID_HANDLE_VALUE){CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;}}}releaseIndexRead;const auto journalToken=journal.start();check(!journalToken.empty(),"failure journal read fixture starts original owner");const auto journalCode=Worker(journalRoot,journalToken,GetCurrentProcess()).run();const auto journalFailed=journal.document(),journalJob=journalFailed["jobs"]["steam-570"];const auto journalRequests=ranges.size(),journalBody=deliveredVideoBytes;const bool eof=sawVideoEof;CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;const auto retained=read(journalIndex),retainedEntry=retained["entries"]["steam-570"],saved=read(resumeMetadata(journalPart));atomicWrite(journalRoot/L"failed-observed.json",{{"code",journalCode},{"actualReadError",actualReadDenial},{"assetRequests",journalRequests},{"bodyBytes",journalBody},{"sawEof",eof},{"queue",journalFailed},{"retainedMedia",retainedEntry},{"metadata",saved},{"partExact",raw(journalPart)==movie()},{"posterExact",raw(journalStore.assetPath(journalStatic))==posterBytes}});
   check(actualReadDenial==ERROR_SHARING_VIOLATION&&eof&&journalRequests==1&&journalBody==96,"media failure journal refusal follows successful complete transfer with real sharing32");
   check(journalCode==0&&journalJob.value("attempts",-1)==2&&!itemStopped(journalJob)&&journalJob.value("automaticElapsedMs",int64_t{0})==1234&&stringField(journalJob,"lastError")=="media-storage-unavailable"&&stringField(journalFailed,"reason")=="media-storage-unavailable","failure journal index read IO retains original debt and clean storage deferral");
   check(raw(journalPart)==movie()&&saved.value("complete",false)&&saved.value("expectedSize",uint64_t{0})==96&&retainedEntry["assets"]["static"]==journalStatic&&raw(journalStore.assetPath(journalStatic))==posterBytes&&retainedEntry.value("leasePid",DWORD{0})==GetCurrentProcessId(),"read-denied failure journal retains complete checkpoint poster and original unpublished lease");
   check(journal.start().empty()&&journalFailed.value("cooldownUntil",int64_t{0})>now()&&journalFailed["active"].empty()&&journalFailed.value("workerPid",DWORD{1})==0&&liveHandles==0,"failure journal read refusal keeps original future cooldown and no active worker");
   for(const std::string content:{std::string("{"),std::string("[]")}){const auto negative=root/(content=="{"?L"malformed":L"wrong-root");Store badStore(negative);badStore.registerEntry(target);Queue bad(negative);bad.enqueue(Json::array({target}));auto seed=bad.document();seed["jobs"]["steam-570"]["attempts"]=2;atomicWrite(negative/L"config"/L"game-media-downloads.json",seed);const auto owner=bad.start();check(!owner.empty(),"readable invalid index retains original setup admission");const auto path=negative/L"config"/L"game-media.json";file(path,content);ranges.clear();const auto result=Worker(negative,owner,GetCurrentProcess()).run();const auto badState=bad.document(),badJob=badState["jobs"]["steam-570"];atomicWrite(negative/L"observed.json",{{"code",result},{"queue",badState},{"indexExact",raw(path)==content},{"assetRequests",ranges.size()}});check(result==0&&badJob.value("attempts",0)==3&&itemStopped(badJob)&&stringField(badJob,"lastError")!="media-storage-unavailable"&&raw(path)==content&&ranges.empty(),"readable malformed index is not reclassified as transient storage IO");}
   return;
  }
  if(readCase==StorageReadCase::watcherCollection){
   const auto lane=root/L"watcher-cleanup",folder=lane/L"cache"/L"jobs"/L"game-media";const auto trackedName=std::string(32,'a')+".part",orphanName=std::string(32,'b')+".part",segmentName=std::string(32,'c')+".part.segment";const auto tracked=folder/wide(trackedName),orphan=folder/wide(orphanName),segment=folder/wide(segmentName),cached=folder/wide(id+".part"),cachedMeta=resumeMetadata(cached);const std::string trackedBytes(16,'t'),orphanBytes(7,'o'),segmentBytes(9,'s');file(tracked,trackedBytes);file(orphan,orphanBytes);file(segment,segmentBytes);file(cached,movie());auto complete=valid;complete["complete"]=true;const auto cachedMetadata=complete.dump(2);file(cachedMeta,cachedMetadata);for(const auto& p:{tracked,orphan,segment,cached})fs::last_write_time(p,fs::file_time_type::clock::now()-std::chrono::hours(48));
   Store store(lane);store.registerEntry(target);store.edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});Queue q(lane);q.enqueue(Json::array({target}));const auto token=q.start();check(!token.empty(),"watcher cleanup fixture starts original queue");q.trackTemporary(token,trackedName,false);const auto marker=q.temporaryRecordPath();const auto markerBytes=raw(marker);const auto first=store.collectOrphans([]{return true;});atomicWrite(lane/L"first-observed.json",{{"cleanup",first},{"trackedExists",fs::exists(tracked)},{"cachedExists",fs::exists(cached)},{"cachedMetaExact",raw(cachedMeta)==cachedMetadata},{"orphanExists",fs::exists(orphan)},{"segmentExists",fs::exists(segment)},{"recordExact",raw(marker)==markerBytes}});
   check(first.value("temporaryRemoved",99)==0&&raw(tracked)==trackedBytes&&raw(cached)==movie()&&raw(cachedMeta)==cachedMetadata&&raw(marker)==markerBytes,"watcher cleanup must not delete queue-owned or checkpointed temporary files");
   check(raw(orphan)==orphanBytes&&raw(segment)==segmentBytes,"generic watcher collection delegates the whole queued staging directory to its existing owner");
   HANDLE held=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held!=INVALID_HANDLE_VALUE,"watcher ownership sharing lock established");HANDLE probe=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);const auto readError=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);const auto locked=store.collectOrphans([]{return true;});CloseHandle(held);atomicWrite(lane/L"locked-observed.json",{{"actualReadError",readError},{"cleanup",locked},{"recordExact",raw(marker)==markerBytes},{"trackedExact",raw(tracked)==trackedBytes},{"cachedExact",raw(cached)==movie()}});check(readError==ERROR_SHARING_VIOLATION&&locked.value("temporaryRemoved",99)==0&&raw(marker)==markerBytes&&raw(tracked)==trackedBytes&&raw(cached)==movie(),"actual unreadable ownership cannot authorize generic watcher deletion");
   for(const bool future:{false,true}){auto record=read(marker);if(future)record["schemaVersion"]=99;else record["files"]=Json::array();atomicWrite(marker,record);const auto before=raw(marker);const auto result=store.collectOrphans([]{return true;});atomicWrite(lane/(future?L"future-owner-observed.json":L"malformed-owner-observed.json"),{{"cleanup",result},{"recordExact",raw(marker)==before},{"trackedExact",raw(tracked)==trackedBytes},{"cachedExact",raw(cached)==movie()}});check(result.value("temporaryRemoved",99)==0&&raw(marker)==before&&raw(tracked)==trackedBytes&&raw(cached)==movie(),"generic watcher collection does not parse repair or downgrade unknown ownership");file(marker,markerBytes);}
   q.releaseTemporary(token,trackedName);check(!fs::exists(marker),"original queue release clears its last ownership record");
   const auto corrupt=folder/wide(std::string(32,'d')+".part"),future=folder/wide(std::string(32,'e')+".part");file(corrupt,std::string(8,'c'));file(resumeMetadata(corrupt),"{");file(future,std::string(11,'f'));auto futureRecord=valid;futureRecord["resumeProtocol"]=99;const auto futureMetadata=futureRecord.dump(2);file(resumeMetadata(future),futureMetadata);for(const auto& p:{corrupt,future})fs::last_write_time(p,fs::file_time_type::clock::now()-std::chrono::hours(48));const auto recent=folder/wide(std::string(32,'f')+".part"),foreign=folder/L"user-video.part";file(recent,"fresh");file(foreign,"foreign");
   const auto clean=store.collectOrphans([]{return true;});atomicWrite(lane/L"unowned-observed.json",{{"cleanup",clean},{"trackedExists",fs::exists(tracked)},{"orphanExists",fs::exists(orphan)},{"segmentExists",fs::exists(segment)},{"cachedExact",raw(cached)==movie()},{"cachedMetaExact",raw(cachedMeta)==cachedMetadata},{"corruptExact",raw(corrupt)==std::string(8,'c')&&raw(resumeMetadata(corrupt))=="{"},{"futureExact",raw(future)==std::string(11,'f')&&raw(resumeMetadata(future))==futureMetadata},{"recentExact",raw(recent)=="fresh"},{"foreignExact",raw(foreign)=="foreign"}});
   check(clean.value("temporaryRemoved",0)==3&&!fs::exists(tracked)&&!fs::exists(orphan)&&!fs::exists(segment),"without queue ownership watcher still reclaims all three true old legacy orphans");
   check(raw(cached)==movie()&&raw(cachedMeta)==cachedMetadata&&raw(corrupt)==std::string(8,'c')&&raw(resumeMetadata(corrupt))=="{"&&raw(future)==std::string(11,'f')&&raw(resumeMetadata(future))==futureMetadata,"valid corrupt and future checkpoint bytes survive generic cleanup after queue release");
   check(raw(recent)=="fresh"&&raw(foreign)=="foreign"&&store.collectOrphans([]{return true;}).value("temporaryRemoved",99)==0,"recent and foreign temporary files remain exact and cleanup is idempotent");
   ranges.clear();deliveredVideoBytes=0;const auto retry=q.start();check(!retry.empty(),"watcher-preserved cached video remains admissible to its original worker");auto context=std::make_shared<WorkerContext>(lane);const auto before=context->used;
   struct ReadyFixturePermit final:ymcc::sleeppower::task::Permit {
    bool current()noexcept override{return true;} HANDLE event()const noexcept override{return nullptr;}
   };
   const auto code=Worker(lane,retry,GetCurrentProcess(),context,{},{},std::make_shared<ReadyFixturePermit>()).run();Json requested=Json::array();for(const auto& range:ranges)requested.push_back(utf8(range));atomicWrite(lane/L"recovered-observed.json",{{"code",code},{"ranges",requested},{"bodyBytes",deliveredVideoBytes},{"usedBefore",before},{"usedAfter",context->used},{"queue",q.document()},{"resolved",store.resolve(target)},{"corruptExact",raw(corrupt)==std::string(8,'c')&&raw(resumeMetadata(corrupt))=="{"},{"futureExact",raw(future)==std::string(11,'f')&&raw(resumeMetadata(future))==futureMetadata}});
   check(code==0&&store.resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done"&&ranges.size()==1&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==0,"watcher cleanup preserves real same-source complete416 recovery without redownloading");
   check(context->used+96==before&&raw(corrupt)==std::string(8,'c')&&raw(future)==std::string(11,'f')&&q.document()["active"].empty()&&q.document().value("workerPid",DWORD{1})==0&&liveHandles==0,"original worker releases only its96 bytes and leaves unconfirmed files and no active handles");return;
  }
  if(readCase==StorageReadCase::ownershipTracking){
   const auto lane=root/L"transient-owner",folder=lane/L"cache"/L"jobs"/L"game-media";const auto oldName=std::string(32,'a')+".part",newName=std::string(32,'b')+".part";const auto oldPart=folder/wide(oldName),newPart=folder/wide(newName);const auto oldBytes=std::string(16,'p'),newBytes=std::string(7,'n');file(oldPart,oldBytes);file(newPart,newBytes);fs::last_write_time(oldPart,fs::file_time_type::clock::now()-std::chrono::hours(48));Queue q(lane);q.enqueue(Json::array({target}));const auto token=q.start();check(!token.empty(),"transient tracking fixture starts original queue");q.trackTemporary(token,oldName,false);const auto marker=q.temporaryRecordPath();const auto originalMarker=raw(marker);WorkerContext context(lane);check(context.used==23,"transient tracking fixture counts old owned and fresh new partial");
   struct TransientGuard{PVOID handler=nullptr;~TransientGuard(){if(handler)RemoveVectoredExceptionHandler(handler);if(transientTemporaryLock!=INVALID_HANDLE_VALUE){CloseHandle(transientTemporaryLock);transientTemporaryLock=INVALID_HANDLE_VALUE;}transientTemporaryThread=0;}}guard;guard.handler=AddVectoredExceptionHandler(1,releaseTemporaryAtThrow);check(guard.handler!=nullptr,"native first-chance boundary observer installed");
   transientTemporaryLock=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(transientTemporaryLock!=INVALID_HANDLE_VALUE,"transient original ownership sharing lock established");HANDLE probe=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);const auto error=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);check(error==ERROR_SHARING_VIOLATION,"transient ownership first read is actual OS sharing32");
   transientTemporaryReleases=0;transientTemporaryThread=GetCurrentThreadId();std::string reason;try{q.trackTemporary(token,newName,false);}catch(const std::exception& e){reason=e.what();}transientTemporaryThread=0;RemoveVectoredExceptionHandler(guard.handler);guard.handler=nullptr;const auto afterTrack=read(marker);context.collectAbandoned(lane);atomicWrite(lane/L"failed-observed.json",{{"actualReadError",error},{"releases",transientTemporaryReleases},{"reason",reason},{"recordExact",raw(marker)==originalMarker},{"oldOwned",afterTrack["files"].contains(oldName)},{"newOwned",afterTrack["files"].contains(newName)},{"oldPartExists",fs::exists(oldPart)},{"newPartExists",fs::exists(newPart)},{"used",context.used},{"record",afterTrack},{"queue",q.document()}});
   check(reason=="media-storage-unavailable"&&transientTemporaryReleases==1&&raw(marker)==originalMarker&&fs::exists(oldPart)&&raw(oldPart)==oldBytes&&raw(newPart)==newBytes&&context.used==23,"transient ownership read failure must not replace existing tracking or orphan its file");
   check(!afterTrack["files"].contains(newName)&&afterTrack["files"].contains(oldName),"unknown initial tracking observation cannot acknowledge a new owner");
   q.trackTemporary(token,newName,false);const auto recovered=read(marker);check(recovered["files"].contains(oldName)&&recovered["files"].contains(newName),"readable retry merges both original live owners");q.releaseTemporary(token,newName);q.cleanupTemporary();context.collectAbandoned(lane);atomicWrite(lane/L"recovered-observed.json",{{"record",read(marker)},{"oldPartExact",raw(oldPart)==oldBytes},{"newPartExact",raw(newPart)==newBytes},{"used",context.used}});check(read(marker)["files"].contains(oldName)&&!read(marker)["files"].contains(newName)&&raw(oldPart)==oldBytes&&raw(newPart)==newBytes&&context.used==23,"recovered tracking and release preserve the other live owner and both file bytes");
   auto desired=q.temporaryRecords();desired[newName]={{"name",newName},{"session",token},{"workerPid",GetCurrentProcessId()},{"workerBirth",processBirthToken(GetCurrentProcessId())},{"resumable",false}};const auto writeBefore=raw(marker);HANDLE held=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held!=INVALID_HANDLE_VALUE,"ownership second-read write guard has a real sharing lock");std::string writeReason;try{Lock lock(lane);q.storeTemporaryRecords(desired);}catch(const std::exception& e){writeReason=e.what();}CloseHandle(held);atomicWrite(lane/L"write-observed.json",{{"reason",writeReason},{"recordExact",raw(marker)==writeBefore},{"record",read(marker)}});check(writeReason=="media-storage-unavailable"&&raw(marker)==writeBefore,"ownership write guard IO preserves original instead of treating unknown bytes as corrupt");
   size_t backups=0;for(const auto& file:fs::directory_iterator(marker.parent_path()))if(file.path().filename().wstring().starts_with(marker.filename().wstring()+L".corrupt."))++backups;check(backups==0,"transient and persistent ownership IO create no corrupt backup");
   const auto malformedRoot=root/L"malformed-owner";Queue malformed(malformedRoot);malformed.enqueue(Json::array({target}));const auto malformedToken=malformed.start();const std::string bad=R"({"files":[]})";file(malformed.temporaryRecordPath(),bad);malformed.trackTemporary(malformedToken,newName,true);check(preserved(malformed.temporaryRecordPath(),bad)&&malformed.temporaryRecords().contains(newName),"readable damaged tracking retains original repair path");auto future=read(malformed.temporaryRecordPath());future["schemaVersion"]=99;atomicWrite(malformed.temporaryRecordPath(),future);const auto futureBytes=raw(malformed.temporaryRecordPath());bool refused=false;try{malformed.trackTemporary(malformedToken,oldName);}catch(const checkpoint::UpgradeRequired&){refused=true;}check(refused&&raw(malformed.temporaryRecordPath())==futureBytes,"future ownership remains refused without downgrade");
   check(liveHandles==0&&ranges.empty(),"ownership tracking IO and recovery make no asset requests");return;
  }
  if(readCase==StorageReadCase::ownershipRecords){
   const auto lane=root/L"unreadable-owner",folder=lane/L"cache"/L"jobs"/L"game-media";const auto protectedName=std::string(32,'a')+".part",orphanName=std::string(32,'b')+".part";const auto protectedPart=folder/wide(protectedName),orphanPart=folder/wide(orphanName);const auto protectedBytes=std::string(16,'p'),orphanBytes=std::string(7,'o');file(protectedPart,protectedBytes);file(orphanPart,orphanBytes);for(const auto& path:{protectedPart,orphanPart})fs::last_write_time(path,fs::file_time_type::clock::now()-std::chrono::hours(48));Queue q(lane);q.enqueue(Json::array({target}));const auto token=q.start();check(!token.empty(),"ownership read fixture admits original queue session");q.trackTemporary(token,protectedName,false);const auto marker=q.temporaryRecordPath();const auto originalMarker=raw(marker);auto context=std::make_shared<WorkerContext>(lane);check(context->used==23,"ownership fixture counts the exact two old partials");
   struct HeldMarker{HANDLE value=INVALID_HANDLE_VALUE;~HeldMarker(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}}held;held.value=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held.value!=INVALID_HANDLE_VALUE,"owned temporary record sharing lock established");HANDLE probe=CreateFileW(custom_steam_library::ioPath(marker).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);const auto readError=probe==INVALID_HANDLE_VALUE?GetLastError():ERROR_SUCCESS;if(probe!=INVALID_HANDLE_VALUE)CloseHandle(probe);check(readError==ERROR_SHARING_VIOLATION,"temporary ownership unreadability is actual OS sharing32");
   context->collectAbandoned(lane);const bool protectedExists=fs::exists(protectedPart),orphanExists=fs::exists(orphanPart);const auto usedAfterUnknown=context->used;CloseHandle(held.value);held.value=INVALID_HANDLE_VALUE;atomicWrite(lane/L"unreadable-observed.json",{{"actualReadError",readError},{"protectedExists",protectedExists},{"orphanExists",orphanExists},{"usedAfterUnknown",usedAfterUnknown},{"recordExact",raw(marker)==originalMarker},{"queue",q.document()}});
   check(protectedExists&&orphanExists&&usedAfterUnknown==23,"unreadable temporary ownership must not authorize orphan deletion");
   check(raw(marker)==originalMarker&&raw(protectedPart)==protectedBytes&&raw(orphanPart)==orphanBytes,"unknown ownership collection leaves original authority and all bytes exact");
   context->collectAbandoned(lane);q.cleanupTemporary();atomicWrite(lane/L"readable-observed.json",{{"protectedExists",fs::exists(protectedPart)},{"orphanExists",fs::exists(orphanPart)},{"used",context->used},{"recordExact",raw(marker)==originalMarker},{"record",read(marker)}});
   check(raw(protectedPart)==protectedBytes&&!fs::exists(orphanPart)&&context->used==16,"unlocked original ownership permits only true old orphan collection");
   check(raw(marker)==originalMarker&&q.temporaryRecords().contains(protectedName),"readable live PID and birth retain their old tracked partial despite its age");
   const auto futureRoot=root/L"future-owner",futureFolder=futureRoot/L"cache"/L"jobs"/L"game-media";const auto futurePart=futureFolder/wide(protectedName),futureOrphan=futureFolder/wide(orphanName);file(futurePart,protectedBytes);file(futureOrphan,orphanBytes);for(const auto& path:{futurePart,futureOrphan})fs::last_write_time(path,fs::file_time_type::clock::now()-std::chrono::hours(48));Queue future(futureRoot);future.enqueue(Json::array({target}));const auto futureToken=future.start();check(!futureToken.empty(),"future ownership fixture admits original setup session");future.trackTemporary(futureToken,protectedName,false);auto futureMarker=read(future.temporaryRecordPath());futureMarker["schemaVersion"]=99;atomicWrite(future.temporaryRecordPath(),futureMarker);const auto futureBytes=raw(future.temporaryRecordPath());WorkerContext futureContext(futureRoot);bool refused=false;try{futureContext.collectAbandoned(futureRoot);}catch(const checkpoint::UpgradeRequired&){refused=true;}atomicWrite(futureRoot/L"observed.json",{{"refused",refused},{"used",futureContext.used},{"protectedExists",fs::exists(futurePart)},{"orphanExists",fs::exists(futureOrphan)},{"recordExact",raw(future.temporaryRecordPath())==futureBytes}});
   check(refused&&futureContext.used==23&&raw(futurePart)==protectedBytes&&raw(futureOrphan)==orphanBytes&&raw(future.temporaryRecordPath())==futureBytes,"future ownership keeps both old files and original version refusal");
   const auto malformedRoot=root/L"malformed-owner",malformedFolder=malformedRoot/L"cache"/L"jobs"/L"game-media";const auto malformedPart=malformedFolder/wide(protectedName),malformedOrphan=malformedFolder/wide(orphanName);file(malformedPart,protectedBytes);file(malformedOrphan,orphanBytes);for(const auto& path:{malformedPart,malformedOrphan})fs::last_write_time(path,fs::file_time_type::clock::now()-std::chrono::hours(48));Queue malformed(malformedRoot);malformed.enqueue(Json::array({target}));const auto malformedToken=malformed.start();check(!malformedToken.empty(),"malformed ownership fixture admits original setup session");const std::string bad=R"({"files":[]})";file(malformed.temporaryRecordPath(),bad);WorkerContext malformedContext(malformedRoot);malformedContext.collectAbandoned(malformedRoot);atomicWrite(malformedRoot/L"unknown-observed.json",{{"used",malformedContext.used},{"protectedExists",fs::exists(malformedPart)},{"orphanExists",fs::exists(malformedOrphan)},{"recordExact",raw(malformed.temporaryRecordPath())==bad}});
   check(malformedContext.used==23&&raw(malformedPart)==protectedBytes&&raw(malformedOrphan)==orphanBytes&&raw(malformed.temporaryRecordPath())==bad,"readable malformed ownership remains unknown to age-based deletion");
   const auto newName=std::string(32,'c')+".part";malformed.trackTemporary(malformedToken,newName,false);atomicWrite(malformedRoot/L"repair-observed.json",{{"originalPreserved",preserved(malformed.temporaryRecordPath(),bad)},{"record",read(malformed.temporaryRecordPath())}});check(preserved(malformed.temporaryRecordPath(),bad)&&malformed.temporaryRecords().contains(newName),"existing tracking repair still preserves malformed original and admits new owned work");
   const auto absentRoot=root/L"absent-owner",absentPart=absentRoot/L"cache"/L"jobs"/L"game-media"/wide(orphanName);file(absentPart,orphanBytes);fs::last_write_time(absentPart,fs::file_time_type::clock::now()-std::chrono::hours(48));WorkerContext absentContext(absentRoot);check(absentContext.used==7,"absent record fixture counts original old orphan");absentContext.collectAbandoned(absentRoot);atomicWrite(absentRoot/L"observed.json",{{"orphanExists",fs::exists(absentPart)},{"used",absentContext.used},{"recordExists",fs::exists(Queue(absentRoot).temporaryRecordPath())}});check(!fs::exists(absentPart)&&absentContext.used==0&&!fs::exists(Queue(absentRoot).temporaryRecordPath()),"truly absent ownership record still permits normal old orphan cleanup");
   check(liveHandles==0&&ranges.empty(),"ownership maintenance does not reach asset transport");return;
  }
  if(readCase==StorageReadCase::stagingCensus){
   WorkerContext absent(root/L"fresh-absent");check(absent.used==0&&absent.failure.empty(),"fresh absent staging directory remains an empty valid cache");
   const auto lane=root/L"directory-denied",folder=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=folder/wide(id+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");auto complete=valid;complete["complete"]=true;const auto originalMeta=complete.dump(2);file(heldPart,movie());file(heldMeta,originalMeta);const auto unrelated=folder/wide(std::string(32,'a')+".part"),corrupt=folder/L"owned.part.corrupt.saved",ignored=folder/L"unrelated.txt";file(unrelated,std::string(16,'o'));file(corrupt,std::string(7,'c'));file(ignored,"not a staged asset");
   Store store(lane);const auto poster=lane/L"retained.png";file(poster,std::string("\x89PNG\r\n\x1a\n",8)+std::string(16,'p'));auto cached=store.registerEntry(target);cached["slot"]="static";cached=store.publish(cached,poster,true);const auto originalStatic=cached["assets"]["static"];const auto originalStaticBytes=raw(store.assetPath(originalStatic));Queue q(lane);q.enqueue(Json::array({target}));auto seeded=q.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",seeded);
   struct HeldDirectory{HANDLE value=INVALID_HANDLE_VALUE;~HeldDirectory(){if(value!=INVALID_HANDLE_VALUE)CloseHandle(value);}}held;held.value=CreateFileW(custom_steam_library::ioPath(folder).c_str(),FILE_LIST_DIRECTORY,FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS,nullptr);check(held.value!=INVALID_HANDLE_VALUE,"owned staging directory sharing lock established");std::error_code observedError;for(fs::directory_iterator it(custom_steam_library::ioPath(folder),observedError),end;!observedError&&it!=end;it.increment(observedError)){}check(observedError.value()==ERROR_SHARING_VIOLATION,"staging census sees actual directory IO sharing32");
   auto context=std::make_shared<WorkerContext>(lane);const auto observedUsed=context->used;const auto observedFailure=context->failure;ranges.clear();deliveredVideoBytes=0;const auto token=q.start();check(!token.empty(),"directory census fixture starts original owner");const auto code=Worker(lane,token,GetCurrentProcess(),context).run();const auto failed=q.document(),job=failed["jobs"]["steam-570"];const auto firstRequests=ranges.size();const auto firstBytes=deliveredVideoBytes;CloseHandle(held.value);held.value=INVALID_HANDLE_VALUE;
   atomicWrite(lane/L"failed-observed.json",{{"code",code},{"actualDirectoryReadError",observedError.value()},{"observedUsed",observedUsed},{"observedFailure",observedFailure},{"firstRequests",firstRequests},{"firstBytes",firstBytes},{"partExact",fs::exists(heldPart)&&raw(heldPart)==movie()},{"metadataExact",fs::exists(heldMeta)&&raw(heldMeta)==originalMeta},{"queue",failed},{"resolved",store.resolve(target)}});
   check(firstRequests==0&&firstBytes==0,"unreadable staging inventory must defer before asset requests");
   check(observedFailure=="media-storage-unavailable"&&observedUsed==0,"failed directory observation is preserved as unknown budget rather than empty cache permission");
   check(code==0&&job.value("attempts",-1)==2&&!itemStopped(job)&&job.value("automaticElapsedMs",int64_t{0})==1234&&stringField(failed,"reason")=="media-storage-unavailable","census IO uses original storage end without charging any game");
   check(failed.value("workerPid",DWORD{1})==0&&failed["active"].empty()&&liveHandles==0&&!store.resolve(target).value("dynamicReady",false),"census IO releases worker without claiming or publishing a video");
   check(raw(heldPart)==movie()&&raw(heldMeta)==originalMeta&&raw(unrelated)==std::string(16,'o')&&raw(corrupt)==std::string(7,'c'),"census denial cannot mutate retained valid or unconfirmed cache bytes");
   check(store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"census denial preserves exact usable poster");
   check(q.start().empty(),"census IO retains original storage cooldown");const auto due=(std::max)(job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}));const auto waitedFrom=now();check(due>waitedFrom,"census failure retains a real future retry deadline");while(now()<=due)Sleep(20);
   auto recoveredContext=std::make_shared<WorkerContext>(lane);check(recoveredContext->used==119&&recoveredContext->failure.empty(),"healthy census counts complete partial and corrupt staged bytes and ignores unrelated text");ranges.clear();deliveredVideoBytes=0;const auto retry=q.start();check(!retry.empty(),"unlocked census resumes at original deadline");const auto recoveredCode=Worker(lane,retry,GetCurrentProcess(),recoveredContext).run();Json requested=Json::array();for(const auto& range:ranges)requested.push_back(utf8(range));atomicWrite(lane/L"recovered-observed.json",{{"code",recoveredCode},{"ranges",requested},{"bodyBytes",deliveredVideoBytes},{"usedAfter",recoveredContext->used},{"waitStarted",waitedFrom},{"due",due},{"waitFinished",now()},{"queue",q.document()},{"resolved",store.resolve(target)}});
   check(recoveredCode==0&&store.resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done"&&ranges.size()==1&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==0,"healthy census resumes same complete video416 without body redownload");
   check(recoveredContext->used==23&&raw(unrelated)==std::string(16,'o')&&raw(corrupt)==std::string(7,'c')&&store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"healthy completion releases only its exact96-byte source and preserves other cache plus poster");
   check(q.document().value("workerPid",DWORD{1})==0&&q.document()["active"].empty()&&liveHandles==0,"census recovery returns all work and transport handles");return;
  }
  if(readCase==StorageReadCase::resumeRecord){
   struct ReleaseResume{~ReleaseResume(){armResumeGuardDenial=false;if(readDenialHandle!=INVALID_HANDLE_VALUE){CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;}}}releaseResume;
   for(const bool guard:{false,true}){
    const auto lane=root/(guard?L"write-guard":L"preflight"),folder=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=folder/wide(id+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");const auto originalPart=movie().substr(0,guard?16:movie().size());auto saved=valid;saved["complete"]=!guard;const auto originalMeta=saved.dump(2);file(heldPart,originalPart);file(heldMeta,originalMeta);
    Store store(lane);const auto poster=lane/L"retained.png";file(poster,std::string("\x89PNG\r\n\x1a\n",8)+std::string(16,'p'));auto cached=store.registerEntry(target);cached["slot"]="static";cached=store.publish(cached,poster,true);const auto originalStatic=cached["assets"]["static"];const auto originalStaticBytes=raw(store.assetPath(originalStatic));
    Queue q(lane);q.enqueue(Json::array({target}));auto seeded=q.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",seeded);ranges.clear();deliveredVideoBytes=0;actualReadDenial=0;readDenialPath=custom_steam_library::ioPath(heldMeta).wstring();if(guard)armResumeGuardDenial=true;else establishReadDenial();
    const auto token=q.start();check(!token.empty(),"resume sidecar IO fixture starts original worker");const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto failed=q.document(),job=failed["jobs"]["steam-570"];const auto firstRequests=ranges.size();const auto firstBytes=deliveredVideoBytes;
    if(readDenialHandle!=INVALID_HANDLE_VALUE){CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;}
    const auto partBytes=fs::exists(heldPart)?raw(heldPart):std::string{},metaBytes=fs::exists(heldMeta)?raw(heldMeta):std::string{};unsigned corrupt=0;for(const auto& file:fs::directory_iterator(folder))if(file.path().filename().wstring().find(L".corrupt.")!=std::wstring::npos)++corrupt;
    atomicWrite(lane/L"failed-observed.json",{{"guard",guard},{"code",code},{"actualReadError",actualReadDenial},{"firstRequests",firstRequests},{"firstBytes",firstBytes},{"partExact",partBytes==originalPart},{"metadataExact",metaBytes==originalMeta},{"partBytes",partBytes.size()},{"corruptCopies",corrupt},{"queue",failed},{"resolved",store.resolve(target)}});
    check(actualReadDenial==ERROR_SHARING_VIOLATION,"resume sidecar unreadability is an actual OS sharing denial");
    if(!guard)check(firstRequests==0&&firstBytes==0,"unreadable resume checkpoint must not restart asset transfer");
    else check(firstRequests==1&&firstBytes==0&&ranges.front().find(L"Range: bytes=16-")!=std::wstring::npos,"write guard sidecar denial stops before reading response body");
    check(code==0&&job.value("attempts",-1)==2&&!itemStopped(job)&&job.value("automaticElapsedMs",int64_t{0})==1234&&stringField(job,"lastError")=="media-storage-unavailable","resume sidecar IO uses existing storage deferral without identity debt");
    check(partBytes==originalPart&&metaBytes==originalMeta&&corrupt==0,"unreadable sidecar never authorizes quarantine or replacement of valid checkpoint bytes");
    check(failed.value("workerPid",DWORD{1})==0&&failed["active"].empty()&&liveHandles==0&&!store.resolve(target).value("dynamicReady",false),"sidecar IO returns active owner without publishing uncertain media");
    check(store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"sidecar IO keeps exact usable cached poster");
    check(q.start().empty(),"sidecar IO retains original storage cooldown");const auto due=(std::max)({job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}),store.resolve(target).value("retryAt",int64_t{0})});const auto waitedFrom=now();check(due>waitedFrom,"sidecar IO retains real future retry deadline");while(now()<=due)Sleep(20);ranges.clear();deliveredVideoBytes=0;const auto retry=q.start();check(!retry.empty(),"unlocked sidecar retries after original20s storage deadline");const auto recoveredCode=Worker(lane,retry,GetCurrentProcess()).run();Json requested=Json::array();for(const auto& range:ranges)requested.push_back(utf8(range));atomicWrite(lane/L"recovered-observed.json",{{"guard",guard},{"code",recoveredCode},{"ranges",requested},{"bodyBytes",deliveredVideoBytes},{"waitStarted",waitedFrom},{"due",due},{"waitFinished",now()},{"queue",q.document()},{"resolved",store.resolve(target)}});
    check(recoveredCode==0&&store.resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done","same valid sidecar recovers through original worker");
    check(ranges.size()==1&&ranges.front().find(guard?L"Range: bytes=16-":L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==(guard?80:0),"sidecar recovery reuses only proven original complete or partial bytes");
    check(liveHandles==0&&q.document()["active"].empty()&&store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"sidecar recovery returns ownership and preserves cached poster");
   }
   for(const auto* kind:{"broken-json","foreign-identity","future"}){
    const auto lane=root/wide(kind),folder=lane/L"cache"/L"jobs"/L"game-media";const auto badPart=folder/wide(id+".part");auto badMeta=badPart;badMeta.replace_extension(L".resume.json");auto metadata=valid;if(std::string(kind)=="foreign-identity")metadata["identity"]="steam-730\ndynamic\n"+url;if(std::string(kind)=="future")metadata["resumeProtocol"]=99;const auto metaBytes=std::string(kind)=="broken-json"?std::string("{broken"):metadata.dump(2);const auto partBytes=movie().substr(0,16);file(badPart,partBytes);file(badMeta,metaBytes);Queue q(lane);q.enqueue(Json::array({target}));Store(lane).edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});auto seeded=q.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",seeded);ranges.clear();deliveredVideoBytes=0;const auto token=q.start();check(!token.empty(),"readable invalid sidecar retains original admission");const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto doc=q.document(),job=doc["jobs"]["steam-570"];atomicWrite(lane/L"observed.json",{{"code",code},{"job",job},{"queue",doc},{"resolved",Store(lane).resolve(target)},{"assetRequests",ranges.size()},{"bodyBytes",deliveredVideoBytes},{"partPreserved",preserved(badPart,partBytes)},{"metadataPreserved",preserved(badMeta,metaBytes)}});
    if(std::string(kind)=="future")check(code==0&&ranges.empty()&&stringField(job,"lastError")=="media-download-checkpoint-upgrade-required"&&job.value("attempts",-1)==2&&job.value("automaticElapsedMs",int64_t{0})==1234&&raw(badMeta)==metaBytes&&raw(badPart)==partBytes&&!Store(lane).resolve(target).value("dynamicReady",false),"future sidecar remains guarded before transfer and byte exact");
    else check(code==0&&ranges.size()==1&&ranges.front().empty()&&deliveredVideoBytes==movie().size()&&Store(lane).resolve(target).value("dynamicReady",false)&&preserved(badMeta,metaBytes)&&preserved(badPart,partBytes),"readable malformed or foreign sidecar stays untrusted and is quarantined before fresh transfer");
    check(liveHandles==0&&doc["active"].empty()&&doc.value("workerPid",DWORD{1})==0,"sidecar negative returns all work and transport handles");
   }
   return;
  }
  if(readDenial||hlsRead){
   hlsFixture=hlsRead;hlsCorrupt=false;
   const auto hlsPartId=[&](const std::string& segment){const auto value=std::string("steam-570\ndynamic\nhls:")+digestKey(hlsUrl+"\n"+hlsLeaf()+"\n")+"\n"+segment;return hex(digestKey(value))+hex(digestKey("resume:"+value));};
   const auto lane=root/(hlsRead?L"denied-hls":L"denied-video"),cache=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=cache/wide((hlsRead?hlsPartId(hlsInit):id)+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");
   Store store(lane);const auto poster=lane/L"retained.png";file(poster,std::string("\x89PNG\r\n\x1a\n",8)+std::string(16,'p'));auto retained=store.registerEntry(target);retained["slot"]="static";retained=store.publish(retained,poster,true);const auto originalStatic=retained["assets"]["static"];const auto originalStaticBytes=raw(store.assetPath(originalStatic));
   Queue q(lane);q.enqueue(Json::array({target}));auto seeded=q.document();seeded["jobs"]["steam-570"]["attempts"]=2;seeded["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",seeded);
   ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;actualReadDenial=0;readDenialPath=custom_steam_library::ioPath(heldPart).wstring();armReadDenial=true;
   struct ReleaseRead{~ReleaseRead(){hlsFixture=false;hlsCorrupt=false;failRead=false;armReadDenial=false;if(readDenialHandle!=INVALID_HANDLE_VALUE){CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;}}}releaseRead;
   const auto token=q.start();check(!token.empty(),"read-denial original worker starts");const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto failed=q.document(),job=failed["jobs"]["steam-570"];const auto saved=read(heldMeta);const bool partExists=fs::exists(heldPart);const auto firstBytes=deliveredVideoBytes;const auto firstRequests=ranges.size();
   if(readDenialHandle!=INVALID_HANDLE_VALUE){CloseHandle(readDenialHandle);readDenialHandle=INVALID_HANDLE_VALUE;}
   const auto retainedBytes=partExists?raw(heldPart):std::string{};
   atomicWrite(lane/L"failed-observed.json",{{"code",code},{"actualReadError",actualReadDenial},{"firstBytes",firstBytes},{"firstRequests",firstRequests},{"sawEof",sawVideoEof},{"partExists",partExists},{"retainedBytes",retainedBytes.size()},{"metadata",saved},{"queue",failed},{"store",store.snapshot()}});
   check(actualReadDenial==ERROR_SHARING_VIOLATION&&sawVideoEof&&firstBytes==movie().size(),"real OS read denial follows the successful complete video transfer");
   if(hlsRead)check(job.value("attempts",-1)==2&&!itemStopped(job)&&job.value("automaticElapsedMs",int64_t{0})==1234,"HLS cached segment read denial must not spend final attempt");
   else check(job.value("attempts",-1)==2&&!itemStopped(job)&&job.value("automaticElapsedMs",int64_t{0})==1234,"temporary video read denial must not spend final attempt");
   check(code==0&&stringField(job,"lastError")=="media-storage-unavailable"&&failed.value("activeCount",-1)==0&&failed.value("workerPid",DWORD{1})==0&&liveHandles==0,"temporary read denial follows original storage deferral and returns ownership");

   if(hlsRead){
    const auto fragment=cache/wide(hlsPartId(hlsFragment)+".part");auto fragmentMeta=fragment;fragmentMeta.replace_extension(L".resume.json");const auto savedFragment=read(fragmentMeta);
    check(firstRequests==2&&partExists&&retainedBytes==movie().substr(0,48)&&saved.value("complete",false)&&saved.value("expectedSize",uint64_t{0})==48,"HLS local read denial retains exact complete init checkpoint");
    check(raw(fragment)==movie().substr(48)&&savedFragment.value("complete",false)&&savedFragment.value("expectedSize",uint64_t{0})==48,"HLS local read denial retains exact complete media fragment");
    atomicWrite(lane/L"retained-fragments.json",{{"initPath",utf8(heldPart.wstring())},{"initBytes",retainedBytes.size()},{"initMetadata",saved},{"fragmentPath",utf8(fragment.wstring())},{"fragmentBytes",raw(fragment).size()},{"fragmentMetadata",savedFragment}});
   }
   else check(firstRequests==1&&partExists&&retainedBytes==movie()&&saved.value("complete",false)&&saved.value("expectedSize",uint64_t{0})==movie().size(),"temporary read denial retains the complete exact checkpoint without alternate transfer");
   const auto cachedStatic=store.resolve(target);check(!cachedStatic.value("dynamicReady",false)&&cachedStatic["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes,"temporary read denial preserves exact usable poster and publishes no denied video");
   check(q.start().empty(),"temporary read denial keeps original storage cooldown");const auto due=(std::max)({job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}),store.resolve(target).value("retryAt",int64_t{0})});check(due>now(),"read-denial recovery keeps a real future deadline");const auto waitedFrom=now();while(now()<=due)Sleep(20);
   ranges.clear();deliveredVideoBytes=0;sawVideoEof=false;const auto retry=q.start();check(!retry.empty(),"unlocked video retries after original storage deadline");const auto recoveredCode=Worker(lane,retry,GetCurrentProcess()).run();Json requested=Json::array();for(const auto& range:ranges)requested.push_back(utf8(range));atomicWrite(lane/L"recovered-observed.json",{{"code",recoveredCode},{"ranges",requested},{"bodyBytes",deliveredVideoBytes},{"waitStarted",waitedFrom},{"due",due},{"waitFinished",now()},{"queue",q.document()},{"resolved",store.resolve(target)}});
   check(recoveredCode==0&&store.resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done","same unlocked video validates and publishes through original worker");
   if(hlsRead)check(ranges.size()==2&&std::all_of(ranges.begin(),ranges.end(),[](const auto& range){return range.find(L"Range: bytes=48-")!=std::wstring::npos;})&&deliveredVideoBytes==0,"unlocked HLS revalidates both complete fragments416 without body redownload");
   else check(ranges.size()==1&&ranges.front().find(L"Range: bytes=96-")!=std::wstring::npos&&deliveredVideoBytes==0,"unlocked complete video revalidates416 without body redownload");
   check(store.resolve(target)["assets"]["static"]==originalStatic&&raw(store.assetPath(originalStatic))==originalStaticBytes&&liveHandles==0&&q.document()["active"].empty(),"healthy recovery preserves cached poster and releases all work");

   if(hlsRead){
    for(const bool networkFault:{false,true}){
     const auto negative=root/(networkFault?L"hls-network-read":L"hls-truncated");hlsCorrupt=!networkFault;failRead=networkFault;Queue other(negative);other.enqueue(Json::array({target}));Store(negative).edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});auto seededOther=other.document();seededOther["jobs"]["steam-570"]["attempts"]=2;atomicWrite(negative/L"config"/L"game-media-downloads.json",seededOther);const auto owner=other.start();check(!owner.empty(),"HLS nonstorage failure retains original queue admission");const auto result=Worker(negative,owner,GetCurrentProcess()).run();const auto doc=other.document();const auto refused=doc["jobs"]["steam-570"];const auto resolved=Store(negative).resolve(target);atomicWrite(negative/L"observed.json",{{"networkFault",networkFault},{"code",result},{"job",refused},{"resolved",resolved},{"queue",doc}});
     check(result==0&&refused.value("attempts",0)==3&&itemStopped(refused)&&stringField(refused,"lastError")==std::string(networkFault?"media-network-read-failed":"media-video-truncated"),"HLS network and container failures cannot borrow storage retry eligibility");
     check(!resolved.value("dynamicReady",false)&&doc.value("workerPid",DWORD{1})==0&&doc["active"].empty()&&liveHandles==0,"HLS rejected network or content leaves no published video or active owner");
    }
    hlsFixture=false;hlsCorrupt=false;failRead=false;
   }
   for(const auto* kind:{"unsupported","truncated"}){
    const auto negative=root/wide(kind),folder=negative/L"cache"/L"jobs"/L"game-media";const auto badPart=folder/wide(id+".part");auto badMeta=badPart;badMeta.replace_extension(L".resume.json");auto body=movie();if(std::string(kind)=="unsupported")body=std::string(movie().size(),'x');else body[51]=char(60);auto meta=valid;meta["complete"]=true;file(badPart,body);file(badMeta,meta.dump());Queue other(negative);other.enqueue(Json::array({target}));Store(other.root()).edit({{"appId",570},{"bindingRevision",1},{"slot","static"},{"action","delete"}});auto debt=other.document();debt["jobs"]["steam-570"]["attempts"]=2;atomicWrite(negative/L"config"/L"game-media-downloads.json",debt);const auto owner=other.start();check(!owner.empty(),"real malformed video retains original queue admission");const auto result=Worker(negative,owner,GetCurrentProcess()).run();const auto refused=other.document()["jobs"]["steam-570"];atomicWrite(negative/L"observed.json",{{"code",result},{"job",refused},{"resolved",Store(negative).resolve(target)},{"partExists",fs::exists(badPart)}});
    check(result==0&&refused.value("attempts",0)==3&&itemStopped(refused)&&stringField(refused,"lastError")==std::string(std::string(kind)=="unsupported"?"media-unsupported-container":"media-video-truncated"),"genuine container failure still spends original bounded attempt");
    check(!Store(negative).resolve(target).value("dynamicReady",false)&&!fs::exists(badPart)&&liveHandles==0,"genuine invalid container is rejected and cannot borrow storage checkpoint retention");
   }
   return;
  }
  if(std::string(mode)=="disk-full"){
   for(const bool publication:{false,true}){
    const auto lane=root/(publication?L"publication":L"part-write"),cache=lane/L"cache"/L"jobs"/L"game-media";const auto heldPart=cache/wide(id+".part");auto heldMeta=heldPart;heldMeta.replace_extension(L".resume.json");file(heldPart,movie().substr(0,16));file(heldMeta,valid.dump());
    Queue q(lane);q.enqueue(Json::array({target}));auto debt=q.document();debt["jobs"]["steam-570"]["attempts"]=2;debt["jobs"]["steam-570"]["automaticElapsedMs"]=1234;atomicWrite(lane/L"config"/L"game-media-downloads.json",debt);
    struct Held{HANDLE handle=INVALID_HANDLE_VALUE;~Held(){if(handle!=INVALID_HANDLE_VALUE)CloseHandle(handle);}}held;
    if(publication){multipleVideos=true;armIndexFailure=true;}
    else {held.handle=CreateFileW(custom_steam_library::ioPath(heldPart).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);check(held.handle!=INVALID_HANDLE_VALUE,"actual owned part write denial is established");}
    ranges.clear();const auto token=q.start();check(!token.empty(),"write IO fixture starts original worker");const auto code=Worker(lane,token,GetCurrentProcess()).run();const auto failed=q.document();atomicWrite(lane/L"failed-queue.json",failed);atomicWrite(lane/L"failed-store.json",Store(lane).snapshot());
    if(held.handle!=INVALID_HANDLE_VALUE){CloseHandle(held.handle);held.handle=INVALID_HANDLE_VALUE;}
    multipleVideos=false;failedIndexReplaces=0;const auto job=failed["jobs"]["steam-570"];
    check(job.value("attempts",-1)==2&&!job.value("autoStopped",false),"actual media write failure must not exhaust the last game attempt");
    check(code==0&&job.value("lastError",std::string{})=="media-storage-unavailable"&&job.value("automaticElapsedMs",int64_t{0})==1234,"write IO uses existing storage classification and retains charged time");
    check(failed.value("workerPid",DWORD{1})==0&&failed.value("activeCount",-1)==0&&liveHandles==0,"write IO releases worker lanes and transport handles");
    check(ranges.size()==1&&!Store(lane).resolve(target).value("dynamicReady",false),"shared write failure cannot try another video or publish incomplete media");
    check(q.start().empty()&&failed.value("cooldownUntil",int64_t{0})>now(),"write IO retains the existing global storage cooldown");
    const auto due=(std::max)({job.value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}),Store(lane).resolve(target).value("retryAt",int64_t{0})});while(now()<=due)Sleep(20);
    const auto resumed=q.start();check(!resumed.empty(),"removed write fault resumes after original storage deadline");check(Worker(lane,resumed,GetCurrentProcess()).run()==0&&Store(lane).resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"].value("state",std::string{})=="done","same media completes through original worker after write recovery");
   }
   for(const auto* error:{"media-http-404","media-video-incomplete"}){
    Queue ordinary(root/wide(error));ordinary.enqueue(Json::array({target}));auto d=ordinary.document();d["jobs"]["steam-570"]["attempts"]=2;atomicWrite(ordinary.root()/L"config"/L"game-media-downloads.json",d);const auto token=ordinary.start();check(!token.empty(),"ordinary failure retains original queue admission");ordinary.claim(token);ordinary.result(token,"steam-570",false,error);const auto job=ordinary.document()["jobs"]["steam-570"];check(job.value("attempts",0)==3&&job.value("autoStopped",false),"network/source/integrity failure cannot borrow storage retry eligibility");ordinary.end(token,"deferred");
   }
  }
  sidecarWrites=0;sidecarReplaces=0;ranges.clear();
  file(part,movie().substr(0,16));file(meta,valid.dump());if(std::string(mode)=="disk-full")failWriteAt=2;else if(std::string(mode)=="atomic-replace-failure")replaceFailure=true;else failRead=true;
  consume(root);failWriteAt=0;replaceFailure=false;failRead=false;Queue q(root);const auto failed=q.document();
  check(failed["jobs"]["steam-570"]["state"]!="done"&&!Store(root).resolve(target).value("dynamicReady",false),"failure never becomes a saved completed download");
  check(q.start().empty(),"failure preserves retry backoff");const auto due=(std::max)({failed["jobs"]["steam-570"].value("retryAt",int64_t{0}),failed.value("cooldownUntil",int64_t{0}),Store(root).resolve(target).value("retryAt",int64_t{0})});check(due>now(),"retry deadline retained");
  while(now()<=due)Sleep(20);
  const auto token=q.start();check(!token.empty(),"fault removal permits retry after original backoff");Worker(root,token,GetCurrentProcess()).run();
  check(Store(root).resolve(target).value("dynamicReady",false)&&q.document()["jobs"]["steam-570"]["state"]=="done","retry publishes and rereads actual fake media");
 });
 if(results.empty())throw std::runtime_error("requested sidecar case not found");
 const bool ok=std::all_of(results.begin(),results.end(),[](const auto& r){return r["status"]=="PASS";});atomicWrite(base/L"results.json",{{"ok",ok},{"cases",results},{"checks",checks},{"scope","original Queue/Worker/Store; in-memory transport only; synthetic bytes; real isolated file IO; original 20s retry retained"}});return ok?0:1;
}
int wmain(int argc,wchar_t** argv){try{
 if(argc>1&&std::wstring_view(argv[1])==L"--media-background")return ownedStorageChild(argc,argv);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--checkpoint-trailing-content")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::checkpointTrailing);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--index-trailing-content")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::indexTrailing);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--index-read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::mediaIndex);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--watcher-cleanup")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::watcherCollection);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--ownership-write-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::ownershipTracking);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--ownership-read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::ownershipRecords);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--census-read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::stagingCensus);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--resume-read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,false,StorageReadCase::resumeRecord);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--hls-read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,false,true);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"disk-full"&&std::wstring_view(argv[4])==L"--read-denial")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,false,true);
 if(argc==5&&std::wstring_view(argv[1])==L"--storm-case"&&std::wstring_view(argv[3])==L"complete-416-revalidation"&&std::wstring_view(argv[4])==L"--unknown-length")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),false,true);
 if(argc==4&&std::wstring_view(argv[1])==L"--storm-owner-case"&&std::wstring_view(argv[3])==L"disk-full")return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]),true);
 if(argc==3&&std::wstring_view(argv[1])==L"--storm")return sidecarStorm(fs::absolute(argv[2]));
 if(argc==4&&std::wstring_view(argv[1])==L"--storm-case"&&argv[3][0])return sidecarStorm(fs::absolute(argv[2]),utf8(argv[3]));
 if(argc!=2)throw std::runtime_error("fresh C-drive evidence root required");
 const auto base=fs::absolute(argv[1]);if(fs::exists(base))throw std::runtime_error("evidence root already exists");
 check(custom_steam_library::lower(base.root_name().wstring())==L"c:","real file operations must be on the owned C-drive fixture");
 fs::create_directories(base);
 auto choose=[&](const std::string& label,bool volume){const auto lane=base/wide(label);fs::create_directories(lane);if(volume)fs::create_directories(lane/L"D-volume");return lane;};
 auto select=[](const fs::path& lane){return custom_steam_library::selectDefaultDataRoot(lane/L"package",lane/L"D-volume",lane/L"D-volume"/L"YeMan"/L"CustomSteamLibrary",lane/L"D-volume"/L"legacy",lane/L"user"/L"data");};
 auto lane=choose("c-only",false);auto selected=select(lane);check(selected==lane/L"package"/L"data","absent D selects portable C data");
 downloads::Queue queue(selected);queue.configure(false,"");check(queue.snapshot().value("enabled",true)==false,"C-drive queue state writes and reads");
 check(custom_steam_library::canCreateDataRoot(selected),"C data root writable");
 lane=choose("d-fresh",true);check(select(lane)==lane/L"D-volume"/L"YeMan"/L"CustomSteamLibrary"/L"data","available D remains default");
 lane=choose("d-blocked",true);file(lane/L"D-volume"/L"YeMan","blocked parent");check(select(lane)==lane/L"package"/L"data","blocked fresh D falls back to portable C");
 lane=choose("c-package-blocked",false);file(lane/L"package"/L"data","not a directory");check(select(lane)==lane/L"user"/L"data","blocked fresh portable root falls back to user C data");
 fs::create_directories(lane/L"user"/L"data");check(select(lane)==lane/L"user"/L"data","user C fallback is stable on next resolution");
 lane=choose("all-blocked",false);file(lane/L"package"/L"data","blocked");file(lane/L"user","blocked");bool failed=false;try{select(lane);}catch(const std::exception& e){failed=std::string(e.what())=="library-data-root-unwritable";}check(failed,"all blocked emits actionable storage error");
 lane=choose("existing-local",true);file(lane/L"package"/L"data"/L"state"/L"library-scan.json",std::string(80,' '));check(select(lane)==lane/L"package"/L"data","existing C library retained when D appears");
 lane=choose("existing-d",true);fs::create_directories(lane/L"D-volume"/L"YeMan"/L"CustomSteamLibrary"/L"data");check(select(lane)==lane/L"D-volume"/L"YeMan"/L"CustomSteamLibrary"/L"data","existing D data not silently forked");
 const auto capacity=capacity::inspect(selected);check(capacity.diskKnown,"C storage capacity detected using real filesystem");
 capacity::Snapshot unavailable;check(std::string(capacity::reason(unavailable,1,true))=="media-storage-unavailable","unknown volume blocks automatic download before network");
 capacity::Snapshot full;full.diskKnown=true;full.available=1;check(std::string(capacity::reason(full,1,true))=="media-disk-space-low","full C keeps explicit pause reason");
 full.available=capacity::diskReserveBytes+2*capacity::maxAssetBytes;check(!*capacity::reason(full,1,true),"space restoration clears storage gate");
 // Reclamation is limited to the owned filename after its writer exits.
 const auto tempLane=base/L"temporary-recovery";
 downloads::Queue tempQueue(tempLane);tempQueue.enqueue(Json::array({{{"appId",570},{"verified",true}}}));
 const auto token=tempQueue.start();const auto temporary=std::string(32,'a')+".part";
 const auto temporaryPath=tempLane/L"cache"/L"jobs"/L"game-media"/wide(temporary);
 file(temporaryPath,"partial");
 const auto queueStamp=fs::last_write_time(tempLane/L"config"/L"game-media-downloads.json");
 tempQueue.trackTemporary(token,temporary);
 check(fs::last_write_time(tempLane/L"config"/L"game-media-downloads.json")==queueStamp,"temporary ownership does not rewrite full inventory");
 tempQueue.cleanupTemporary();check(fs::exists(temporaryPath),"active worker temporary data is protected");
 auto marker=read(tempQueue.temporaryRecordPath());marker["files"][temporary]["workerPid"]=MAXDWORD;marker["files"][temporary]["workerBirth"]="1";atomicWrite(tempQueue.temporaryRecordPath(),marker);tempQueue.cleanupTemporary();
 check(!fs::exists(temporaryPath)&&!fs::exists(tempQueue.temporaryRecordPath()),"exited writer temporary file and marker are reclaimed");
 const auto outside=tempLane/L"outside.part";file(outside,"keep");
 marker["files"][temporary]["name"]="../outside.part";atomicWrite(tempQueue.temporaryRecordPath(),marker);tempQueue.cleanupTemporary();
 check(fs::exists(outside),"arbitrary temporary filename cannot delete outside staging");
 fs::create_directories(temporaryPath);marker["files"][temporary]["name"]=temporary;atomicWrite(tempQueue.temporaryRecordPath(),marker);tempQueue.cleanupTemporary();
 check(fs::is_directory(temporaryPath),"recovery never deletes a directory masquerading as a part file");
 const auto resumeName=std::string(32,'b')+".part";const auto resumePath=temporaryPath.parent_path()/wide(resumeName);
 file(resumePath,"partial");auto resumeMeta=resumePath;resumeMeta.replace_extension(L".resume.json");
 atomicWrite(resumeMeta,{{"resumeProtocol",1},{"identity","owned-resume"},{"finalSource","https://cdn.akamai.steamstatic.com/video.mp4"},{"validatorType","etag"},{"validator","\"v1\""},{"expectedSize",100}});
 tempQueue.trackTemporary(token,resumeName,true);marker=read(tempQueue.temporaryRecordPath());marker["files"][resumeName]["workerPid"]=MAXDWORD;marker["files"][resumeName]["workerBirth"]="1";atomicWrite(tempQueue.temporaryRecordPath(),marker);tempQueue.cleanupTemporary();
 check(fs::exists(resumePath)&&!read(tempQueue.temporaryRecordPath()).value("files",Json::object()).contains(resumeName),"verified resumable partial survives exited writer and releases ownership");
 atomicWrite(tempQueue.temporaryRecordPath(),{{"name",42},{"workerPid","damaged"}});tempQueue.cleanupTemporary();
 check(!tempQueue.start().empty(),"damaged ownership record does not block next queue session");
 size_t probes=0;for(const auto& e:fs::recursive_directory_iterator(base))if(e.path().filename().wstring().starts_with(L".ymcc-data-health-"))++probes;check(!probes,"write-health files never remain behind");
 Json result={{"ok",true},{"checks",checks},{"root",utf8(base.wstring())},{"scope","real C-drive isolated file/queue/capacity checks; absent/blocked D represented only by candidate layout; no actual volume or ACL changes"}};atomicWrite(base/L"results.json",result);std::cout<<result.dump()<<std::endl;return 0;
 }catch(const std::exception& e){std::cerr<<e.what()<<std::endl;return 1;}}
