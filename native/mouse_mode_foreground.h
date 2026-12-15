#pragma once
#include <windows.h>
#include <string>
#include <string_view>
#include <algorithm>
#include <cwctype>
#include <memory>
#include "mouse_mode_policy.h"
#include "mouse_mode_foreground_rules.h"
namespace ymcc::mousePolicy {
inline std::wstring lower(std::wstring s){std::transform(s.begin(),s.end(),s.begin(),[](wchar_t c){return static_cast<wchar_t>(towlower(c));});return s;}
inline std::string foregroundUtf8(std::wstring_view text){
 if(text.empty())return {};
 // Class names fit in 128 UTF-16 units; UTF-8 needs at most three bytes per unit.
 if(text.size()<=128){
  char bytes[128*3];
  const int written=WideCharToMultiByte(CP_UTF8,0,text.data(),static_cast<int>(text.size()),bytes,sizeof(bytes),nullptr,nullptr);
  if(written>0)return std::string(bytes,static_cast<std::size_t>(written));
 }
 const int size=WideCharToMultiByte(CP_UTF8,0,text.data(),static_cast<int>(text.size()),nullptr,0,nullptr,nullptr);
 if(size<=0)return {};std::string result(size,'\0');
 if(WideCharToMultiByte(CP_UTF8,0,text.data(),static_cast<int>(text.size()),result.data(),size,nullptr,nullptr)!=size)return {};
 return result;
}
// Match U2W on the published bytes, including Windows' replacement characters.
inline std::wstring decodeForegroundImage(const std::string& utf8){
 if(utf8.empty())return {};
 const auto length=static_cast<int>(utf8.size());
 const int size=MultiByteToWideChar(CP_UTF8,0,utf8.c_str(),length,nullptr,0);
 std::wstring result(size,L'\0');
 if(MultiByteToWideChar(CP_UTF8,0,utf8.c_str(),length,result.data(),size)!=size)return {};
 return result;
}
struct ForegroundImageIdentity {
 DWORD pid;
 std::uint64_t created;
 std::wstring image;
 std::string utf8;
 std::wstring decoded;
};
// Raw image observed by the game's native process scanner. The caller keeps
// the publication alive during observe(); reuse still requires a held process.
struct ObservedGameImage {
 DWORD pid{};
 std::uint64_t created{};
 std::wstring_view path;
};
// An image fact may outlive its acquisition handle. Reuse requires the birth
// of a newly held process; window and session admission are always separate.
class ForegroundObserver {
 HANDLE process_=nullptr;DWORD pid_=0;
 std::wstring windows_;
 std::shared_ptr<const ForegroundImageIdentity> image_;
 bool live()const{
  return process_&&WaitForSingleObject(process_,0)==WAIT_TIMEOUT;
 }
 bool identityCurrent()const{
  return process_&&GetProcessId(process_)==pid_&&live();
 }
 bool sameSession()const{
  DWORD session=0,ownSession=0;
  return ProcessIdToSessionId(pid_,&session)&&ProcessIdToSessionId(GetCurrentProcessId(),&ownSession)&&session==ownSession;
 }
 bool acquire(DWORD pid,const std::shared_ptr<const ForegroundImageIdentity>& previous, ObservedGameImage game){
  reset();process_=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);if(!process_)return false;
  pid_=pid;FILETIME birth{},end{},kernel{},user{};
  const auto readBirth=[&]{return GetProcessTimes(process_,&birth,&end,&kernel,&user)!=FALSE;};
  const auto created=[&]{return (std::uint64_t(birth.dwHighDateTime)<<32)|birth.dwLowDateTime;};
  const bool checkPrevious=previous&&previous->pid==pid&&previous->created;
  const bool checkGame=game.pid==pid&&game.created&&!game.path.empty();
  if(checkPrevious||checkGame){
   if(!readBirth()){reset();return false;}
   if(checkPrevious&&created()==previous->created){
    if(!identityCurrent()){reset();return false;}
    image_=previous;return true;
   }
  }
  std::wstring_view observedPath;
  wchar_t path[32768];
  if(checkGame&&created()==game.created){
   observedPath=game.path;
  }else{
   DWORD size=32768;
   if(!QueryFullProcessImageNameW(process_,0,path,&size)||!size||
      (!checkPrevious&&!checkGame&&!readBirth())){reset();return false;}
   observedPath={path,size};
  }
  if(!identityCurrent()){reset();return false;}
  auto image=lower(std::wstring(observedPath));auto utf8=foregroundUtf8(image);
  if(utf8.empty()){reset();return false;}
  auto decoded=decodeForegroundImage(utf8);
  image_=std::make_shared<const ForegroundImageIdentity>(ForegroundImageIdentity{
   pid,created(),std::move(image),std::move(utf8),std::move(decoded)});
  return true;
 }
 public:
 ForegroundObserver()=default;
 ForegroundObserver(const ForegroundObserver&)=delete;
 ForegroundObserver& operator=(const ForegroundObserver&)=delete;
 ~ForegroundObserver(){reset();}
 void reset(){
  if(process_)CloseHandle(process_);
  process_=nullptr;pid_=0;image_.reset();
 }
 std::shared_ptr<const ForegroundImageIdentity> imageIdentity()const{return image_;}
 Context observe(bool steam,bool inspectIdentity=true,HWND expectedWindow=nullptr,DWORD expectedPid=0,
  const std::shared_ptr<const ForegroundImageIdentity>& previous={},ObservedGameImage game={}){
  Context c{};c.steam=steam;
  // Off/manual On need only the ownership boundary. Drop any former Auto lease.
  if(steam||!inspectIdentity){reset();return c;}
  const HWND h=GetForegroundWindow();
  if(!h||!IsWindow(h)||!IsWindowVisible(h)||IsIconic(h)){reset();return c;}
  DWORD pid=0;if(!GetWindowThreadProcessId(h,&pid)||!pid){reset();return c;}
  c.window=reinterpret_cast<std::uintptr_t>(h);c.pid=pid;
  // A queued read is for one window owner, not whatever gained focus meanwhile.
  if(expectedWindow&&(h!=expectedWindow||pid!=expectedPid)){reset();return c;}
  c.ymcc=pid==GetCurrentProcessId();
  if(c.ymcc){reset();return c;}
  if((!image_||pid_!=pid||!live())&&!acquire(pid,previous,game))return c;
  if(!sameSession()){reset();return c;}
  if(windows_.empty()){
   wchar_t windows[MAX_PATH]{};const auto size=GetWindowsDirectoryW(windows,MAX_PATH);
   if(!size||size>=MAX_PATH){reset();return c;}windows_=lower(std::wstring(windows,size));
  }
  // Window/root/class are not process identity and can change within one lease.
  const HWND root=GetAncestor(h,GA_ROOT);wchar_t cls[128]{};GetClassNameW(root?root:h,cls,128);
  c.created=image_->created;c.identityKnown=true;c.foregroundImage.share({image_,&image_->utf8});c.foregroundClass=foregroundUtf8(cls);
  const auto surface=classifyDesktopSurface(image_->image,windows_);
  c.desktop=surface!=DesktopSurface::Other;
  c.explorer=surface==DesktopSurface::Explorer;
  DWORD finalPid=0;
  if(GetForegroundWindow()!=h||!GetWindowThreadProcessId(h,&finalPid)||finalPid!=pid||!identityCurrent()){
   reset();return Context{0,0,0,false,false,steam};
  }
  return c;
 }
};
inline Context observeForeground(bool steam,bool inspectIdentity=true){
 static thread_local ForegroundObserver observer;
 return observer.observe(steam,inspectIdentity);
}
}
