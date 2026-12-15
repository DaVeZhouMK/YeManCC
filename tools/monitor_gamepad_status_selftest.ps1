param([string]$ToolRoot,[switch]$WindowOnly,[switch]$Composition,[switch]$MonitorOnly,[switch]$IpcOnly)
$ErrorActionPreference='Stop'
if($IpcOnly -and ($WindowOnly -or $Composition -or $MonitorOnly)){throw '-IpcOnly is a mocked-window IPC fixture run'}
if($MonitorOnly -and (!$Composition -or $WindowOnly)){throw '-MonitorOnly requires -Composition without -WindowOnly'}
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
. (Join-Path $PSScriptRoot 'ymcc_sim\optimization\fixture-storage.ps1')
if(!$PSBoundParameters.ContainsKey('ToolRoot')){
    $nativeTools=Get-FixtureNativeToolchain
    if($nativeTools.missingOrRedirected.Count){throw ('INCOMPLETE_WORKSPACE_TOOLCHAIN: '+$nativeTools.selected)}
    $ToolRoot=$nativeTools.selected
}
$parent=Get-FixtureScratchParent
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
if($Composition){$includeRoots+=Join-Path $sdk "Include\$version\cppwinrt"}
$libraryRoots=@((Join-Path $ToolRoot 'vc\lib\x64'),(Join-Path $sdk "Lib\$version\ucrt\x64"),(Join-Path $sdk "Lib\$version\um\x64"))
foreach($dir in ($includeRoots+$libraryRoots)){Assert-WorkspaceDirectory $dir}
$main=Join-Path $repo 'native\main.cpp'
$fixture=Join-Path $PSScriptRoot 'monitor_gamepad_status_selftest.cpp'
$windowFixture=Join-Path $PSScriptRoot 'monitor_gamepad_status_window_selftest.cpp'
$monitorFixture=Join-Path $PSScriptRoot 'monitor_gamepad_monitor_selftest.cpp'
$inputs=@($main,$fixture,$windowFixture)+@('monitor_hud_input_policy.h','monitor_hud_display_stack.h','monitor_hud_placement.h','monitor_gamepad_overlay.h','monitor_gamepad_state.h','screen_layered_bitmap.h','sleep_power_state.h','sleep_power_revocation.h','sleep_power_observation.h','monitor_hud_drag.h','monitor_hud_panel_input.h','monitor_gamepad_artwork.generated.h','resource.h','app.rc','monitor_gamepad_xbox.png','monitor_gamepad_steamdeck.png','monitor_gamepad_ps5.png','monitor_gamepad_legion_go_s.png','../deps/json/json.hpp'|ForEach-Object {Join-Path $repo "native\$_"})
$inputs+=@('monitor_hud_composition.h','monitor_gamepad_composition.h'|ForEach-Object {Join-Path $repo "native\$_"})
if($Composition){$inputs+=@($monitorFixture,(Join-Path $repo 'native\monitor_desktop_hud.h'),(Join-Path $repo 'deps\webview2\build\native\include\WebView2.h'))}
foreach($file in $inputs){Assert-RegularFile $file}
$before=@($inputs|ForEach-Object {(Get-FileHash -LiteralPath $_).Hash})
$source=[IO.File]::ReadAllText($main)
$projectionAnchors=[ordered]@{}
function Get-Unique([string]$Pattern){
    $found=[regex]::Matches($source,$Pattern)
    if($found.Count -ne 1){throw "Projection anchor matched $($found.Count) times: $Pattern"}
    $projectionAnchors[$Pattern]=$found[0].Value
    $found[0]
}
$post=(Get-Unique '(?ms)^static bool ipc_post_json\(int childId,.*?^}').Value
$power=(Get-Unique '(?ms)^static bool gamepadStatusPowerCurrent\([^\r\n]+\{\r?\n.*?^}').Value
$seed=(Get-Unique '(?ms)^static ymcc::monitorgamepad::Frame seedGamepadStatusFrame\([^\r\n]+\{\r?\n.*?^}').Value
$dragPower=(Get-Unique '(?ms)^static ymcc::monitorgamepad::DragPowerPermit observeGamepadStatusDragPower\([^\r\n]+\{\r?\n.*?^}').Value
$dragCurrent=(Get-Unique '(?ms)^static bool gamepadStatusDragPowerCurrent\(.*?^}').Value
$powerError=(Get-Unique '(?ms)^struct PowerWriteAdmissionRejected : std::runtime_error \{.*?^};').Value
$powerPermit=(Get-Unique '(?ms)^class PowerPolicyWriteScope \{.*?^};').Value
$gate=(Get-Unique '(?ms)^        if \(sourceView != g_view\.Get\(\) && \(cmd == "monitor\.controlFeed\.set" .*?^        }').Value
$handler=(Get-Unique '(?ms)^    ipc_on\("monitor\.gamepadStatus\.set",(.*?)^    }\);').Groups[1].Value+'}'
$guard=' || cmd == "monitor.gamepadStatus.set"'
if(([regex]::Matches($gate,[regex]::Escape($guard))).Count -ne 1){throw 'Cannot bind owner boundary control'}
$rawDragCheck=(Get-Unique '(?m)customSteamLibraryInputSuppressed\(\)\|\|g_desktopMonitorHud\.hasPointerContact\(\)\|\|(g_gamepadStatusOverlay\.hasPointerContact\(\))\)return \{\};').Groups[1].Value
$promotedDragCheck=(Get-Unique '(?m)const auto root=GetAncestor\(WindowFromPoint\(p\),GA_ROOT\);if\(root==g_hwnd\|\|(g_gamepadStatusOverlay\.ownsInputWindow\(root\))\)return false;').Groups[1].Value
$overlayPower=(Get-Unique '(?m)^    if\(g_gamepadStatusOverlay\.enabled\(\)\)g_gamepadStatusOverlay\.[\s\S]*?;').Value
$null=Get-Unique '(?ms)^static void gamepadReadStateUnlocked\([^\r\n]+\{(?:(?!XInputGetState).)*?const bool diagnosticReadPowerKnown=ymcc::sleeppower::capturePowerObservation\(&readSharedSystemPower,diagnosticReadSharedPower\);'
$inputProjection=(Get-Unique '(?ms)^    ymcc::monitorgamepad::PowerScope inputReceiptScope\{\};.*?(?=^    // Event-only protection edges)').Value
$windowPowerProjection=@(
    'static void projectOverlayPower(Overlay& overlay,[[maybe_unused]] HWND owner,const PowerScope& scope,std::uint64_t revision=0){'
    '    [[maybe_unused]] const bool projectionAdmitted=scope[0]!=0;'
    '    [[maybe_unused]] const struct {uint64_t generation,suspendSerial,observedNotificationSequence,publicationRevision;} power{scope[0],scope[1],scope[2],revision};'
    ($overlayPower.Replace('g_gamepadStatusOverlay','overlay').Replace('g_hwnd','owner') -creplace '\badmitted\b','projectionAdmitted')
    '}'
    'template<class Sink,class Current> static std::pair<PowerScope,std::uint64_t> projectReadReceipt(Sink& g_gamepadStatusOverlay,HWND g_hwnd,bool diagnosticReadPowerKnown,const ymcc::sleeppower::SharedPowerV1& diagnosticReadSharedPower,Current sharedPowerLifecycleCurrent,const std::array<XINPUT_GAMEPAD,4>& g_xinputPads,const std::array<bool,4>& g_xinputSpecialButtons,DWORD admittedMask,DWORD g_xinputPrimarySlot,bool externalPriority=false,bool contextStable=true){'
    '    const bool live=admittedMask!=0;const auto& pad=g_xinputPads[g_xinputPrimarySlot];'
    '    const auto g_xinputSpecialButton=g_xinputSpecialButtons[g_xinputPrimarySlot];const std::uint64_t oemMask=0;'
    '    const struct {bool readContextStable;} statusSourceWindow{contextStable};'
    '    const unsigned diagnosticReadTopology=9,diagnosticReadIdentity=4;'
    '    const auto inputCanonicalizeGamepad=[](XINPUT_GAMEPAD p){return p;};'
    '    const auto xinputPadHasMeaningfulInput=[](const XINPUT_GAMEPAD& p){return p.wButtons!=0||p.sThumbRX>4096||p.bLeftTrigger>=XINPUT_GAMEPAD_TRIGGER_THRESHOLD;};'
    $inputProjection
    '    return {inputReceiptScope,inputReceiptPublication};'
    '}'
) -join "`n"
$body=@(
    'static json dispatchStatus(void* sourceView,const json& args){'
    '    const std::string cmd="monitor.gamepadStatus.set";'
    '    const int targetChildId=7;'
    '    json resp=json::object();reply=nullptr;'
    '    auto ingress=[&](){'
    '/OWNER_GATE/'
    '        ++handlerCalls;'
    '        constexpr auto handler=/STATUS_HANDLER/;'
    '        try { reply=handler(args); } catch(const PowerWriteAdmissionRejected&) { throw std::runtime_error("retired mapping admission escaped the handler as an IPC error"); }'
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
    if($files|Where-Object {$_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.LinkType -eq 'HardLink'}){throw 'Unexpected or redirected variant outputs'}
    $bytes=0L
    foreach($file in $files){
        $bytes+=$file.Length
        Write-Host "Retiring $($file.Name) / $($file.Length) bytes / SHA-256 $((Get-FileHash -LiteralPath $file.FullName).Hash)"
        Remove-Item -LiteralPath $file.FullName
    }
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
        $resourceLines=foreach($binding in @(@('ART','xbox'),@('DECK_ART','steamdeck'),@('PS5_ART','ps5'),@('LEGION_GO_S_ART','legion_go_s'))){
            $found=@($appResource | Where-Object {$_ -match ('^IDR_GAMEPAD_STATUS_'+$binding[0]+'\s+RCDATA\s+"monitor_gamepad_'+$binding[1]+'\.png"\s*$')})
            if($found.Count -ne 1){throw "Cannot bind unique gamepad resource declaration: $($binding[0])"}
            $found[0]
        }
        [IO.File]::WriteAllLines((Join-Path $work 'atlas.rc'),[string[]](@('#include "resource.h"')+$resourceLines))
        & $rcExe /nologo /i "$repo\native" /fo atlas.res atlas.rc
        if($LASTEXITCODE -ne 0){throw "Resource compile failed: $LASTEXITCODE"}
        $ipcVariants=if(!$WindowOnly -and !$MonitorOnly){'current','owner-gate-removed','atlas-omitted','radial-promoted-guard-removed','radial-raw-guard-removed','drag-revision-check-removed','drag-wire-guard-removed'}
        if($WindowOnly -or $MonitorOnly){'Mapping settings IPC variants NOT_RUN (targeted run)'}
        foreach($variant in $ipcVariants){
            [string[]]$resources=if($variant -eq 'atlas-omitted'){@()}else{@('atlas.res')}
            $selected=if($variant -ne 'owner-gate-removed'){$gate}else{$gate.Replace($guard,'')}
            $statusHandler=$handler
            $selectedDragCurrent=$dragCurrent
            if($variant -eq 'drag-revision-check-removed'){
                $guardText='permit.currentFor(power.publicationRevision)'
                if(([regex]::Matches($selectedDragCurrent,[regex]::Escape($guardText))).Count -ne 1){throw 'Cannot bind drag publication control'}
                $selectedDragCurrent=$selectedDragCurrent.Replace($guardText,'!permit.cancelled()')
            }
            if($variant -eq 'drag-wire-guard-removed'){
                $guardText='}}, {}, nullptr, current);'
                if(([regex]::Matches($statusHandler,[regex]::Escape($guardText))).Count -ne 1){throw 'Cannot bind drag wire guard control'}
                $statusHandler=$statusHandler.Replace($guardText,'}}, {}, nullptr);')
            }
            $projection=$post+"`n"+$powerError+"`n"+$powerPermit+"`n"+$power+"`n"+$seed+"`n"+$dragPower+"`n"+$selectedDragCurrent+"`n"+$body.Replace('/OWNER_GATE/',$selected).Replace('/STATUS_HANDLER/',$statusHandler)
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
            }elseif($variant -eq 'drag-revision-check-removed'){
                if($rc -ne 1 -or "$result" -notmatch 'same-scope republish authorized an old gesture'){throw 'Drag publication removal was not rejected as required'}
            }elseif($variant -eq 'drag-wire-guard-removed'){
                if($rc -ne 1 -or "$result" -notmatch 'conversion-time sleep revocation posted placement'){throw 'Drag wire guard removal was not rejected as required'}
            }elseif($rc -ne 1 -or "$result" -notmatch 'active drag contact did not block raw radial hold'){throw 'Raw radial guard removal was not rejected as required'}
            $reclaimedBytes+=Remove-VariantOutputs $variant
            $reclaimedFiles+=2
        }
        $projectionHeader=Join-Path $work 'gamepad_status_power_projection.h'
        [IO.File]::WriteAllText($projectionHeader,$windowPowerProjection,[Text.UTF8Encoding]::new($false))
        "window power projection SHA-256: $((Get-FileHash -LiteralPath $projectionHeader).Hash)"
        $overlayPath=Join-Path $repo 'native\monitor_gamepad_overlay.h'
        $overlaySource=[IO.File]::ReadAllText($overlayPath)
        $mutantPath=Join-Path $work 'monitor_gamepad_overlay.h'
        $windowVariants=@('window','window-raise-removed','window-ready-seed-removed','window-drag-publication-removed','window-drag-input-publication-removed')
        if($Composition){$windowVariants+=@('window-composition-failure','window-desktop-retry-removed','window-desktop-retry-cap-removed')}
        if($MonitorOnly){$windowVariants=@();'Mapping-only window variants NOT_RUN (-MonitorOnly)'}
        if($IpcOnly){$windowVariants=@();'Real HWND variants NOT_RUN (-IpcOnly)'}
        foreach($variant in $windowVariants){
            if($variant -ne 'window'){
                $needle,$replace=if($variant -eq 'window-raise-removed'){
                    'const bool raised=hudstack::raise(display,false);','const bool raised=true;'
                }elseif($variant -eq 'window-ready-seed-removed'){
                    'if(needsFrame(scope))offer(owner,seed(scope),scope);','if(needsFrame(scope)){(void)seed;return;}'
                }elseif($variant -eq 'window-drag-publication-removed'){
                    'return permit.cancelled()||publicationRevision>permit.publicationRevision;','(void)publicationRevision;return permit.cancelled();'
                }elseif($variant -eq 'window-drag-input-publication-removed'){
                    'dragPowerCurrent_(dragPower_,dragPermit_)','current_(power_)&&!dragPermit_.cancelled()'
                }else{
                    'return composition_.submit(frame_.pixels,static_cast<UINT>(frame_.width),static_cast<UINT>(frame_.height));','return false;'
                }
                if(([regex]::Matches($overlaySource,[regex]::Escape($needle))).Count -ne 1){throw "Missing mutation anchor: $variant"}
                $mutant=$overlaySource.Replace($needle,$replace)
                if($variant -in @('window-desktop-retry-removed','window-desktop-retry-cap-removed')){
                    $retryNeedle,$retryReplace=if($variant -eq 'window-desktop-retry-removed'){
                        'if(!monitor||!needsDesktopRecovery()||!monitorInFront(monitor,GetForegroundWindow()))return;','if(useDesktopStack_||!monitor||!needsDesktopRecovery()||!monitorInFront(monitor,GetForegroundWindow()))return;'
                    }else{
                        'desktopRetryUsed_=true;paintFailed_=false;geometry_=true;','desktopRetryUsed_=false;paintFailed_=false;geometry_=true;'
                    }
                    if(([regex]::Matches($mutant,[regex]::Escape($retryNeedle))).Count -ne 1){throw "Missing recovery mutation anchor: $variant"}
                    $mutant=$mutant.Replace($retryNeedle,$retryReplace)
                }
                [IO.File]::WriteAllText($mutantPath,$mutant,[Text.UTF8Encoding]::new($false))
            }
            & $cl /nologo /std:c++20 /EHsc /utf-8 /W4 /WX /MT /DUNICODE /D_UNICODE /DYMCC_GAMEPAD_STATUS_POWER_PROJECTION "/I$work" "/I$repo\native" $windowFixture "/Fo$variant.obj" "/Fe$variant.exe" gdiplus.lib gdi32.lib user32.lib shlwapi.lib atlas.res
            if($LASTEXITCODE -ne 0){throw "$variant fixture compile failed: $LASTEXITCODE"}
            $checkpointMax=[Math]::Max($checkpointMax,(Get-ScratchBytes))
            $argument=if($variant -in @('window-composition-failure','window-desktop-retry-removed','window-desktop-retry-cap-removed')){'--expect-layered-fallback'}elseif($Composition){'--composition'}else{''}
            $result=& $cmdExe /d /c ".\$variant.exe $argument 2>&1"
            $rc=$LASTEXITCODE
            "$variant exit ${rc}: $result"
            if($variant -in @('window','window-composition-failure')){
                if($rc -ne 0){throw "$variant isolated real HWND fixture failed"}
            }else{
                $reason=switch($variant){
                    'window-raise-removed'{'stationary controller must repair late TOPMOST occlusion'}
                    'window-ready-seed-removed'{'current Ready must seed a neutral overlay'}
                    'window-drag-publication-removed'{'new publication left an unconfirmed position'}
                    'window-drag-input-publication-removed'{'retired drag moved before window power delivery'}
                    'window-desktop-retry-removed'{'visible monitor must retry and restore the failed mapping'}
                    'window-desktop-retry-cap-removed'{'persistent failure must exhaust the one-retry budget'}
                }
                if($rc -ne 1 -or "$result" -notmatch $reason){throw "$variant did not fail at the expected boundary"}
            }
            $reclaimedBytes+=Remove-VariantOutputs $variant
            $reclaimedFiles+=2
        }
        if($Composition){
            $needle='return composition_.submit(frame_.pixels,static_cast<UINT>(frame_.width),static_cast<UINT>(frame_.height));'
            if(([regex]::Matches($overlaySource,[regex]::Escape($needle))).Count -ne 1){throw 'Missing placement fixture fault anchor'}
            $placementOverlay=$overlaySource.Replace($needle,'return false;')
            $front='return IsWindowVisible(monitor)&&!hudstack::foregroundOccludes(monitor,focused);'
            $dispatch='if(!retryMonitor||!needsDesktopRecovery()||!monitorInFront(retryMonitor,GetForegroundWindow()))return;'
            $stackDispatch='const bool monitorPlaced=monitor&&monitorInFront(monitor,focused);'
            foreach($anchor in $front,$dispatch,$stackDispatch){
                if(([regex]::Matches($placementOverlay,[regex]::Escape($anchor))).Count -ne 1){throw "Missing monitor foreground control: $anchor"}
            }
            $monitorPath=Join-Path $repo 'native\monitor_desktop_hud.h'
            $monitorSource=[IO.File]::ReadAllText($monitorPath)
            $stale='if(layoutSeq<s->seq)'
            $exact='if(layoutSeq!=s->seq||!s->seq)'
            $placed='if(config.visibleFramePlaced&&IsWindowVisible(s->hwnd))config.visibleFramePlaced(s->hwnd);'
            foreach($anchor in @($stale,$exact,$placed)){
                if(([regex]::Matches($monitorSource,[regex]::Escape($anchor))).Count -ne 1){throw "Missing unique monitor placement control: $anchor"}
            }
            $monitorMutant=Join-Path $work 'monitor_desktop_hud.h'
            $monitorVariants=@('monitor-placement','monitor-placement-stale-accepted','monitor-placement-callback-removed',
                'monitor-placement-occlusion-ignored','monitor-retry-dispatch-ignored','monitor-stack-dispatch-ignored')
            foreach($variant in $monitorVariants){
                $variantOverlay=switch($variant){
                    'monitor-placement-occlusion-ignored'{$placementOverlay.Replace($front,'(void)focused;return IsWindowVisible(monitor);')}
                    'monitor-retry-dispatch-ignored'{$placementOverlay.Replace($dispatch,'if(!retryMonitor||!needsDesktopRecovery())return;')}
                    'monitor-stack-dispatch-ignored'{$placementOverlay.Replace($stackDispatch,'const bool monitorPlaced=monitor!=nullptr;')}
                    default{$placementOverlay}
                }
                [IO.File]::WriteAllText($mutantPath,$variantOverlay,[Text.UTF8Encoding]::new($false))
                if($variant -eq 'monitor-placement-stale-accepted'){
                    [IO.File]::WriteAllText($monitorMutant,$monitorSource.Replace($stale,'if(!layoutSeq&&s->seq)').Replace($exact,'if(layoutSeq>s->seq||!s->seq)'),[Text.UTF8Encoding]::new($false))
                }elseif($variant -eq 'monitor-placement-callback-removed'){
                    [IO.File]::WriteAllText($monitorMutant,$monitorSource.Replace($placed,''),[Text.UTF8Encoding]::new($false))
                }elseif($variant -ne 'monitor-placement'){
                    [IO.File]::WriteAllText($monitorMutant,$monitorSource,[Text.UTF8Encoding]::new($false))
                }
                & $cl /nologo /std:c++20 /EHsc /utf-8 /W4 /MT /DUNICODE /D_UNICODE /DYMCC_GAMEPAD_STATUS_POWER_PROJECTION "/I$work" "/I$repo\native" "/I$repo\deps\json" "/I$repo\deps\webview2\build\native\include" $monitorFixture "/Fo$variant.obj" "/Fe$variant.exe" gdiplus.lib gdi32.lib user32.lib shlwapi.lib ole32.lib atlas.res
                if($LASTEXITCODE -ne 0){throw "$variant compile failed: $LASTEXITCODE"}
                $checkpointMax=[Math]::Max($checkpointMax,(Get-ScratchBytes))
                $result=& $cmdExe /d /c ".\$variant.exe 2>&1"
                "${variant} exit ${LASTEXITCODE}: $result"
                $rc=$LASTEXITCODE
                $reason=switch($variant){
                    'monitor-placement-stale-accepted'{'stale layout must not trigger mapping recovery'}
                    'monitor-placement-callback-removed'{'late monitor layout must restore mapping without another data IPC or input'}
                    'monitor-placement-occlusion-ignored'{'covered monitor must not consume the mapping recovery'}
                    'monitor-retry-dispatch-ignored'{'monitor withdrawn before dispatch must not spend the mapping retry'}
                    'monitor-stack-dispatch-ignored'{'withdrawn monitor-only stack repair must not raise or retire the mapping'}
                }
                if($variant -eq 'monitor-placement'){
                    if($rc -ne 0){throw 'Monitor placement did not release the mapping recovery'}
                }elseif($rc -ne 1 -or "$result" -notmatch $reason){throw "$variant did not fail at the expected boundary"}
                $reclaimedBytes+=Remove-VariantOutputs $variant
                $reclaimedFiles+=2
            }
        }
    }finally{Pop-Location}
    $after=@($inputs|ForEach-Object {(Get-FileHash -LiteralPath $_).Hash})
    for($i=0;$i -lt $inputs.Count;++$i){
        if($before[$i] -eq $after[$i]){continue}
        if($inputs[$i] -ne $main){throw "Selected input changed during build: $($inputs[$i]) / $($before[$i]) -> $($after[$i])"}
        $afterSource=[IO.File]::ReadAllText($main)
        foreach($pattern in $projectionAnchors.Keys){
            $match=[regex]::Matches($afterSource,$pattern)
            if($match.Count -ne 1 -or $match[0].Value -cne $projectionAnchors[$pattern]){throw "Projected production input changed: $pattern"}
        }
        "main.cpp changed outside projected snippets; whole-main qualification NOT_RUN ($($before[$i]) -> $($after[$i]))"
    }
}finally{
    foreach($key in $keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}
    Assert-WorkspaceDirectory $work
    $files=@(Get-ChildItem -LiteralPath $work -Force)
    $owned='gamepad_status_ipc_projection.h','gamepad_status_power_projection.h','current.obj','current.exe','owner-gate-removed.obj','owner-gate-removed.exe','atlas.rc','atlas.res','atlas-omitted.obj','atlas-omitted.exe','window.obj','window.exe','radial-promoted-guard-removed.obj','radial-promoted-guard-removed.exe','radial-raw-guard-removed.obj','radial-raw-guard-removed.exe'
    $owned+=@('drag-wire-guard-removed.obj','drag-wire-guard-removed.exe')
    $owned+=@('drag-revision-check-removed.obj','drag-revision-check-removed.exe','monitor_gamepad_overlay.h','window-raise-removed.obj','window-raise-removed.exe','window-ready-seed-removed.obj','window-ready-seed-removed.exe')
    $owned+=@('window-drag-input-publication-removed.obj','window-drag-input-publication-removed.exe')
    $owned+=@('window-composition-failure.obj','window-composition-failure.exe')
    $owned+=@('window-drag-publication-removed.obj','window-drag-publication-removed.exe')
    $owned+=@('window-desktop-retry-removed.obj','window-desktop-retry-removed.exe','window-desktop-retry-cap-removed.obj','window-desktop-retry-cap-removed.exe')
    $owned+=@('monitor-placement.obj','monitor-placement.exe')
    $owned+=@('monitor_desktop_hud.h','monitor-placement-stale-accepted.obj','monitor-placement-stale-accepted.exe','monitor-placement-callback-removed.obj','monitor-placement-callback-removed.exe')
    $owned+=@('monitor-placement-occlusion-ignored.obj','monitor-placement-occlusion-ignored.exe')
    $owned+=@('monitor-retry-dispatch-ignored.obj','monitor-retry-dispatch-ignored.exe','monitor-stack-dispatch-ignored.obj','monitor-stack-dispatch-ignored.exe')
    if($files|Where-Object {$_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.LinkType -eq 'HardLink' -or $_.Name -notin $owned}){throw 'Unexpected temp files; refusing cleanup'}
    $bytes=($files|Measure-Object Length -Sum).Sum
    foreach($file in $files){
        Write-Host "Retiring $($file.Name) / $($file.Length) bytes / SHA-256 $((Get-FileHash -LiteralPath $file.FullName).Hash)"
        Remove-Item -LiteralPath $file.FullName
    }
    Remove-Item -LiteralPath $work
    "Reclaimed $($reclaimedFiles+$files.Count) temporary files / $($reclaimedBytes+$bytes) bytes; largest completed-build scratch=$checkpointMax bytes; residual=$(Test-Path -LiteralPath $work)"
}
