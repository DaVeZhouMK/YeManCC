param([Parameter(Mandatory)][string]$OutputRoot,[string]$SourceFile="$PSScriptRoot/../native/main.cpp")
$ErrorActionPreference='Stop'
$native=Split-Path (Resolve-Path -LiteralPath $SourceFile).Path
$repo=Split-Path $PSScriptRoot
$source=Get-Content -LiteralPath $SourceFile -Raw
function Get-ReturnSegment([string]$first,[string]$end){
    $i=$source.IndexOf($first)
    $j=$source.IndexOf($end,$i)
    if($i -lt 0 -or $j -le $i){throw "Missing return gate $first"}
    $source.Substring($i,$j-$i)
}
$proof=Get-ReturnSegment 'ymcc::sleeppower::SharedPowerV1 ownedSdReturnPower;' '// Do not widen the global sweep'
$fallback=Get-ReturnSegment 'bool cliFallbackAllOk = true;' 'if (!exactPreTargetReturn && journal.cloakChanged'
$settle=Get-ReturnSegment 'const bool ownedSdReturnCurrent=ownedSdReturnScopeCurrent();' 'json restoreResultRow ='
$cpp=@'
#include "ps_endpoint_ownership.h"
#include <functional>
#include <iostream>
#include <vector>
namespace ymcc::sleeppower {struct SharedPowerV1{};}
ymcc::psEndpointOwnership::State g_psEndpointOwnership;
struct Lock {bool ownedByCurrentThread(){return true;}}g_inputHostMx;
struct Journal {std::string transactionId="journal";bool applicationAdded=false,cloakChanged=false;std::vector<std::wstring> hiddenByUs{L"A",L"B"};} g_hidHideVisibilityJournal;
std::atomic<int> g_inputHostVirtualIntentRevision{1},g_inputHostVirtualIntentWriters{0};
std::atomic<bool> g_wakeHoldPhysicalUnhide{false};
std::string g_inputHostRunId="run",g_inputHostHostInstanceId="host";
unsigned g_inputHostEpoch=1;
bool g_inputHostProcess=false,g_inputHostPrimaryThread=false,g_inputHostActive=false;
int mode,writes;
bool inputHostNeptuneJournalLocked(){return mode!=4;}
bool inputHostPipeRetirementProvenLocked(){return mode!=5;}
bool psRetiredReturnProvenLocked(){return mode!=1;}
bool captureSharedPowerLifecycle(auto&){return mode!=6;}
bool sharedPowerLifecycleCurrent(auto&){return mode!=7;}
bool inputHostTargetReturnSdRestorePendingLocked(){return false;}
bool inputHostTargetReturnSdRestoreAbsenceLocked(auto&){return false;}
bool inputHostRuntimeMsiReturnProofCurrentLocked(){return false;}
bool inputHostTargetReturnAfterPhysicalRestoreLocked(int,bool,const std::vector<std::wstring>&,std::function<bool()> check){
    if(mode==9)g_inputHostVirtualIntentRevision++;
    return mode!=10 && (!check || check());
}
// Only the two synthetic targets may reach the fallback. No device I/O.
bool validCommands=true;
bool msiNativeForegroundVisibility(const std::wstring&,bool){validCommands=false;return false;}
bool hidHideRun(const std::wstring& command){
    const auto expected=writes%2 ? L"--dev-unhide \"B\"" : L"--dev-unhide \"A\"";
    validCommands &= command==expected;
    ++writes;
    if(mode==13)++g_inputHostVirtualIntentRevision;
    return true;
}
bool restore(){
    auto& journal=g_hidHideVisibilityJournal;
    const bool quarantineLog=true,xinputPlaneAbsent=false,msiSdFenceRequired=false,msiSdOwnedEndpointAbsent=false,msiOwnedOffEndpointAbsent=false;
    const std::function<bool()>* exactPreTargetReturn=nullptr;
    PROOF_BLOCK
    const bool hostAlive=false;
    FALLBACK_BLOCK
    } // end host-offline branch before cloak/application handling
    if(mode==3)g_psEndpointOwnership.clear();
    const bool ownedTargetsReturned=mode!=8,msiOwnedReturn=false,ownedApplicationsReturned=true;
    int restoreAfter=0;bool restoreReadback=true;
    SETTLE_BLOCK
    return restored;
}
int main(){
    int failed=0;
    for(mode=0;mode<14;++mode){
        writes=0;g_inputHostActive=mode==11;g_wakeHoldPhysicalUnhide=mode==12;
        g_psEndpointOwnership.hello({}, {mode==2?"other":"host","run","target","dualsense-edge",1});
        g_psEndpointOwnership.captureRetirement(true);
        bool result=restore();
        bool noReplay=mode==1||mode==2||mode==5||mode==6||mode==7||mode==11||mode==12;
        const int expected=noReplay?0:mode==13?1:2;
        bool pass=result==(mode==0)&&validCommands&&writes==expected;
        std::cout<<mode<<" settled="<<result<<" fallback="<<writes<<" "<<(pass?"PASS":"FAIL")<<"\n";
        failed+=!pass;
    }
    // A repeated quarantine observation must leave the same owner able to settle.
    mode=1;writes=0;
    bool pending=true;
    for(int i=0;i<281;++i)if(restore())pending=false;
    const int replayed=writes;
    mode=0;
    const bool settled=restore();
    const bool pass=pending&&replayed==0&&settled&&writes==2&&validCommands;
    std::cout<<"retries=281 pendingRequests="<<replayed<<" confirmedRequests="<<(writes-replayed)
             <<" "<<(pass?"PASS":"FAIL")<<"\n";
    return failed+!pass;
}
'@
New-Item -ItemType Directory -Path $OutputRoot|Out-Null
$cpp.Replace('PROOF_BLOCK',$proof).Replace('FALLBACK_BLOCK',$fallback).Replace('SETTLE_BLOCK',$settle)|Set-Content "$OutputRoot/gate.cpp" -Encoding utf8
Get-FileHash $SourceFile|Select-Object -ExpandProperty Hash|Set-Content "$OutputRoot/sha.txt"
Push-Location $OutputRoot
try {
    & cmd.exe /d /c "call ""C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"" >nul && cl /nologo /std:c++20 /EHsc /utf-8 /I ""$native"" /I ""$repo/deps/json"" gate.cpp"
    if($LASTEXITCODE){throw 'Gate build failed'}
    & .\gate.exe | Tee-Object -FilePath results.txt
    if($LASTEXITCODE){throw "Failed $LASTEXITCODE gate checks"}
}finally{
    try{
        foreach($file in 'gate.exe','gate.obj'){
            if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file}
        }
    }finally{Pop-Location}
}
