import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const sourceRoot=process.cwd().replaceAll(String.fromCharCode(92),'/');
import {withMotionOutput,calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const compileOnly=process.argv.includes('--compile-only');
await withMotionOutput(path.resolve(import.meta.dirname,'../../../../'),process.env.YMCC_EDITOR_WIDTH_OUT,async (out,retained)=>{
const source=fs.readFileSync(sourceRoot+'/native/main.cpp','utf8').replace(/\r\n/g,'\n');
function slice(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);if(a<0||b<a)throw Error('Production slice missing: '+start);return source.slice(a,b);}
const layout=slice('static HWND gameOverlayLayoutWindow()', 'static int  g_effectType');
const ipc=slice('    ipc_on("window.controllerEditorWidth"', '    ipc_on("window.startDrag"');
const hit=slice('    case WM_NCLBUTTONDOWN:\n        // Docked windows remain fixed', '    case WM_STEAM_WALLPAPER_FOREGROUND:');
const sizing=slice('    case WM_SIZING:\n        if (g_controllerEditorWidth.active())', '    case WM_SIZE:');
const frame=slice('    case WM_NCCALCSIZE:\n        if (g_frameless', '    case WM_GETMINMAXINFO:');
const maxBounds=slice('    case WM_GETMINMAXINFO: {','\n    }\n    return DefWindowProcW(h, m, w, l);');
const generated=`#define UNICODE
#define _UNICODE
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <string>
#include <iostream>
#include <optional>
#include <functional>
#include <unordered_map>
#include "${sourceRoot}/native/controller_editor_width.h"
#include "${sourceRoot}/native/window_taskbar_layout.h"
#include "${sourceRoot}/deps/json/json.hpp"
using json=nlohmann::json;
static HWND g_hwnd=nullptr,g_gameOverlaySurface=nullptr;
static bool g_gameOverlaySurfaceAttached=false;
static std::atomic<bool> g_exitRequested{false};
static unsigned publication=5;
static bool revokeOnDisplay=false;
struct PowerWriteAdmissionRejected {};
struct PowerPolicyWriteScope {
 unsigned revision;
 explicit PowerPolicyWriteScope(const json& a):revision(a.at("powerPublicationRevision").get<unsigned>()) {
  if (revision!=publication || a.at("powerScope")!=json::array({1,0,0}))throw PowerWriteAdmissionRejected{};
 }
 bool publicationCurrent() const{return revision==publication;}
};
static struct {void displayChanged(){if(revokeOnDisplay){revokeOnDisplay=false;++publication;}} bool active() const{return g_gameOverlaySurfaceAttached;}} g_gameOverlay;
static bool g_fullHeight=true,g_frameless=true,dockLeft=false;
static int g_baseW=580,g_baseH=780;
static ymcc::editorwidth::Session g_controllerEditorWidth;
static unsigned placementReads=0;
static bool windowPlacementIsLeft(){++placementReads;return dockLeft;}
${layout}
std::unordered_map<std::string,std::function<json(const json&)>> commands;
template<class F>void ipc_on(const char* name,F fn){commands[name]=fn;}
void registerCommands(){${ipc}}
static json g_cfg=json::object();
using namespace nlohmann::literals;
namespace ymcc::screenpads {static std::atomic<bool> summonWindowOnLeft{false};}
LRESULT CALLBACK WindowProc(HWND h,UINT m,WPARAM w,LPARAM l){switch(m){${frame}${maxBounds}${hit}${sizing}}return DefWindowProcW(h,m,w,l);}
int failures=0;json checks=json::array();
void check(bool result,const char* name){checks.push_back({{"name",name},{"pass",result}});if(!result)++failures;}
RECT rect(){RECT r{};GetWindowRect(g_hwnd,&r);return r;}
int width(RECT r){return r.right-r.left;}
int main(){
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
 WNDCLASSW cls{};cls.lpfnWndProc=WindowProc;cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"YMCCEditorWidthVerification";RegisterClassW(&cls);
 g_hwnd=CreateWindowExW(0,cls.lpszClassName,L"YMCC isolated editor width check",WS_POPUP,100,100,580,780,nullptr,nullptr,cls.hInstance,nullptr);
 registerCommands();
 RECT area{};ymcc::windowlayout::safeMonitorArea(MonitorFromWindow(g_hwnd,MONITOR_DEFAULTTONEAREST),area);
 auto request=[&](const char* owner,bool enabled,double scale=2.0){
  json args={{"owner",owner},{"enabled",enabled},{"scale",scale}};
  if(enabled){args["powerScope"]=json::array({1,0,0});args["powerPublicationRevision"]=publication;}
  return commands.at("window.controllerEditorWidth")(args);
 };
 auto& endpoint=commands.at("window.controllerEditorWidth");
 check(!endpoint({{"owner","old"},{"enabled",true}}).value("ok",true)&&!g_controllerEditorWidth.active(),"missing proof never acquires geometry");
 check(!endpoint({{"owner","old"},{"enabled",true},{"powerScope",{1,0,0}},{"powerPublicationRevision",4}}).value("ok",true)&&!g_controllerEditorWidth.active(),"late proof never acquires geometry");
 g_exitRequested=true;
 check(!request("old",true).value("ok",true)&&!g_controllerEditorWidth.active(),"exit denies fresh acquisition");
 g_exitRequested=false;
 g_gameOverlaySurface=g_hwnd;g_gameOverlaySurfaceAttached=true;revokeOnDisplay=true;
 check(!request("reentrant",true).value("ok",true)&&!g_controllerEditorWidth.active(),"publication retirement during overlay layout unwinds ownership");
 g_gameOverlaySurfaceAttached=false;g_gameOverlaySurface=nullptr;
 for(bool left:{false,true}){
  ymcc::screenpads::summonWindowOnLeft.store(left);
  for(const int pixels:{1200,1128,800,752}){
   int screenWidth=pixels>800?1920:1280;
   RECT dock{},screen{0,0,screenWidth,pixels};
   int expected=pixels==1200?892:pixels==1128?839:pixels==800?595:559;
   check(ymcc::windowlayout::dockRect(screen,580,780,left,controllerEditorScaledWidth,dock)&&
     width(dock)==expected&&dock.bottom==pixels&&(left?dock.left==0:dock.right==screenWidth),
     "16:10 physical work area honors side and taskbar without a second DPI conversion");
  }
  dockLeft=left;check(applyFullHeightLayout(),"normal full-height layout applies");const RECT before=rect();
  // Reproduce Windows retaining the zoomed state when a summon re-docks the HWND.
  ShowWindow(g_hwnd,SW_MAXIMIZE);
  check(IsZoomed(g_hwnd)!=FALSE,"real popup retains maximized state");
  const RECT zoomedDock=rect();
  check(EqualRect(&before,&zoomedDock),"maximize itself preserves full-height edge placement");
  check(applyFullHeightLayout(),"re-dock after maximization");
  RECT client{};GetClientRect(g_hwnd,&client);
  POINT origin{};ClientToScreen(g_hwnd,&origin);
  check(width(client)==width(before)&&origin.x==before.left&&origin.y==before.top,
        "WebView client stays inside the dock after maximize and summon");
  for(const double scale:{1.82,2.0}){
   const auto opened=request("zoomed-editor",true,scale);
   const auto expanded=rect();
   GetClientRect(g_hwnd,&client);
   check(opened.value("ok",false)&&width(expanded)==ymcc::editorwidth::scaledWidth(width(before),width(area),scale)
     &&width(client)==width(expanded)&&(left?expanded.left==before.left:expanded.right==before.right),
     "zoomed dock expands inward and client follows");
   check(request("zoomed-editor",false).value("ok",false)&&ymcc::windowlayout::sameRect(before,rect()),
     "zoomed dock returns to original width");
  }
  for(const RECT proposed:{RECT{1081,0,1920,1128},RECT{0,0,839,1128},RECT{-892,0,0,1200},RECT{685,0,1280,800}}){
   NCCALCSIZE_PARAMS calc{};calc.rgrc[0]=proposed;
   SendMessageW(g_hwnd,WM_NCCALCSIZE,TRUE,reinterpret_cast<LPARAM>(&calc));
   check(EqualRect(&calc.rgrc[0],&proposed),"16:10 client uses physical proposed dock rectangle");
  }
  ShowWindow(g_hwnd,SW_RESTORE);
  applyFullHeightLayout();
  POINT edge{left?before.right-1:before.left+1,before.top+20};
  check(SendMessageW(g_hwnd,WM_NCHITTEST,0,MAKELPARAM(edge.x,edge.y))==HTCLIENT,"normal docked window rejects edge resizing");
  placementReads=0;
  check(SendMessageW(g_hwnd,WM_NCLBUTTONDOWN,HTCAPTION,0)==0&&placementReads==0,"fixed dock ignores caption clicks without settings");
  auto receipt=request("editor-a",true);const RECT wide=rect();
  check(receipt.value("ok",false),"production IPC enters editor session");
  check(width(wide)==std::min(width(before)*2,static_cast<int>(area.right-area.left)),"real HWND doubles width or clamps to work area");
  check(wide.top==before.top&&wide.bottom==before.bottom,"expansion preserves full height");
  check(left?wide.left==before.left:wide.right==before.right,"expansion preserves docked outer edge");
  check((GetWindowLongPtrW(g_hwnd,GWL_STYLE)&WS_THICKFRAME)!=0,"editor adds a real native resize frame");
  edge={left?wide.right-1:wide.left+1,wide.top+20};
  placementReads=0;
  check(SendMessageW(g_hwnd,WM_NCHITTEST,0,MAKELPARAM((wide.left+wide.right)/2,edge.y))==HTCLIENT&&placementReads==0,"interior hit skips settings");
  placementReads=0;
  check(SendMessageW(g_hwnd,WM_NCHITTEST,0,MAKELPARAM(edge.x,edge.y))==(left?HTRIGHT:HTLEFT),"inner edge reports native resize hit");
  check(placementReads==1,"inner edge reads placement once");
  placementReads=0;
  check(SendMessageW(g_hwnd,WM_NCHITTEST,0,MAKELPARAM(left?wide.left+1:wide.right-1,edge.y))==HTCLIENT&&placementReads==1,"outer edge reads once and rejects resize");
  placementReads=0;
  check(SendMessageW(g_hwnd,WM_NCLBUTTONDOWN,HTCAPTION,0)==0&&placementReads==0,"editor ignores caption clicks without settings");
  check(!request("another-editor",false).value("ok",false),"other editor cannot end owned session");
  check(!request("another-editor",true).value("ok",false),"other editor cannot replace owned session");
  RECT proposed=wide;if(left)proposed.right=proposed.left+width(before)/2;else proposed.left=proposed.right-width(before)/2;
  SendMessageW(g_hwnd,WM_SIZING,left?WMSZ_RIGHT:WMSZ_LEFT,reinterpret_cast<LPARAM>(&proposed));
  check(width(proposed)==width(before),"native sizing prevents shrinking below original width");
  if(left)proposed.right=proposed.left+width(before)*3;else proposed.left=proposed.right-width(before)*3;
  SendMessageW(g_hwnd,WM_SIZING,left?WMSZ_RIGHT:WMSZ_LEFT,reinterpret_cast<LPARAM>(&proposed));
  check(width(proposed)==std::min(width(before)*2,static_cast<int>(area.right-area.left)),"native sizing caps width at twice original");
  const int mid=std::min(static_cast<int>(std::lround(width(before)*1.5)),static_cast<int>(area.right-area.left));
  if(left)proposed.right=proposed.left+mid;else proposed.left=proposed.right-mid;
  SendMessageW(g_hwnd,WM_SIZING,left?WMSZ_RIGHT:WMSZ_LEFT,reinterpret_cast<LPARAM>(&proposed));
  SetWindowPos(g_hwnd,nullptr,proposed.left,proposed.top,width(proposed),proposed.bottom-proposed.top,SWP_NOZORDER|SWP_NOACTIVATE);
  applyFullHeightLayout();check(width(rect())==mid,"display or summon reflow preserves dragged width");
  check(request("editor-a",true,1).value("ok",false)&&width(rect())==width(before),"original-width control resizes real HWND");
  request("editor-a",true,2);++publication;check(request("editor-a",false).value("ok",false),"exact owner can restore geometry after publication retirement");
  check(ymcc::windowlayout::sameRect(before,rect()),"closing restores exact normal docked rectangle");
  check((GetWindowLongPtrW(g_hwnd,GWL_STYLE)&WS_THICKFRAME)==0,"closing removes only temporary resize frame");
 }
 g_fullHeight=false;dockLeft=false;SetWindowLongPtrW(g_hwnd,GWL_STYLE,WS_POPUP|WS_THICKFRAME);SetWindowPos(g_hwnd,nullptr,area.left+20,area.top+20,580,600,SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
 const RECT ordinary=rect();request("ordinary",true);check(width(rect())==std::min(1160,static_cast<int>(area.right-area.left)),"ordinary main window supports same two-times width");request("ordinary",false);
 check(ymcc::windowlayout::sameRect(ordinary,rect()),"ordinary window restores exact position and size");check((GetWindowLongPtrW(g_hwnd,GWL_STYLE)&WS_THICKFRAME)!=0,"preexisting resize frame remains intact");
 request("restore",true,1.5);const RECT custom=rect();
 SetWindowPos(g_hwnd,nullptr,ordinary.left,ordinary.top,width(ordinary),ordinary.bottom-ordinary.top,SWP_NOZORDER|SWP_NOACTIVATE);
 check(applyControllerEditorWidth()&&ymcc::windowlayout::sameRect(custom,rect()),"ordinary reflow recovers the custom scale after the HWND shrinks");
 ShowWindow(g_hwnd,SW_SHOWMINNOACTIVE);check(IsIconic(g_hwnd)&&applyControllerEditorWidth()&&g_controllerEditorWidth.restorePending,"iconic reflow defers without using minimized bounds");
 ShowWindow(g_hwnd,SW_RESTORE);check(applyControllerEditorWidth()&&ymcc::windowlayout::sameRect(custom,rect()),"restore applies the previous custom scale without compounding");
 ShowWindow(g_hwnd,SW_SHOWMINNOACTIVE);check(request("restore",false).value("ok",false)&&IsIconic(g_hwnd),"closing an iconic editor updates normal placement without restoring the window");
 ShowWindow(g_hwnd,SW_RESTORE);check(ymcc::windowlayout::sameRect(ordinary,rect()),"iconic close restores unexpanded bounds on next show");
 request("dpi",true,1.5);dockLeft=true;const RECT suggested{area.left+20,area.top+20,area.left+620,area.top+620};const auto dpi=GetDpiForWindow(g_hwnd);
 check(applyControllerEditorWidth(nullptr,&suggested,dpi*3/2)&&width(rect())==std::min(1305,static_cast<int>(area.right-area.left)),"DPI change scales the normal baseline instead of adopting a narrow suggested width");
 request("dpi",false);check(width(rect())==std::min(870,static_cast<int>(area.right-area.left)),"DPI close restores the DPI-adjusted normal width");
 SetWindowPos(g_hwnd,nullptr,ordinary.left,ordinary.top,width(ordinary),ordinary.bottom-ordinary.top,SWP_NOZORDER|SWP_NOACTIVATE);
 ShowWindow(g_hwnd,SW_MAXIMIZE);const RECT maximized=rect();
 check(IsZoomed(g_hwnd)&&request("max",true).value("ok",false)&&ymcc::windowlayout::sameRect(maximized,rect()),"opening the editor on a maximized window leaves it maximized");
 ShowWindow(g_hwnd,SW_RESTORE);
 check(applyControllerEditorWidth()&&width(rect())==std::min(1160,static_cast<int>(area.right-area.left)),"restoring maximized editor computes width from the normal rectangle");
 ShowWindow(g_hwnd,SW_MAXIMIZE);
 check(request("max",false).value("ok",false)&&IsZoomed(g_hwnd),"closing the editor does not unmaximize the main window");
 ShowWindow(g_hwnd,SW_RESTORE);check(ymcc::windowlayout::sameRect(ordinary,rect()),"closing while maximized restores the original normal placement");
 check(ymcc::editorwidth::scaledWidth(700,800,2)==800,"narrow portrait work area is never exceeded");
 check(ymcc::editorwidth::scaledWidth(580,1920,NAN)==580,"invalid scale falls back safely");
 DestroyWindow(g_hwnd);std::cout<<json({{"failures",failures},{"checks",checks},{"workArea",{area.left,area.top,area.right,area.bottom}},{"scope","production IPC, layout and window message handlers extracted verbatim; real hidden Win32 HWND; no installed YMCC or device changes"}}).dump(2);return failures?1:0;
}
`;
fs.writeFileSync(out+'/native-window-fixture.cpp',generated);

// Compile only an isolated hidden-window fixture; never start the installed app.
const recipe=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',{boundInheritedPath:true})+
  'cl /nologo /std:c++20 /utf-8 /EHsc /MT native-window-fixture.cpp /Fe:native-window-fixture.exe /link user32.lib shell32.lib\r\nexit /b %errorlevel%\r\n';
const recipePath=path.join(out,'run-native-check.cmd');
fs.writeFileSync(recipePath,recipe);
const offline=process.env.YMCC_OFFLINE_CL;
const options={cwd:out,encoding:'utf8',windowsHide:true,timeout:60000};
const compiled=offline?spawnSync(offline,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','native-window-fixture.cpp','/Fe:native-window-fixture.exe','/link','user32.lib','shell32.lib'],options):
  spawnSync('cmd.exe',['/d','/c',recipePath],options);
const log=(compiled.stdout||'')+(compiled.stderr||'');
fs.writeFileSync(path.join(out,'native-compile.log'),log);
if(compiled.error)throw compiled.error;
if(compiled.status!==0)throw Error(log.slice(0,1400));
if(compileOnly){console.log('Native width fixture compiled. Window cases not run.');return;}
const run=spawnSync(path.join(out,'native-window-fixture.exe'),[],options);
fs.writeFileSync(path.join(out,'native-check.log'),run.stderr||'');
if(run.error)throw run.error;
fs.writeFileSync(path.join(out,'native-window-results.json'),run.stdout||'');
if(run.status!==0)throw Error('Window checks failed '+run.status+' '+(run.stderr||run.stdout||'').slice(0,640));
const report=JSON.parse(fs.readFileSync(path.join(out,'native-window-results.json'),'utf8'));
console.log(JSON.stringify({passed:report.checks.filter(check=>check.pass).length,failures:report.failures,report:retained?path.join(out,'native-window-results.json'):null}));
if(report.failures)process.exitCode=1;
});
