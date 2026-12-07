#pragma once
#include <string_view>
namespace ymcc::mousePolicy {
// Compare exact concatenated path components without allocating their joined value.
inline bool exactForegroundPath(std::wstring_view image,std::wstring_view root,std::wstring_view suffix) noexcept {
 return image.size()>=root.size()&&image.size()-root.size()==suffix.size()&&
  image.ends_with(suffix)&&image.starts_with(root);
}
inline bool startMenuPointerSurface(std::wstring_view image,bool windowsShell,
 std::wstring_view programFiles={},std::wstring_view programFilesX86={}) {
 if(windowsShell&&image.ends_with(L"\\startmenuexperiencehost.exe"))return true;
 const auto installedIn=[&](std::wstring_view root){
  return !root.empty()&&(exactForegroundPath(image,root,L"\\stardock\\start11\\start11_64.exe")||
   exactForegroundPath(image,root,L"\\stardock\\start11\\start11.exe"));
 };
 return installedIn(programFiles)||installedIn(programFilesX86);
}
// Inputs are the observed lower-case complete executable path and Windows root.
// Explorer owns desktop interaction surfaces beyond the main desktop HWND: tray
// overflow, Start hosts and XAML popup class names vary with Windows releases.
enum class DesktopSurface { Other, Explorer, Shell };
inline DesktopSurface classifyDesktopSurface(std::wstring_view image,std::wstring_view windows) {
 if(windows.empty()||image.empty())return DesktopSurface::Other;
 if(exactForegroundPath(image,windows,L"\\explorer.exe"))return DesktopSurface::Explorer;
 const bool shell=exactForegroundPath(image,windows,L"\\systemapps\\microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy\\startmenuexperiencehost.exe")||
  exactForegroundPath(image,windows,L"\\systemapps\\microsoftwindows.client.cbs_cw5n1h2txyewy\\searchhost.exe")||
  exactForegroundPath(image,windows,L"\\systemapps\\microsoft.windows.shellexperiencehost_cw5n1h2txyewy\\shellexperiencehost.exe");
 return shell?DesktopSurface::Shell:DesktopSurface::Other;
}
inline bool desktopSurface(std::wstring_view image,std::wstring_view windows,std::wstring_view) {
 return classifyDesktopSurface(image,windows)!=DesktopSurface::Other;
}
}
