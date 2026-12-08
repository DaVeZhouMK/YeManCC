param([string]$ToolRoot='G:\YeManCC-Work\Temp\SleepSdk6')
$ErrorActionPreference='Stop'
$workspace='G:\YeManCC-Work'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
function Assert-WorkspaceDirectory([string]$Path){
    $cursor=[IO.Path]::GetFullPath($Path)
    if(-not $cursor.StartsWith($workspace+'\',[StringComparison]::OrdinalIgnoreCase)){throw "Outside workspace: $cursor"}
    while($true){
        $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
        if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Redirected path: $cursor"}
        if($cursor -eq $workspace){break}; $cursor=Split-Path -Parent $cursor
    }
}
$parent=Join-Path $workspace 'Temp'
$bin=Join-Path $ToolRoot 'vc\bin\Hostx64\x64'
$cl=Join-Path $bin 'cl.exe'
foreach($dir in $repo,$parent,$bin){Assert-WorkspaceDirectory $dir}
function Assert-RegularFile([string]$Path){
    Assert-WorkspaceDirectory (Split-Path -Parent ([IO.Path]::GetFullPath($Path)))
    $item=Get-Item -LiteralPath $Path -Force
    if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Redirected or non-file input: $Path"}
}
foreach($file in $cl,(Join-Path $bin 'link.exe'),(Join-Path $bin 'cvtres.exe')){Assert-RegularFile $file}
$sdk=Join-Path $ToolRoot 'sdk'
$version='10.0.26100.0'
$rcBin=Join-Path $sdk "bin\$version\x64"
Assert-WorkspaceDirectory $rcBin
$rcExe=Join-Path $rcBin 'rc.exe'
Assert-RegularFile $rcExe
$includeRoots=@((Join-Path $ToolRoot 'vc\include'))+@('ucrt','shared','um','winrt'|ForEach-Object {Join-Path $sdk "Include\$version\$_"})
$libraryRoots=@((Join-Path $ToolRoot 'vc\lib\x64'),(Join-Path $sdk "Lib\$version\ucrt\x64"),(Join-Path $sdk "Lib\$version\um\x64"))
foreach($dir in ($includeRoots+$libraryRoots)){Assert-WorkspaceDirectory $dir}
$main=Join-Path $repo 'native\main.cpp'
$fixture=Join-Path $PSScriptRoot 'monitor_gamepad_status_selftest.cpp'
$windowFixture=Join-Path $PSScriptRoot 'monitor_gamepad_status_window_selftest.cpp'
$inputs=@($main,$fixture,$windowFixture)+@('monitor_hud_input_policy.h','monitor_gamepad_overlay.h','monitor_gamepad_state.h','screen_layered_bitmap.h','sleep_power_state.h','sleep_power_revocation.h','sleep_power_observation.h','monitor_hud_drag.h','monitor_hud_panel_input.h','monitor_gamepad_artwork.generated.h','resource.h','app.rc','monitor_gamepad_xbox.png','monitor_gamepad_steamdeck.png','monitor_gamepad_ps5.png','../deps/json/json.hpp'|ForEach-Object {Join-Path $repo "native\$_"})
foreach($file in $inputs){Assert-RegularFile $file}
$before=@($inputs|ForEach-Object {(Get-FileHash -LiteralPath $_).Hash})
$source=[IO.File]::ReadAllText($main)
function Get-Unique([string]$Pattern){
    $found=[regex]::Matches($source,$Pattern)
    if($found.Count -ne 1){throw "Projection anchor matched $($found.Count) times: $Pattern"}
    $found[0]
}
$power=(Get-Unique '(?ms)^static bool gamepadStatusPowerCurrent\([^\r\n]+\{\r?\n.*?^}').Value
$powerError=(Get-Unique '(?ms)^struct PowerWriteAdmissionRejected : std::runtime_error \{.*?^};').Value
$powerPermit=(Get-Unique '(?ms)^class PowerPolicyWriteScope \{.*?^};').Value
$gate=(Get-Unique '(?ms)^        if \(sourceView != g_view\.Get\(\) && \(cmd == "monitor\.controlFeed\.set" .*?^        }').Value
$handler=(Get-Unique '(?ms)^    ipc_on\("monitor\.gamepadStatus\.set",(.*?)^    }\);').Groups[1].Value+'}'
$guard=' || cmd == "monitor.gamepadStatus.set"'
if(([regex]::Matches($gate,[regex]::Escape($guard))).Count -ne 1){throw 'Cannot bind owner boundary control'}
$rawDragCheck=(Get-Unique '(?m)customSteamLibraryInputSuppressed\(\)\|\|g_desktopMonitorHud\.hasPointerContact\(\)\|\|(g_gamepadStatusOverlay\.hasPointerContact\(\))\)return \{\};').Groups[1].Value
$promotedDragCheck=(Get-Unique '(?m)const auto root=GetAncestor\(WindowFromPoint\(p\),GA_ROOT\);if\(root==g_hwnd\|\|(g_gamepadStatusOverlay\.ownsInputWindow\(root\))\)return false;').Groups[1].Value
$body=@(
    'static json dispatchStatus(void* sourceView,const json& args){'
    '    const std::string cmd="monitor.gamepadStatus.set";'
    '    const int targetChildId=7;'
    '    json resp=json::object();reply=nullptr;'
    '    auto ingress=[&](){'
    '/OWNER_GATE/'
    '        ++handlerCalls;'
    '        constexpr auto handler=/STATUS_HANDLER/;'
    '        try { reply=handler(args); } catch(const PowerWriteAdmissionRejected&) { reply=false; }'
    '    };'
    '    ingress();'
    '    return reply.is_object()?reply.at("result"):reply;'
    '}'
) -join "`n"
$work=Join-Path $parent ('pad-status-ipc-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -ErrorAction Stop|Out-Null
$overrides='CL','_CL_','LINK','_LINK_','LIBPATH'
$keys=@('TEMP','TMP','TMPDIR','INCLUDE','LIB','PATH')+$overrides
$system=[Environment]::SystemDirectory
$cmdExe=Join-Path $system 'cmd.exe'
$reclaimedFiles=0;$reclaimedBytes=0L;$checkpointMax=0L
function Get-ScratchBytes(){
    return [long](Get-ChildItem -LiteralPath $work -File -Force|Measure-Object -Property Length -Sum).Sum
}
function Remove-VariantOutputs([string]$Variant){
    Assert-WorkspaceDirectory $work
    $files=@('obj','exe'|ForEach-Object {Get-Item -LiteralPath (Join-Path $work "$Variant.$_") -Force})
    if($files|Where-Object {$_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)}){throw 'Unexpected or redirected variant outputs'}
    $bytes=0L
    foreach($file in $files){$bytes+=$file.Length;Remove-Item -LiteralPath $file.FullName}
    return $bytes
}
$old=@{};foreach($key in $keys){$old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
try{
    $env:TEMP=$env:TMP=$env:TMPDIR=$work
    # Inherited compiler flags can redirect build outputs despite a private TEMP.
    foreach($key in $overrides){[Environment]::SetEnvironmentVariable($key,$null,'Process')}
    $env:PATH="$bin;$system"
    $env:INCLUDE=$includeRoots -join ';'
    $env:LIB=$libraryRoots -join ';'
    Push-Location $work
    try{
        $appResource=Get-Content -LiteralPath (Join-Path $repo 'native\app.rc')
        $resourceLines=foreach($binding in @(@('ART','xbox'),@('DECK_ART','steamdeck'),@('PS5_ART','ps5'))){
            $found=@($appResource | Where-Object {$_ -match ('^IDR_GAMEPAD_STATUS_'+$binding[0]+'\s+RCDATA\s+"monitor_gamepad_'+$binding[1]+'\.png"\s*$')})
            if($found.Count -ne 1){throw "Cannot bind unique gamepad resource declaration: $($binding[0])"}
            $found[0]
        }
        [IO.File]::WriteAllLines((Join-Path $work 'atlas.rc'),[string[]](@('#include "resource.h"')+$resourceLines))
        & $rcExe /nologo /i "$repo\native" /fo atlas.res atlas.rc
        if($LASTEXITCODE -ne 0){throw "Resource compile failed: $LASTEXITCODE"}
        foreach($variant in 'current','owner-gate-removed','atlas-omitted','radial-promoted-guard-removed','radial-raw-guard-removed'){
            [string[]]$resources=if($variant -eq 'atlas-omitted'){@()}else{@('atlas.res')}
            $selected=if($variant -ne 'owner-gate-removed'){$gate}else{$gate.Replace($guard,'')}
            $projection=$powerError+"`n"+$powerPermit+"`n"+$power+"`n"+$body.Replace('/OWNER_GATE/',$selected).Replace('/STATUS_HANDLER/',$handler)
            $raw=if($variant -eq 'radial-raw-guard-removed'){'false'}else{$rawDragCheck}
            $promoted=if($variant -eq 'radial-promoted-guard-removed'){'false'}else{$promotedDragCheck}
            $projection+="`nstatic bool rawRadialBlocked([[maybe_unused]] const Overlay& overlay){return $($raw.Replace('g_gamepadStatusOverlay.','overlay.'));}`n"
            $projection+="static bool promotedRadialBlocked([[maybe_unused]] const Overlay& overlay,[[maybe_unused]] HWND root){return $($promoted.Replace('g_gamepadStatusOverlay.','overlay.'));}`n"
            $header=Join-Path $work 'gamepad_status_ipc_projection.h'
            [IO.File]::WriteAllText($header,$projection,[Text.UTF8Encoding]::new($false))
            "$variant projection SHA-256: $((Get-FileHash -LiteralPath $header).Hash)"
            & $cl /nologo /std:c++20 /EHsc /utf-8 /W4 /WX /MT /DUNICODE /D_UNICODE /DYMCC_GAMEPAD_IPC_PROJECTION "/I$work" "/I$repo\native" "/I$repo\deps\json" $fixture "/Fo$variant.obj" "/Fe$variant.exe" gdiplus.lib gdi32.lib user32.lib shlwapi.lib @resources
            if($LASTEXITCODE -ne 0){throw "$variant compile failed: $LASTEXITCODE"}
            $checkpointMax=[Math]::Max($checkpointMax,(Get-ScratchBytes))
            $result=& $cmdExe /d /c ".\$variant.exe 2>&1"
            $rc=$LASTEXITCODE
            "$variant exit ${rc}: $result"
            if($variant -eq 'current'){
                if($rc -ne 0){throw 'Native fixture failed'}
            }elseif($variant -eq 'owner-gate-removed'){
                if($rc -ne 1 -or "$result" -notmatch 'foreign renderer entered status handler'){throw 'Owner removal was not rejected as required'}
            }elseif($variant -eq 'atlas-omitted'){
                if($rc -ne 1 -or "$result" -notmatch 'first paint lifecycle mismatch'){throw 'Atlas omission was not rejected as required'}
            }elseif($variant -eq 'radial-promoted-guard-removed'){
                if($rc -ne 1 -or "$result" -notmatch 'drag input root did not block promoted radial hold'){throw 'Promoted radial guard removal was not rejected as required'}
            }elseif($rc -ne 1 -or "$result" -notmatch 'active drag contact did not block raw radial hold'){throw 'Raw radial guard removal was not rejected as required'}
            $reclaimedBytes+=Remove-VariantOutputs $variant
            $reclaimedFiles+=2
        }
        & $cl /nologo /std:c++20 /EHsc /utf-8 /W4 /WX /MT /DUNICODE /D_UNICODE "/I$repo\native" $windowFixture /Fowindow.obj /Fewindow.exe gdiplus.lib gdi32.lib user32.lib shlwapi.lib atlas.res
        if($LASTEXITCODE -ne 0){throw "Window fixture compile failed: $LASTEXITCODE"}
        $checkpointMax=[Math]::Max($checkpointMax,(Get-ScratchBytes))
        $result=& $cmdExe /d /c '.\window.exe 2>&1'
        $rc=$LASTEXITCODE
        "window exit ${rc}: $result"
        if($rc -ne 0){throw 'Isolated real HWND fixture failed'}
    }finally{Pop-Location}
    $after=@($inputs|ForEach-Object {(Get-FileHash -LiteralPath $_).Hash})
    if(Compare-Object $before $after -SyncWindow 0){throw 'Fixture or selected source file changed during build'}
}finally{
    foreach($key in $keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}
    Assert-WorkspaceDirectory $work
    $files=@(Get-ChildItem -LiteralPath $work -Force)
    $owned='gamepad_status_ipc_projection.h','current.obj','current.exe','owner-gate-removed.obj','owner-gate-removed.exe','atlas.rc','atlas.res','atlas-omitted.obj','atlas-omitted.exe','window.obj','window.exe','radial-promoted-guard-removed.obj','radial-promoted-guard-removed.exe','radial-raw-guard-removed.obj','radial-raw-guard-removed.exe'
    if($files|Where-Object {$_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.Name -notin $owned}){throw 'Unexpected temp files; refusing cleanup'}
    $bytes=($files|Measure-Object Length -Sum).Sum
    foreach($file in $files){Remove-Item -LiteralPath $file.FullName}
    Remove-Item -LiteralPath $work
    "Reclaimed $($reclaimedFiles+$files.Count) temporary files / $($reclaimedBytes+$bytes) bytes; largest completed-build scratch=$checkpointMax bytes; residual=$(Test-Path -LiteralPath $work)"
}
