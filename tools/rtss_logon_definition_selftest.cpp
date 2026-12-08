#include "../native/boot_task_presence.h"
#include "../native/rtss_logon_request.h"
#include <cstdio>
#include <string>
using namespace ymcc::boottask;
int wmain(int argc,wchar_t** argv){
    unsigned checks=0,failures=0;
    const auto check=[&](const char* label,bool result){
        ++checks;if(!result){++failures;std::fprintf(stderr,"FAIL %s\n",label);}
    };
    using D=RtssDefinition;
    const auto classify=[](std::wstring_view path,std::wstring_view args={},std::wstring_view cwd={},
        LONG actions=1,LONG triggers=1,TASK_ACTION_TYPE action=TASK_ACTION_EXEC,TASK_TRIGGER_TYPE2 trigger=TASK_TRIGGER_LOGON){
        return classifyRtssDefinition(actions,triggers,action,trigger,path,args,cwd);
    };
    if(argc!=4)return 2;
    check("archived XML exact action",classify(argv[1])==D::Legacy);
    check("shipped XML exact coordinated action",classify(argv[2],argv[3])==D::Coordinated);
    namespace logon=ymcc::rtsslogon;
    constexpr logon::Request request{{10000,50000000},1};
    check("immediate awake receipt",logon::current(request,{10001,50010000},0));
    check("inbound duration boundary",logon::current(request,{25000,200000000},9999));
    check("expired request",!logon::current(request,{25001,200010000},0));
    check("backwards tick",!logon::current(request,{9999,50000000},0));
    check("backwards awake clock",!logon::current(request,{10000,49999999},0));
    check("missing origin time",!logon::current({{10000,0},1},{10000,50000000},0));
    check("missing sender",!logon::current({{10000,50000000},0},{10000,50000000},0));
    check("unknown wire format",!logon::current({{10000,50000000},1,2},{10000,50000000},0));
    check("sleep gap prior to sleep notification",!logon::current(request,{13000,55000000},0));
    check("same millisecond suspend or commit",!logon::current(request,{10001,50010000},10000));
    check("new ready boundary must not revive old ingress",!logon::current(request,{10400,54000000},10200));
    check("legacy insensitive Windows path",classify(L"c:\\program files (x86)\\rivatuner statistics server\\rtss.exe")==D::Legacy);
    check("legacy extra argument",classify(kLegacyRtssImage,L"/foo")==D::Foreign);
    check("legacy alternate image",classify(L"D:\\custom\\RTSS.exe")==D::Foreign);
    check("legacy trailing command",classify(std::wstring(kLegacyRtssImage)+L" & calc.exe")==D::Foreign);
    check("legacy appended NUL",classify(std::wstring(kLegacyRtssImage)+std::wstring(1,L'\0'))==D::Foreign);
    check("legacy changed cwd",classify(kLegacyRtssImage,{},L"C:\\other")==D::Foreign);
    check("extra action",classify(kLegacyRtssImage,{},{},2)==D::Foreign);
    check("extra trigger",classify(kLegacyRtssImage,{},{},1,2)==D::Foreign);
    check("non-logon trigger",classify(kLegacyRtssImage,{},{},1,1,TASK_ACTION_EXEC,TASK_TRIGGER_BOOT)==D::Foreign);
    check("non-exec action",classify(kLegacyRtssImage,{},{},1,1,TASK_ACTION_COM_HANDLER)==D::Foreign);
    check("coordinated action",classify(kRtssOwnerImage,kRtssOwnerArguments)==D::Coordinated);
    check("generic minimized is not RTSS",classify(kRtssOwnerImage,L"--minimized")==D::Foreign);
    check("wrong executable not coordinated",classify(kLegacyRtssImage,kRtssOwnerArguments)==D::Foreign);
    check("coordinated extra flag",classify(kRtssOwnerImage,L"--rtss-logon --minimized")==D::Foreign);
    check("enabled legacy",RtssTaskObservation{D::Legacy,true}.wanted());
    check("disabled legacy",!RtssTaskObservation{D::Legacy,false}.wanted());
    check("disabled coordinated",!RtssTaskObservation{D::Coordinated,false}.wanted());
    check("foreign not a boot grant",!RtssTaskObservation{D::Foreign,true}.wanted());
    check("unknown is not absence or grant",!RtssTaskObservation{}.wanted()&&RtssTaskObservation{}.definition!=D::Missing);
    check("scheduler path absent",rtssSchedulerMissing(HRESULT_FROM_WIN32(ERROR_PATH_NOT_FOUND)));
    check("scheduler task absent",rtssSchedulerMissing(HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)));
    check("scheduler access denied is not absent",!rtssSchedulerMissing(E_ACCESSDENIED));
    check("scheduler unavailable is not absent",!rtssSchedulerMissing(HRESULT_FROM_WIN32(RPC_S_SERVER_UNAVAILABLE)));
    std::printf("RTSS_LOGON_DEFINITION: %u checks, %u failures\n",checks,failures);
    return failures?1:0;
}
