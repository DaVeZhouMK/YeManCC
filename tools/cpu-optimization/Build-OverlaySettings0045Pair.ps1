#requires -Version 7.4
[CmdletBinding(DefaultParameterSetName='Check')]
param(
    [Parameter(ParameterSetName='Check')][switch]$CheckOnly,
    [Parameter(Mandatory,ParameterSetName='Pair')][scriptblock]$UsePair,
    [Parameter(ParameterSetName='Pair')][scriptblock]$BeforeArm,
    [ValidateSet('OverlaySettings','GameLinkTracker','GameLinkFreshProjection','GameLinkReplyMove','GameLinkPacket','GameRulesDedup','MouseSampleCommit')][string]$Candidate='OverlaySettings'
)
$ErrorActionPreference='Stop'
$workspace='G:\YeManCC-Work'
$frozen=Join-Path $workspace 'Build\Exports\20261206-123626-mainline-fast\Mainline'
$source=Join-Path $frozen 'YeManCC-source\YeManCC'
$native=Join-Path $source 'native'
$base=Join-Path $frozen 'Build\App\Native'
$privateNative=$Candidate -ne 'OverlaySettings'
$freshProjection=$Candidate -eq 'GameLinkFreshProjection'
$replyMove=$Candidate -eq 'GameLinkReplyMove'
$packet=$Candidate -eq 'GameLinkPacket'
$rulesDedup=$Candidate -eq 'GameRulesDedup'
$mouseSample=$Candidate -eq 'MouseSampleCommit'
$headerName=switch($Candidate){
    GameLinkTracker {'sleep_steam_capture.h'}
    GameLinkFreshProjection {'steam_game_tracker_facts.h'}
    GameLinkReplyMove {'steam_game_link_runtime.h'}
    GameLinkPacket {'steam_live_cdp.h'}
    GameRulesDedup {'steam_game_link_runtime.h'}
    MouseSampleCommit {'ymcc_desktop_mouse.h'}
    default {'background_controller_ui_runtime.h'}
}
$mainline=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..\..\native\$headerName")).ProviderPath
$loader=Join-Path $source 'deps\webview2\build\native\x64\WebView2LoaderStatic.lib'
$identity=Join-Path $source 'tools\native_build_identity.mjs'
$pins=[ordered]@{
    "$native\main.cpp"='BA3A900F5D318712D2C81704F458672D98429CB23F3FB020F6A1122D36D57CAD'
    "$native\build_native.bat"='49378F62AA908403F4C549023A0E9BF9478432261BE4FFA322AD0BA6BFAA4C40'
    "$native\app.manifest"='DFF2CDC9B56E6456D8ADE50752900432D8ABADAA1CC30DDA99E4B3F678B101DF'
    "$base\YeManCC.exe"='9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
    "$base\dsu_server.obj"='043F65D63FB1ECE228F1C1E4DC8E8ECAAC578C2E519812C77B53637E94DF132E'
    "$base\steam_original_recovery_engine.obj"='DC8BF83B8744245B0D913D7324275775A3857D37F0C3498F13CBB68F4E96E9EA'
    "$base\app.res"='660B1831B3E83F13DD1AA1F0E7E2AFA25D91B088ADDF2FF6FB53AA6413ABC6D8'
    $loader='89C6B872783B8F6C3CEDBFF618ADB42082D455C615453AE10CFC753F1E8F25D8'
    $identity='60970FC3637C8F5BF408EC6A2E2D47565FFC8792EAAEC5FEFDD7519FCFB1F516'
}
function Sha([string]$path){ (Get-FileHash -LiteralPath $path).Hash }
if($Candidate -eq 'GameLinkTracker'){
    $pins["$native\$headerName"]='8F93A1A256449F376EDA3B4A1EF4AF1E1ACD51EA245AFBD1B7387D1EA76684D5'
    $pins[$mainline]='EF00922A944CDEDF60CB8FD4B85F8A925BA259247125A86191D581767C90C02A'
    $trackingName='sleep_steam_tracking.h'
    $trackingFrozen=Join-Path $native $trackingName
    $trackingMainline=Join-Path (Split-Path -Parent $mainline) $trackingName
    $pins[$trackingFrozen]='B12E81B20E4F6F0638352A092A7E61C97489B71C5A23D594EB2EE53F4260DFD1'
    $pins[$trackingMainline]='F6E8AFD2E6B0DA800FE49BC29E880658B5C8B22CFA07B6104BF18F883118AFF6'
}elseif($freshProjection){
    $pins[$mainline]='10E808D9489A17870D6C894919042B8CDA620190318857A6CFF7553D8B29F182'
    $sharedTrackerHeaders=[ordered]@{
        'sleep_steam_capture.h'='D1B58FCBB9FF9E67DCBEC26FD189C88DA0A6D085CD7264717C4318D8DC4AAA94'
        'sleep_steam_tracking.h'='8073678C9E972554B70C045D3641A36E95E24E0C346F6BF0C9859265F6415C81'
    }
    foreach($name in $sharedTrackerHeaders.Keys){$pins[(Join-Path (Split-Path -Parent $mainline) $name)]=$sharedTrackerHeaders[$name]}
}elseif($replyMove){
    $pins["$native\$headerName"]='F4E9F637D39AA9AB83CA3B675D05525FAA07CE469921718C7272466DFA917D9E'
}elseif($packet){
    $pins["$native\$headerName"]='42F8D31BF2861B400D9374A5822859F9D93A6B07804EED50DA1DA2C8561DE45C'
    $pins["$native\steam_live_script.h"]='FEE1784EF82028E4E3D756519B844EF3DFAFB7E2D8FB74EEC5C6983C916DBE3A'
    $pins[$mainline]='F088C166FA2E1DAA9C890BE94DB781CDBAAB09BCE8D6B37DF5B2734841FD6221'
}elseif($mouseSample){
    $pins["$native\$headerName"]='C79FC3BC917C56FB15A01D67A4924F820A2990D3E7DA040230E119BBB2976E85'
    $diagnostics=Join-Path $native 'desktop_mouse_diagnostics.h'
    $layoutSource=Join-Path $PSScriptRoot 'Resolve-MouseSampleLayout.cpp'
    $pins[$diagnostics]=Sha $diagnostics
    $pins[$layoutSource]=Sha $layoutSource
}elseif(!$rulesDedup){
    $pins["$native\$headerName"]='09D28396953FE1964C8F854236B79B9AAD73FD584BF8A903C8E97737576C9891'
    $pins[$mainline]='EC0E57559629F0BB78EDBB64ADC3C096E1BBE874FA649D515B18B381538D0EBC'
}
function Assert-Pins {
    foreach($path in $pins.Keys){if((Sha $path) -cne $pins[$path]){throw "Pinned build input changed: $path"}}
}
function Assert-Space {
    if([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt 55GB){throw 'G: build reserve below 55 GiB'}
}
function Assert-Ordinary([string]$path){
    for($entry=Get-Item -LiteralPath $path -Force;$entry;$entry=$entry.Parent){
        if($entry -isnot [IO.DirectoryInfo] -or $entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)){
            throw "Invalid or linked build directory: $path"
        }
    }
}
function Invoke-BuildTool([string]$tool,[string[]]$argv,[string]$log){
    Assert-Space
    & $tool @argv *> $log
    if($LASTEXITCODE){
        $code=$LASTEXITCODE
        $errors=@(Select-String -LiteralPath $log -Pattern '\b(?:fatal )?error [A-Z]+[0-9]+:' | Select-Object -First 12 -ExpandProperty Line)
        if(!$errors.Count){$errors=@(Get-Content -LiteralPath $log -Tail 12)}
        throw "$(Split-Path -Leaf $tool) exited ${code}: $($errors -join "`n")"
    }
}

Assert-Pins
if($freshProjection){
    $utf8=[Text.UTF8Encoding]::new($false,$true)
    $candidateBytes=[IO.File]::ReadAllBytes($mainline)
    $baseline=$utf8.GetString($candidateBytes)
    foreach($edit in @(
        @('const ymcc::sleepsteam::TrackerTextLines lines(*observation.bytes);','auto lines=tracker_detail::sourceLines(*observation.bytes);'),
        @('if (binding.status != "tracked" || !binding.exactPath || !binding.line) {','if (binding.status != "tracked" || !binding.exactPath || !binding.line || binding.line > lines.size()) {'),
        @('*startup={tracker_detail::sourceLines(*observation.bytes),std::move(inventories)};','*startup={std::move(lines),std::move(inventories)};')
    )){
        if([regex]::Matches($baseline,[regex]::Escape($edit[0])).Count -ne 1){throw "Fresh projection arm anchor changed: $($edit[0])"}
        $baseline=$baseline.Replace($edit[0],$edit[1])
    }
    $baselineBytes=$utf8.GetBytes($baseline)
    $baselineSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($baselineBytes))
}
if($replyMove){
    # Port only the verified response handoff hunk to the pinned export.
    $utf8=[Text.UTF8Encoding]::new($false,$true)
    $baselineBytes=[IO.File]::ReadAllBytes("$native\$headerName")
    $baseline=$utf8.GetString($baselineBytes)
    $sourceText=$utf8.GetString([IO.File]::ReadAllBytes($mainline))
    $blockPattern='(?ms)^                    (?:const auto read|auto reply)=SleepSteamRecovery::liveRequest\(client,\{\{"operation","sleep\.inspect"\}.*?(?=^                \}else detail\["steamUI"\])'
    $old=[regex]::Matches($baseline,$blockPattern);$new=[regex]::Matches($sourceText,$blockPattern)
    if($old.Count -ne 1 -or $new.Count -ne 1){throw 'Reply ownership block is not unique'}
    function ReplyBlockHash([string]$text){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($utf8.GetBytes($text.Replace("`r`n","`n"))))}
    if((ReplyBlockHash $old[0].Value) -cne '1794712B85647B6D028D7CD56FDA1AFDC0D3D71EEC308C248E5CC39954A3A45E' -or
       (ReplyBlockHash $new[0].Value) -cne '9EB2E251EC4CBDDF8F46571EA1EEF71F1C9FD0FC7D2344713490933F1885A213'){throw 'Reply ownership block changed'}
    $newline=if($old[0].Value.Contains("`r`n")){"`r`n"}else{"`n"}
    $ported=$new[0].Value -replace '\r?\n',$newline
    $candidateBytes=$utf8.GetBytes($baseline.Remove($old[0].Index,$old[0].Length).Insert($old[0].Index,$ported))
    $baselineSha=$pins["$native\$headerName"]
    $candidateSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($candidateBytes))
}
if($packet){
    $utf8=[Text.UTF8Encoding]::new($false,$true)
    $baselineBytes=[IO.File]::ReadAllBytes("$native\$headerName")
    $portedSource=$utf8.GetString($baselineBytes)
    $sourceText=$utf8.GetString([IO.File]::ReadAllBytes($mainline))
    $newline=if($portedSource.Contains("`r`n")){"`r`n"}else{"`n"}
    foreach($pattern in @(
        '(?ms)^// Both pieces use the same JSON string encoder.*?(?=^// One conservative classification)',
        '(?ms)^        \} else if \(!lightGamepadLease && runningLinkRead\) \{.*?(?=^        \} else \{)'
    )){
        $matchesInSource=[regex]::Matches($sourceText,$pattern)
        if($matchesInSource.Count -ne 1){throw 'Packet insert is not unique in mainline'}
        $insert=$matchesInSource[0]
        $anchor=($sourceText.Substring($insert.Index+$insert.Length) -split '\r?\n',3)[0]
        $anchorPattern=if($pattern.Contains('lightGamepadLease')){'(?m)^            message \+= "\}\}";\r?\n(?='+[regex]::Escape($anchor)+')'}else{[regex]::Escape($anchor)}
        $anchors=[regex]::Matches($portedSource,$anchorPattern)
        if($anchors.Count -ne 1){throw 'Packet port anchor is not unique in export'}
        $index=$anchors[0].Index
        if($pattern.Contains('lightGamepadLease')){$index+=$anchors[0].Length}
        $portedSource=$portedSource.Insert($index,($insert.Value -replace '\r?\n',$newline))
    }
    $baselineSha=$pins["$native\$headerName"]
    $candidateBytes=$utf8.GetBytes($portedSource)
    $candidateSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($candidateBytes))
}
Assert-Space
$scratch=Join-Path $workspace 'Scratch'
Assert-Ordinary $scratch
$vc='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207'
$kit='C:\Program Files (x86)\Windows Kits\10'
$sdk='10.0.26100.0'
$bin=Join-Path $vc 'bin\Hostx64\x64'
$inc=Join-Path $kit "Include\$sdk"
$lib=Join-Path $kit "Lib\$sdk"
$node=Join-Path $workspace 'Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
$mt=Join-Path $kit "bin\$sdk\x64\mt.exe"
foreach($tool in $node,$mt,"$bin\cl.exe","$bin\link.exe"){
    if(!(Test-Path -LiteralPath $tool -PathType Leaf)){throw "Missing build tool: $tool"}
}
if($rulesDedup){
    $projector=Join-Path $PSScriptRoot 'project-game-rules-pair.mjs'
    $mainlineNative=Split-Path -Parent $mainline
    $ruleProjection=& $node $projector $native $mainlineNative
    if($LASTEXITCODE){throw 'Game-rule projection preflight failed'}
    $rulePins=$ruleProjection | ConvertFrom-Json -AsHashtable
    $baselineSha=$rulePins.A[$headerName]
    $candidateSha=$rulePins.B[$headerName]
}
if($mouseSample){
    $encoding=[Text.UTF8Encoding]::new($false,$true)
    $scope=[ordered]@{
        'main.cpp'='(?ms)^static void desktopMousePhysicalFrame\(const XINPUT_GAMEPAD& pad,.*?^\}'
        $headerName='(?ms)^struct SampleCadence \{.*?^\};'
    }
    $reverse=@(
        @{New='cadence.accepted(frame,session,admission);'; Old='cadence.accepted(frame,session,interest);'},
        @{New='unsigned activeSticks=0;std::uint32_t buttons=0;'; Old='unsigned activeSticks=0;'},
        @{New='sticks,buttons};'; Old='sticks};'},
        @{New='const Admission& admission) noexcept'; Old='StickInterest interest) noexcept'},
        @{New='buttons_=admission.buttons;sticks_=admission.activeSticks;'; Old='buttons_=f.live?digital(f.pad):0;sticks_=f.live?interest.activeMask(f.pad):0;'}
    )
    $mouseBytes=[ordered]@{}
    $mousePins=@{A=[ordered]@{};B=[ordered]@{}}
    foreach($name in $scope.Keys){
        $frozenPath=Join-Path $native $name
        $currentPath=Join-Path (Split-Path -Parent $mainline) $name
        $frozenText=$encoding.GetString([IO.File]::ReadAllBytes($frozenPath))
        $old=[regex]::Matches($frozenText,$scope[$name])
        $current=[regex]::Matches($encoding.GetString([IO.File]::ReadAllBytes($currentPath)),$scope[$name])
        if($old.Count -ne 1 -or $current.Count -ne 1){throw "Mouse sample source scope not unique: $name"}
        $newBlock=$current[0].Value.Replace("`r`n","`n")
        $reversed=$newBlock
        $edits=if($name -ceq 'main.cpp'){@($reverse[0])}else{$reverse[1..4]}
        foreach($edit in $edits){
            if([regex]::Matches($reversed,[regex]::Escape($edit.New)).Count -ne 1){throw "Mouse sample edit not unique: $name"}
            $reversed=$reversed.Replace($edit.New,$edit.Old)
        }
        if($reversed -cne $old[0].Value.Replace("`r`n","`n")){throw "Mouse sample scope differs outside the approved edits: $name"}
        # Patch individual tokens on the frozen bytes, preserving mixed line endings.
        $ported=$old[0].Value
        foreach($edit in $edits){
            if([regex]::Matches($ported,[regex]::Escape($edit.Old)).Count -ne 1){throw "Mouse sample baseline edit not unique: $name"}
            $ported=$ported.Replace($edit.Old,$edit.New)
        }
        if($ported.Replace("`r`n","`n") -cne $newBlock){throw "Mouse sample projection differs from mainline: $name"}
        $mouseBytes[$name]=$encoding.GetBytes($frozenText.Remove($old[0].Index,$old[0].Length).Insert($old[0].Index,$ported))
        $mousePins.A[$name]=$pins[$frozenPath]
        $mousePins.B[$name]=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($mouseBytes[$name]))
    }
    $baselineSha=$mousePins.A[$headerName]
    $candidateSha=$mousePins.B[$headerName]
}
if($PSCmdlet.ParameterSetName -eq 'Check'){
    [pscustomobject]@{Status='CHECK_ONLY';PinnedInputs=$pins.Count;Scratch=$scratch;BuildStarted=$false;Candidate=$Candidate;
        BaselineHeaderSha256=$baselineSha;CandidateHeaderSha256=$(if($replyMove -or $packet -or $rulesDedup -or $mouseSample){$candidateSha}else{$pins[$mainline]});
        GameRulesInputs=$rulePins;MouseSampleInputs=$mousePins}
    return
}

$run=[IO.Directory]::CreateDirectory((Join-Path $scratch ('CK3-SealedPair-'+[guid]::NewGuid().ToString('N')))).FullName
$environment=@{TEMP=$run;TMP=$run;CL=$null;_CL_=$null;LINK=$null;_LINK_=$null;VSLANG='1033';VCTIP_NO_TELEMETRY='1';
    INCLUDE="$vc\include;$inc\um;$inc\shared;$inc\ucrt;$inc\winrt;$inc\cppwinrt";LIB="$vc\lib\x64;$lib\ucrt\x64;$lib\um\x64"}
$previous=@{}
try {
    foreach($key in $environment.Keys){
        $previous[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
        [Environment]::SetEnvironmentVariable($key,$environment[$key],'Process')
    }
    $compileRoot=$run
    if($privateNative){
        # The tracker header is included indirectly. Keep the frozen include
        # layout so every parent selects the same private header in both arms.
        foreach($name in 'native','capabilities'){
            $tree=Join-Path $source $name
            Assert-Ordinary $tree
            if(@(Get-ChildItem -LiteralPath $tree -Recurse -Force -Attributes ReparsePoint).Count){throw "Linked frozen input: $tree"}
            Copy-Item -LiteralPath $tree -Destination (Join-Path $run $name) -Recurse
        }
        $compileRoot=Join-Path $run 'native'
        if($freshProjection){
            foreach($name in $sharedTrackerHeaders.Keys){
                $dest=Join-Path $compileRoot $name
                Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $mainline) $name) -Destination $dest -Force
                if((Sha $dest) -cne $sharedTrackerHeaders[$name]){throw "Shared Tracker header copy changed: $name"}
            }
        }
    }else{
        Copy-Item -LiteralPath "$native\main.cpp" -Destination $compileRoot
    }
    $main=Join-Path $compileRoot 'main.cpp'
    $header=Join-Path $compileRoot $headerName
    $marker=Join-Path $run 'native-build-identity.generated.h'
    $object=Join-Path $run 'main.obj'
    if((Sha $main) -cne $pins["$native\main.cpp"]){throw 'Main translation unit copy changed'}
    $compile=@('/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/bigobj','/DNDEBUG','/DUNICODE','/D_UNICODE','/Z7',
        '/DYMCC_SCREEN_NATIVE_INPUT_CANDIDATE=1','/DYMCC_ROG_FSE_EXPERIMENTS=0','/DYMCC_ROG_FSE_DIAGNOSTICS=0',
        '/DYMCC_MSI_HOST_STAGE_DIAGNOSTIC','/DYMCC_MSI_VISIBILITY_DIAGNOSTIC','/DYMCC_MSI_USB_NAME_ORIGIN_DIAGNOSTIC',
        '/DYMCC_MSI_VISIBILITY_RAW_DIAGNOSTIC','/DYMCC_MSI_VISIBILITY_WAKE_DIAGNOSTIC','/showIncludes','/c',$main,
        "/FI$marker","/I$native","/I$source\deps\webview2\build\native\include","/I$source\deps\json","/I$inc\cppwinrt","/Fo$object")
    $pair=[ordered]@{}
    $graphA=$null
    if($mouseSample){
        $layoutTool=Join-Path $run 'Resolve-MouseSampleLayout.exe'
        Invoke-BuildTool "$bin\cl.exe" @('/nologo','/std:c++20','/utf-8','/EHsc','/O2','/W4','/WX',"/I$native",
            "/Fo$run\mouse-layout.obj","/Fe$layoutTool",$layoutSource,'/link','/incremental:no','dbghelp.lib') "$run\layout-build.log"
    }
    foreach($arm in 'A','B'){
        if($BeforeArm){$null=& $BeforeArm $arm}
        Write-Host "Building frozen $Candidate arm $arm"
        $dir=[IO.Directory]::CreateDirectory((Join-Path $run $arm)).FullName
        $exe=Join-Path $dir 'YeManCC.exe'
        $pdb=Join-Path $dir 'YeManCC.pdb'
        $seal=Join-Path $dir 'native-build-identity.json'
        if($rulesDedup){
            if($arm -ceq 'B'){
                $applied=& $node $projector $native $mainlineNative $compileRoot
                if($LASTEXITCODE -or $applied -cne $ruleProjection){throw 'Private game-rule projection changed'}
            }
            $armHeaderSha=$rulePins[$arm][$headerName]
            foreach($name in $rulePins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $rulePins[$arm][$name]){throw "Game-rule arm input changed: $name"}
            }
        }elseif($mouseSample){
            if($arm -ceq 'B'){
                foreach($name in $mouseBytes.Keys){[IO.File]::WriteAllBytes((Join-Path $compileRoot $name),$mouseBytes[$name])}
            }
            $armHeaderSha=$mousePins[$arm][$headerName]
            foreach($name in $mousePins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $mousePins[$arm][$name]){throw "Mouse sample arm input changed: $name"}
            }
        }elseif($freshProjection){
            if($arm -ceq 'A'){[IO.File]::WriteAllBytes($header,$baselineBytes);$armHeaderSha=$baselineSha}
            else{[IO.File]::WriteAllBytes($header,$candidateBytes);$armHeaderSha=$pins[$mainline]}
        }elseif($replyMove -or $packet){
            if($arm -ceq 'A'){[IO.File]::WriteAllBytes($header,$baselineBytes);$armHeaderSha=$baselineSha}
            else{[IO.File]::WriteAllBytes($header,$candidateBytes);$armHeaderSha=$candidateSha}
        }else{
            $from=if($arm -ceq 'A'){"$native\$headerName"}else{$mainline}
            Copy-Item -LiteralPath $from -Destination $header -Force
            $armHeaderSha=$pins[$from]
        }
        if((Sha $header) -cne $armHeaderSha){throw "Arm $arm header copy changed"}
        if($Candidate -eq 'GameLinkTracker'){
            $trackingFrom=if($arm -ceq 'A'){$trackingFrozen}else{$trackingMainline}
            $trackingHeader=Join-Path $compileRoot $trackingName
            Copy-Item -LiteralPath $trackingFrom -Destination $trackingHeader -Force
            if((Sha $trackingHeader) -cne $pins[$trackingFrom]){throw "Arm $arm tracking header copy changed"}
        }
        Invoke-BuildTool $node @($identity,'prepare',$dir) "$dir\prepare.log"
        Copy-Item -LiteralPath "$dir\native-build-identity.generated.h" -Destination $marker -Force
        $clLog=Join-Path $dir 'compile.log'
        Invoke-BuildTool "$bin\cl.exe" $compile $clLog
        $graph=@(Get-Content -LiteralPath $clLog | ForEach-Object {
            if($_ -match '^Note: including file:\s*(.+)$'){[IO.Path]::GetFullPath($Matches[1])}
        })
        $selected=@($graph | Where-Object {(Split-Path -Leaf $_) -ieq $headerName})
        if($selected.Count -ne 1 -or $selected[0] -ine $header){throw "Unexpected selected header in arm $arm"}
        if($rulesDedup){
            $recovery=Join-Path $compileRoot 'sleep_steam_recovery.h'
            $loaded=@($graph | Where-Object {(Split-Path -Leaf $_) -ieq 'sleep_steam_recovery.h'})
            if($loaded.Count -ne 1 -or $loaded[0] -ine $recovery){throw "Unexpected game-rule recovery header in arm $arm"}
        }
        if($Candidate -eq 'GameLinkTracker'){
            $trackingSelected=@($graph | Where-Object {(Split-Path -Leaf $_) -ieq $trackingName})
            if($trackingSelected.Count -ne 1 -or $trackingSelected[0] -ine $trackingHeader){throw "Unexpected tracking header in arm $arm"}
        }
        if($freshProjection){
            foreach($name in $sharedTrackerHeaders.Keys){
                $dest=Join-Path $compileRoot $name
                $loaded=@($graph | Where-Object {(Split-Path -Leaf $_) -ieq $name})
                if($loaded.Count -ne 1 -or $loaded[0] -ine $dest -or (Sha $dest) -cne $sharedTrackerHeaders[$name]){throw "Unexpected shared Tracker include in arm ${arm}: $name"}
            }
        }
        if($privateNative -and @($graph | Where-Object {$_.StartsWith($native+'\',[StringComparison]::OrdinalIgnoreCase)}).Count){
            throw "Arm $arm mixed private and frozen native includes"
        }
        $fingerprint=[string]::Join("`n",$graph)
        if($arm -ceq 'A'){$graphA=$fingerprint}elseif($graphA -cne $fingerprint){throw 'Compiler include sequences differ'}
        $link=@('/NOLOGO','/SUBSYSTEM:WINDOWS','/MACHINE:X64','/DEBUG:FULL','/INCREMENTAL:NO','/OPT:REF','/OPT:ICF',
            '/PDBALTPATH:YeManCC.pdb',"/PDB:$pdb","/OUT:$exe",$object,"$base\dsu_server.obj","$base\steam_original_recovery_engine.obj",
            "$base\app.res",$loader,"$lib\um\x64\WindowsApp.lib",'user32.lib','gdi32.lib','shell32.lib','shlwapi.lib',
            'ole32.lib','oleaut32.lib','uuid.lib','dwmapi.lib','winhttp.lib','advapi32.lib','shcore.lib','version.lib','psapi.lib',
            'PowrProf.lib','ws2_32.lib','bcrypt.lib')
        Invoke-BuildTool "$bin\link.exe" $link "$dir\link.log"
        Invoke-BuildTool $mt @('-manifest',"$native\app.manifest","-outputresource:$exe;#1") "$dir\manifest.log"
        if((Sha $marker) -cne (Sha "$dir\native-build-identity.generated.h") -or (Sha $header) -cne $armHeaderSha){throw 'Compile inputs changed'}
        if($rulesDedup){
            foreach($name in $rulePins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $rulePins[$arm][$name]){throw "Game-rule source changed during build: $name"}
            }
        }
        if($mouseSample){
            foreach($name in $mousePins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $mousePins[$arm][$name]){throw "Mouse sample source changed during build: $name"}
            }
        }
        if($Candidate -eq 'GameLinkTracker' -and (Sha $trackingHeader) -cne $pins[$trackingFrom]){throw 'Tracking header changed during build'}
        Invoke-BuildTool $node @($identity,'seal',$dir,$exe) "$dir\seal.log"
        $receipt=Get-Content -LiteralPath $seal -Raw | ConvertFrom-Json
        if((Sha $exe) -ine $receipt.nativeSha256){throw "Arm $arm EXE seal mismatch"}
        $pair[$arm]=[pscustomobject]@{Exe=$exe;Identity=$seal;Pdb=$pdb;BuildId=$receipt.nativeBuildId;
            ExeSha256=$receipt.nativeSha256;HeaderSha256=$armHeaderSha;IncludeEvents=$graph.Count}
        if($rulesDedup){$pair[$arm] | Add-Member -NotePropertyName GameRulesInputs -NotePropertyValue $rulePins[$arm]}
        if($mouseSample){
            if((Sha (Join-Path $compileRoot 'desktop_mouse_diagnostics.h')) -cne $pins[$diagnostics]){throw 'Mouse diagnostic source drift'}
            $pdbHash=Sha $pdb
            $layoutLog=Join-Path $dir 'mouse-layout.log'
            Invoke-BuildTool $layoutTool @($exe) $layoutLog
            $layout=Get-Content -LiteralPath $layoutLog -Raw | ConvertFrom-Json -AsHashtable
            if((Sha $pdb) -cne $pdbHash -or (Sha $exe) -ine $receipt.nativeSha256 -or
                $layout.detailRva -le 0 -or $layout.countersRva -le 0){throw 'Invalid mouse layout receipt'}
            $layout.exeSha256=$receipt.nativeSha256
            $layout.pdbSha256=$pdbHash
            $pair[$arm] | Add-Member -NotePropertyName MouseSampleInputs -NotePropertyValue $mousePins[$arm]
            $pair[$arm] | Add-Member -NotePropertyName MouseSampleLayout -NotePropertyValue $layout
        }
        if($Candidate -eq 'GameLinkTracker'){$pair[$arm] | Add-Member -NotePropertyName TrackingHeaderSha256 -NotePropertyValue $pins[$trackingFrom]}
        if($freshProjection){
            $pair[$arm] | Add-Member -NotePropertyName SharedParserHeaderSha256 -NotePropertyValue $sharedTrackerHeaders['sleep_steam_capture.h']
            $pair[$arm] | Add-Member -NotePropertyName SharedTrackingHeaderSha256 -NotePropertyValue $sharedTrackerHeaders['sleep_steam_tracking.h']
        }
        [IO.File]::Delete($object)
    }
    if($pair.A.BuildId -ceq $pair.B.BuildId -or $pair.A.ExeSha256 -ceq $pair.B.ExeSha256){throw 'Arms do not have distinct sealed identities'}
    Assert-Pins
    # The measurement callback uses the caller's runtime environment, not the compiler's scratch paths.
    foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
    & $UsePair $pair
} finally {
    foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}
    Assert-Ordinary $run
    if((Resolve-Path -LiteralPath $run).ProviderPath -cne $run -or (Split-Path -Parent $run) -ine $scratch -or
        (Split-Path -Leaf $run) -cnotmatch '^CK3-SealedPair-[0-9a-f]{32}$' -or
        @(Get-ChildItem -LiteralPath $run -Recurse -Force -Attributes ReparsePoint).Count){throw "Unexpected scratch tree: $run"}
    [IO.Directory]::Delete($run,$true)
}
