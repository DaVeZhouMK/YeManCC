// Shared initializer entries for the YMCC detector and custom library.
// Included inside an array; keep one canonical list.
L"csrss", L"winlogon", L"lsass", L"services", L"smss", L"system", L"idle",
    L"dwm", L"explorer", L"msedge", L"chrome", L"firefox", L"brave", L"opera",
    L"msedgewebview2", L"searchhost", L"fontdrvhost", L"sihost", L"taskhostw",
    L"audiodg", L"nvcontainer", L"nvdisplay", L"nvdisplaycontainer", L"rundll32",
    L"dsx", L"dsx.steam", L"dsx.engine.tray.windows", // Exact DSX utility processes, not games.
    L"360tray", // Background tray, never a game target.
    L"gpdkeyboardtools", L"gpd.keyboardsrv", L"gpdtool", L"gpdtoolservice", // Exact Win5 utility names.
    L"红果短剧", L"红果免费短剧", L"hongguo", L"hongguoduanju", L"hongguo-desktop", L"hongguo-player", // Exact short-drama player names.
    L"igcc", L"igcctray", // Intel Graphics Command Center UI and tray.
    L"conhost", L"systemsettings", L"shellhost", L"startmenuexperiencehost",
    L"runtimebroker", L"applicationframehost", L"peopleexperiencehost", L"lockapp", L"svchost",
    L"powershell", L"pwsh", L"yemancc", L"yemantdpctl", L"rtss", L"rtsshooksloader*",
    L"hwinfo64", L"gameviewer", L"losslessscaling", L"magpie", L"gameoverlayui", L"gamebar",
    L"gamebarftserver", L"gamebarpresencewriter", L"xboxgamebarwidgets", L"openspeedy",
    L"java", L"javaw", L"javaws", L"python", L"pythonw", L"node", L"nodejs", L"dotnet",
    L"jcef_helper", L"cef_subprocess", L"unrealcefsubprocess", L"crashpad_handler",
    L"unitycrashhandler*", L"crashreportclient", L"werfault", L"werfaultsecure", L"wermgr",
    L"uuremote", L"uuremotefe", L"uur", L"neteaseuu", L"sunloginclient", L"teamviewer",
    L"anydesk", L"todesk", L"steam", L"steam++", L"steamwebhelper", L"qq", L"chatgpt", L"discord",
    L"slack", L"teams", L"rtkauduservice64",
    L"vmware-vmx", L"virtualboxvm", L"qemu-system-*",
    L"vmmem", L"vmmemwsl", L"wslhost", L"vmcompute",

#include "game_library_blacklist_entries.h"
