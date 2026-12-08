#include "../native/rtss_task_migration.h"
#include <cstdio>
#include <string>
using namespace ymcc::boottask;
int wmain(int argc,wchar_t** argv){
    if(argc!=3)return 2;
    unsigned checks=0,failures=0;
    const auto check=[&](const char* label,bool pass){++checks;if(!pass){++failures;std::fprintf(stderr,"FAIL %s\n",label);}};
    using M=RtssMigration;using D=RtssDefinition;
    const auto shape=[](D d=D::Legacy,TASK_LOGON_TYPE l=TASK_LOGON_GROUP,TASK_RUNLEVEL_TYPE level=TASK_RUNLEVEL_HIGHEST,
        std::wstring_view group=kRtssLegacyGroup,std::wstring_view delay=L"PT12S",std::wstring_view user={},
        VARIANT_BOOL wake=VARIANT_FALSE,VARIANT_BOOL start=VARIANT_FALSE){
        return rtssLegacyMigrationShape(d,l,level,group,delay,user,wake,start);
    };
    check("archived trigger and group",shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,argv[1],argv[2]));
    check("legacy baseline",shape());
    check("missing target",!shape(D::Missing));
    check("foreign target",!shape(D::Foreign));
    check("already converted",!shape(D::Coordinated));
    check("password login rejected",!shape(D::Legacy,TASK_LOGON_PASSWORD));
    check("different run level rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_LUA));
    check("different account rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,L"S-1-5-32-544"));
    check("different delay rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,kRtssLegacyGroup,L"PT8S"));
    check("specific login user rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,kRtssLegacyGroup,L"PT12S",L"other"));
    check("wake to run rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,kRtssLegacyGroup,L"PT12S",{},VARIANT_TRUE));
    check("start later rejected",!shape(D::Legacy,TASK_LOGON_GROUP,TASK_RUNLEVEL_HIGHEST,kRtssLegacyGroup,L"PT12S",{},VARIANT_FALSE,VARIANT_TRUE));
    for(int scenario=0;scenario<6;++scenario){
        std::string calls;
        bool enabled=scenario!=5;
        bool savedEnabled=false;
        bool permit=scenario!=0;
        const auto result=commitRtssMigration([&]{calls+='P';return permit;},[&]{calls+='D';if(scenario==2)permit=false;return scenario!=1;},
            [&]{calls+='U';if(scenario==4)permit=false;savedEnabled=enabled;return scenario!=3;},[&]{calls+='C';return scenario!=4;});
        switch(scenario){
        case 0:check("revoked before final read",result==M::Retired&&calls=="P");break;
        case 1:check("simultaneous definition edit",result==M::Changed&&calls=="PD");break;
        case 2:check("revoked during final exact read",result==M::Retired&&calls=="PDP");break;
        case 3:check("failed update has no fallback",result==M::UpdateFailed&&calls=="PDPU");break;
        case 4:check("committed receipt survives revoke and uncertain readback",result==M::CommittedUnconfirmed&&calls=="PDPUC"&&savedEnabled);break;
        case 5:check("disabled template is not enabled",result==M::Committed&&calls=="PDPUC"&&!savedEnabled);break;
        }
    }
    bool current=true;unsigned writes=0;
    const auto apply=[&]{return commitRtssMigration([&]{return current;},[]{return true;},[&]{++writes;current=false;return true;},[]{return true;});};
    const auto first=apply();const auto second=apply();
    check("first receipt survives, second folder refuses original revoked grant",first==M::Committed&&second==M::Retired&&writes==1);
    std::printf("RTSS_TASK_MIGRATION: %u checks, %u failures\n",checks,failures);
    return failures?1:0;
}
