[CmdletBinding()]
param([string]$ValidationRoot,[switch]$MenuPopupContinuationOnly,[switch]$PrepareOnly,[string]$MenuPopupContinuationCase="")
$ErrorActionPreference='Stop'
if($PSBoundParameters.ContainsKey('MenuPopupContinuationCase') -and (!$MenuPopupContinuationOnly -or $MenuPopupContinuationCase -notin @('opened-pending-one-followup','cancelled-at-second-dispatch','await-native-activation','page-held-shortcut'))){throw 'Invalid menu continuation case or missing explicit native continuation selection'}
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if(!$ValidationRoot){$ValidationRoot=[IO.Path]::GetFullPath((Join-Path $project '..\..\Build\Validation\ScreenTouchpads-StandaloneSpecial'))}
$ValidationRoot=[IO.Path]::GetFullPath($ValidationRoot)
if($PrepareOnly -and !$MenuPopupContinuationOnly){throw 'PrepareOnly requires explicit menu popup continuation selection'}
if($MenuPopupContinuationOnly){
    # Directed extension of the original screen standalone consumer only.
    # No default JS suite or system/virtual input is executed on this path.
    if(Test-Path -LiteralPath $ValidationRoot){throw 'Fresh menu continuation output directory required'}
    [IO.Directory]::CreateDirectory($ValidationRoot)|Out-Null
    $utf8=[Text.UTF8Encoding]::new($false)
    function Write-New([string]$Path,[byte[]]$Bytes){
        $f=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
        try{$f.Write($Bytes,0,$Bytes.Length);$f.Flush($true)}finally{$f.Dispose()}
    }
    $runtime=Join-Path $project 'native/steam_menu_game_runtime.h'
    $source=[IO.File]::ReadAllText($runtime)
    $page=$MenuPopupContinuationCase -eq 'page-held-shortcut'
    function Source-Span([string]$First,[string]$Next){
        $a=$source.IndexOf($First,[StringComparison]::Ordinal)
        $b=$source.IndexOf($Next,[StringComparison]::Ordinal)
        if($a -lt 0 -or $b -le $a -or $source.LastIndexOf($First,[StringComparison]::Ordinal) -ne $a){throw "Missing or ambiguous native anchor: $First"}
        $source.Substring($a,$b-$a)
    }
    $gatePattern='(?m)^    const auto admitted=\[&\]\{return current\(\)&&host->hostLease->current\(\);\};\r?\n'
    $gates=[regex]::Matches($source,$gatePattern)
    $startPattern='(?m)^    const auto actionStarted=GetTickCount64\(\);\r?\n    auto result=steamLiveRequest\(account,request,admitted,admitted\);\r?\n'
    $starts=[regex]::Matches($source,$startPattern)
    if($gates.Count -ne 1 -or $starts.Count -ne 1){throw 'Original native menu final suffix missing or ambiguous'}
    $begin=$starts[0].Index
    $end=$source.IndexOf("`n}",$begin,[StringComparison]::Ordinal)
    if($end -lt ($begin+$starts[0].Length) -or ($gates[0].Index+$gates[0].Length) -gt $begin -or
        $source.Substring($gates[0].Index,$begin-$gates[0].Index) -match '(?m)^}'){
        throw 'Original native menu admission and dispatch are not in the same function'
    }
    $tail=Join-Path $ValidationRoot 'candidate-tail.inc'
    $selected=@('native/steam_menu_game_runtime.h','native/steam_menu_popup_continuation.h','tools/screen_touchpads_standalone_special_selftest.cpp','tools/fixtures/steam_menu_native_continuation_cases.inc','tools/verify-screen-touchpads-standalone-special.ps1')
    $generated=@()
    if($page){
        $selected+=@('native/steam_qam_origin.h','native/steam_menu_game_identity.h','native/screen_button_overlay.h','native/steam_live_cdp.h','native/steam_listener_source.h','native/main.cpp','native/steam_game_process_facts.h','native/sleep_steam_tracking.h','tools/fixtures/steam_menu_native_page_cases.inc','deps/json/json.hpp')
        $screenSource=[IO.File]::ReadAllText((Join-Path $project 'native/screen_button_overlay.h'))
        $signalMax=[regex]::Matches($screenSource,'(?m)^inline constexpr ULONGLONG kMenuSignalMaxMs=[0-9]+;\r?$')
        if($signalMax.Count -ne 1){throw 'Native screen menu deadline missing or ambiguous'}
        $identity=[IO.File]::ReadAllText((Join-Path $project 'native/steam_menu_game_identity.h'))
        $scriptTarget=[regex]::Matches($identity,'(?ms)^inline bool scriptMenuTarget\(.*?^}\r?$')
        if($scriptTarget.Count -ne 1){throw 'Native script target veto missing or ambiguous'}
        $wait=[regex]::Matches($identity,'(?ms)^template<class Current,class Pause>\r?\ninline bool awaitMenuPublication\(.*?^}\r?$')
        if($wait.Count -ne 1){throw 'Native menu publication wait missing or ambiguous'}
        $gesture=[regex]::Matches($identity,'(?ms)^struct MenuGestureWire \{.*?^\};\r?\ninline std::optional<MenuGestureWire> menuGestureWire\(.*?^}\r?$')
        if($gesture.Count -ne 1){throw 'Native menu gesture clock bridge missing or ambiguous'}
        $facts=[IO.File]::ReadAllText((Join-Path $project 'native/steam_game_process_facts.h'))
        $registration=[regex]::Matches($facts,'(?ms)^(?:struct Arguments \{[^\r\n]+\};|inline bool (?:exactGameId|argumentsMatch|nativeTrackerIdentity|fullShortcutIdentity)\(.*?^}|struct (?:TrackerIdentity|ReportedRegistration) \{.*?^\};|enum class RegistrationFact \{.*?^\};|inline RegistrationFact registrationFact\(.*?^})\r?$')
        if($registration.Count -ne 9){throw 'Native menu registration facts missing or ambiguous'}
        $fieldFixtures=@('tools/fixtures/steam_menu_composition/native-shortcut-field.json','tools/fixtures/steam_menu_composition/ds2-split-registration-field.json')
        $selected+=$fieldFixtures
        $fieldLiterals=@(foreach($relative in $fieldFixtures){
            $field=[IO.File]::ReadAllText((Join-Path $project $relative))
            if($field.Contains(')YMCCFIELD"')){throw 'Field JSON contains the C++ delimiter'}
            'R"YMCCFIELD('+$field+')YMCCFIELD"'
        })
        $spans=[ordered]@{
            'page-gesture-wire.inc'=($gesture[0].Value+[Environment]::NewLine)
            'page-edge.inc'=(Source-Span '    // The existing common transport retains' '    const auto actionStarted=GetTickCount64();')
            'page-deadline.inc'=($signalMax[0].Value+"`n")
            'page-wait.inc'=($wait[0].Value+"`n")
            'page-origin.inc'=(Source-Span '    using Source=NativeSteamQamOrigin::Source;' '    const auto original=[&]{')
            'page-route.inc'=('    if(origin){' + "`n" + (Source-Span '        if(mustKeepGame||request.value(' '    if(!enabled.load()||g_aiFanMockSession.isolated)'))
            'page-script-target.inc'=($scriptTarget[0].Value+"`n")
            'page-scan-verdict.inc'=(Source-Span '    if(!targetCurrent())return origin?earlyRefusal("steam-menu-game-origin-changed")' '    if(scriptMenuTarget(selected.path))')
            'page-held-target.inc'=(Source-Span '    if(scriptMenuTarget(selected.path))' '    const auto noGameRoute=')
            'page-first-read.inc'=(Source-Span '    json readRequest={{"operation","menu.inspect"}' '    // Fresh UI account stays independent')
            'page-publication.inc'=(Source-Span '    bool publicationPending=false;' '    // A missing log row can only qualify')
            'page-negative-facts.inc'=(Source-Span 'static bool noTrackedMenuPid(' 'static json run(')
            'page-contact-refresh.inc'=(Source-Span 'static const char* refreshCapturedShortcut(' 'static bool noTrackedMenuPid(')
            'page-negative.inc'=(Source-Span '    const bool existingOnly=negative&&origin' '    const bool freshAssociation=')
            'page-existing-wire.inc'=(Source-Span '    if(existingOnly){' '    // Copy only already-qualified scalar identity,')
            'page-older-wire.inc'=(Source-Span '    // Hold the excluded process object until this action finishes' '    if(existingOnly){')
            'page-registration-facts.inc'=($registration.Value -join [Environment]::NewLine)+[Environment]::NewLine
            'page-registration-field.inc'=($fieldLiterals -join ",`n")+"`n"
            'page-browser-match.inc'=(Source-Span 'static bool registeredPair(' 'static bool presentationWindow(')
            'page-browser-recheck.inc'=(Source-Span '    // A cold foreground game can be in the tracker' '    if(matches!=1||!host)')
            'page-host-select.inc'=(Source-Span '    std::optional<facts::HostInspection> host;' '    // A cold foreground game can be in the tracker')
            'page-gate.inc'=(Source-Span '    const bool lockedNativeQam=' '    std::optional<facts::HostInspection> host;')
            'page-no-host.inc'=(Source-Span '    if(matches!=1||!host){' '    const auto& steam=process->steamWitness();')
            'page-focus.inc'=(Source-Span $gates[0].Value '    // The existing common transport retains')
        }
        foreach($name in $spans.Keys){$file=Join-Path $ValidationRoot $name;Write-New $file ($utf8.GetBytes($spans[$name]));$generated+=$file}
        $defines='/DYMCC_MENU_PAGE_PRESENTATION_TAIL'
        Write-New $tail ($utf8.GetBytes($source.Substring($begin,$end-$begin)+"`n"))
    }else{
        $defines='/DYMCC_MENU_POPUP_CONTINUATION_NATIVE_TAIL'
        Write-New $tail ($utf8.GetBytes($gates[0].Value+$source.Substring($begin,$end-$begin)+"`n"))
    }
    $pins=@($selected|ForEach-Object{$p=Join-Path $project $_;$b=[IO.File]::ReadAllBytes($p);[ordered]@{path=$p;bytes=$b.Length;sha256=(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}})
    $prepared=[ordered]@{status='PREPARED_NATIVE_MENU_CONTINUATION_ONLY';sourceReady=$false;compiled=$false;businessExecuted=$false;systemInputInjected=$false;defaultSuiteExecuted=$false;sources=$pins;generatedTail=[ordered]@{path=$tail;bytes=(Get-Item -LiteralPath $tail).Length;sha256=(Get-FileHash -LiteralPath $tail -Algorithm SHA256).Hash.ToLowerInvariant()}}
    if($page){$prepared.pageSpans=@($generated|ForEach-Object{[ordered]@{path=$_;bytes=(Get-Item -LiteralPath $_).Length;sha256=(Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash.ToLowerInvariant()}})}
    Write-New (Join-Path $ValidationRoot 'PREPARED.json') ($utf8.GetBytes(($prepared|ConvertTo-Json -Depth 12)))
    if($PrepareOnly){$prepared|ConvertTo-Json -Depth 12;return}
    $exe=Join-Path $ValidationRoot 'native-menu-continuation.exe';$obj=Join-Path $ValidationRoot 'native-menu-continuation.obj'
    $deps=Join-Path $ValidationRoot 'native-menu-continuation.dependencies.json'
    $cmd=Join-Path $ValidationRoot 'build-native-menu-continuation.cmd'
    $batch=@"
@echo off
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /MT /DYMCC_STEAM_MENU_POPUP_CONTINUATION_ONLY $defines /I"$project\native" /I"$project\deps\json" /I"$ValidationRoot" /sourceDependencies "$deps" "$project\tools\screen_touchpads_standalone_special_selftest.cpp" /Fo"$obj" /Fe"$exe" /link /VERBOSE:LIB
"@
    Write-New $cmd ([Text.Encoding]::ASCII.GetBytes($batch))
    & $env:ComSpec /d /c $cmd
    if($LASTEXITCODE -ne 0){throw 'Native menu continuation fixture compile failed'}
    $report=Join-Path $ValidationRoot 'native-menu-continuation.json'
    if($MenuPopupContinuationCase){& $exe $report --menu-popup-continuation --case $MenuPopupContinuationCase}else{& $exe $report --menu-popup-continuation}
    if($LASTEXITCODE -ne 0){throw 'Native menu continuation directed test failed'}
    foreach($p in $pins){if((Get-FileHash -LiteralPath $p.path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $p.sha256){throw 'Selected source drift during native continuation validation'}}
    return
}
New-Item -ItemType Directory -Force -Path $ValidationRoot | Out-Null
$receiptPath=Join-Path $ValidationRoot 'standalone-special-verification.json'
$files=@('native\main.cpp','native\steam_live_cdp.h','native\steam_live.js','native\steam_live_script.h','src\bridge\screenTouchpads.ts','src\components\ScreenTouchpadsSettings.vue','tools\screen_standalone_special_actions_selftest.mjs','native\screen_touchpads.h','native\screen_standalone_special.h','native\screen_special_actions.h','native\steam_qam_followup.h','native\steam_qam_origin.h','native\sleep_power_state.h','native\screen_button_overlay.h','native\screen_touchpad_cursor.h','native\screen_control_glyphs.h','tools\screen_touchpads_standalone_special_selftest.cpp','tools\verify-screen-touchpads-standalone-special.ps1')
function Get-Sources {
    @($files | ForEach-Object {$path=Join-Path $project $_;[ordered]@{path=$path;sha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}})
}
$receipt=[ordered]@{ok=$false;status='running';systemInputInjected=$false;virtualTargetStarted=$false;startedAtUtc=[DateTime]::UtcNow.ToString('o');sources=(Get-Sources)}
function Save-Receipt { $receipt | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $receiptPath -Encoding utf8 }
Save-Receipt
try {
    $vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
    if(!(Test-Path -LiteralPath $vcvars)){throw 'MSVC x64 BuildTools are required.'}
    $exe=Join-Path $ValidationRoot 'standalone-special.exe';$obj=Join-Path $ValidationRoot 'standalone-special.obj'
    $source=Join-Path $PSScriptRoot 'screen_touchpads_standalone_special_selftest.cpp'
    $cmd=Join-Path $ValidationRoot 'build-standalone-special.cmd'
    @"
@echo off
call "$vcvars" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DNDEBUG /DUNICODE /D_UNICODE /I"$project\native" /I"$project\deps\json" "$source" /Fo"$obj" /Fe"$exe" /link user32.lib gdi32.lib ole32.lib
"@ | Set-Content -LiteralPath $cmd -Encoding ascii
    & $cmd
    if($LASTEXITCODE -ne 0){throw 'Standalone special helper compilation failed.'}
    $report=Join-Path $ValidationRoot 'standalone-special-selftest.json'
    if(Test-Path -LiteralPath $report){Remove-Item -LiteralPath $report}
    & $exe $report
    $code=$LASTEXITCODE
    if(!(Test-Path -LiteralPath $report)){throw 'No fresh standalone special report.'}
    $r=Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    $receipt.cases=@($r.cases).Count
    $receipt.failedCases=@($r.cases | Where-Object {!$_.ok} | ForEach-Object {$_.name})
    if($code -ne 0 -or !$r.ok){throw 'Standalone special regression failed.'}
    Push-Location -LiteralPath $project
    try {
        & node (Join-Path $PSScriptRoot 'steam_live_script_embed.mjs') --check
        if($LASTEXITCODE -ne 0){throw 'Steam live script embed is stale.'}
        $steamReport=Join-Path $ValidationRoot 'steam-actions-selftest.json'
        & node (Join-Path $PSScriptRoot 'screen_standalone_special_actions_selftest.mjs') $steamReport | Out-Null
        if($LASTEXITCODE -ne 0){throw 'Steam standalone action regression failed.'}
        $steam=Get-Content -LiteralPath $steamReport -Raw | ConvertFrom-Json
        if(!$steam.ok){throw 'Steam standalone action report failed.'}
        $receipt.steamActionCases=$steam.passed
    } finally { Pop-Location }
    $after=Get-Sources
    for($i=0;$i -lt $after.Count;$i++){if($after[$i].sha256 -ne $receipt.sources[$i].sha256){throw "Source changed while testing: $($after[$i].path)"}}
    $receipt.helperSha256=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
    $receipt.ok=$true;$receipt.status='passed';$receipt.finishedAtUtc=[DateTime]::UtcNow.ToString('o');Save-Receipt
    Write-Output "STANDALONE_SPECIAL_VERIFIED $ValidationRoot"
} catch {
    $receipt.ok=$false;$receipt.status='failed';$receipt.error=$_.Exception.Message;$receipt.finishedAtUtc=[DateTime]::UtcNow.ToString('o');Save-Receipt
    throw
}
