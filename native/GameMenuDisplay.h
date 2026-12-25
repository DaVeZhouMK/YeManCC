#pragma once
namespace gameMenuDisplay {
static std::mutex serial;
static json request(const json& a){
    std::unique_lock<std::mutex> lock(serial,std::try_to_lock);
    if(!lock.owns_lock()||!a.contains("powerScope")||!a.contains("powerPublicationRevision"))return nullptr;
    const PowerPolicyWriteScope permit(a);
    const auto doc=a.value("menuDocument",0ULL);
    const auto check=[&]{
        if(!doc||doc!=g_webviewGeneration.load()||!permit.publicationCurrent()||
           g_exitRequested.load()||GetSystemMetrics(SM_CMONITORS)!=1||GetSystemMetrics(SM_REMOTESESSION))
            throw std::runtime_error("DISPLAY_CONTEXT_CHANGED");
    };
    check();
    std::wstring device;
    DEVMODEW current{};
    const auto modes=enumerateCurrentDisplayModes(&device,&current,check);
    const auto identity=[&](){
        check();
        DISPLAY_DEVICEW monitor{};monitor.cb=sizeof(monitor);
        if(!EnumDisplayDevicesW(device.c_str(),0,&monitor,EDD_GET_DEVICE_INTERFACE_NAME)||
           !(monitor.StateFlags&DISPLAY_DEVICE_ACTIVE)||!monitor.DeviceID[0])throw std::runtime_error("DISPLAY_UNKNOWN");
        const auto key=W2U(monitor.DeviceID);
        monitor={};monitor.cb=sizeof(monitor);
        if(EnumDisplayDevicesW(device.c_str(),1,&monitor,EDD_GET_DEVICE_INTERFACE_NAME))throw std::runtime_error("DISPLAY_AMBIGUOUS");
        return key;
    };
    if(device.empty()||modes.empty()||current.dmDisplayOrientation>3||!(current.dmFields&DM_DISPLAYORIENTATION))return nullptr;
    const auto key=identity();
    const auto id=[](const DEVMODEW& m){return displayModeId(m.dmPelsWidth,m.dmPelsHeight,m.dmDisplayFrequency,m.dmDisplayOrientation);};
    const auto before=id(current);
    const auto orientation=current.dmDisplayOrientation;
    json options=json::array();
    auto target=a.value("target",std::string{});
    bool base=false,found=false;
    DEVMODEW next=current;
    for(const auto& mode:modes){
        if(mode.orientation!=int(orientation)||mode.refresh<=1||!sameDisplayDirection(mode.width,mode.height,current.dmPelsWidth,current.dmPelsHeight))continue;
        options.push_back({{"id",mode.id},{"size",std::to_string(mode.width)+" × "+std::to_string(mode.height)},{"hz",mode.refresh}});
        if(mode.id==before)base=true;
        if(mode.id==target){
            found=true;
            next.dmPelsWidth=mode.width;next.dmPelsHeight=mode.height;next.dmDisplayFrequency=mode.refresh;
        }
    }
    if(!base)return nullptr;
    const auto unchanged=[&](const std::string& expected){
        check();std::wstring live;DEVMODEW actual{};
        return currentDisplayDevice(live,actual,check)&&live==device&&identity()==key&&
            (actual.dmFields&DM_DISPLAYORIENTATION)&&id(actual)==expected;
    };
    if(!unchanged(before))return nullptr;
    // Explicit Y action only. Neither a profile nor a resolution edit may rotate.
    const bool rotate=a.contains("rotateTo");
    if(rotate){
        const auto& angle=a.at("rotateTo");
        if(!target.empty()||!angle.is_number_unsigned()||angle.get<unsigned long long>()>3||
           a.value("expected",std::string{})!=before||a.value("key",std::string{})!=key||
           current.dmPelsWidth==current.dmPelsHeight)return nullptr;
        const DWORD requested=angle.get<DWORD>();
        if(orientation==requested)return {{"ok",true},{"current",before}};
        if((orientation^requested)&1u)std::swap(next.dmPelsWidth,next.dmPelsHeight);
        next.dmDisplayOrientation=requested;
        target=id(next);
        found=true;
    }else if(target.empty()){
        return {{"key",key},{"angle",orientation},{"current",before},{"options",options},
                {"canRotate",current.dmPelsWidth!=current.dmPelsHeight}};
    }
    if(!found||a.value("expected",std::string{})!=before||a.value("key",std::string{})!=key)return nullptr;
    if(target!=before){
        const auto expires=a.value("expires",0ULL);
        const auto valid=[&]{const auto now=ymcc::desktophud::wallNow();return expires>now&&expires<=now+5000;};
        HardwareWriteLease lease("game.menuDisplay");
        next.dmFields=DM_PELSWIDTH|DM_PELSHEIGHT|DM_DISPLAYFREQUENCY;
        if(rotate)next.dmFields|=DM_DISPLAYORIENTATION;
        if(!valid()||ChangeDisplaySettingsExW(device.c_str(),&next,nullptr,CDS_TEST,nullptr)!=DISP_CHANGE_SUCCESSFUL||
           !unchanged(before)||!valid()||id(next)!=target)return nullptr;
        check();
        // Session only. Profile changes never send orientation or persist a registry mode.
        if(ChangeDisplaySettingsExW(device.c_str(),&next,nullptr,0,nullptr)!=DISP_CHANGE_SUCCESSFUL)return nullptr;
    }
    return {{"ok",unchanged(target)},{"current",target}};
}
}
