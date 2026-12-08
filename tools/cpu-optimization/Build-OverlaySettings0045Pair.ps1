#requires -Version 7.4
[CmdletBinding(DefaultParameterSetName='Check')]
param(
    [Parameter(ParameterSetName='Check')][switch]$CheckOnly,
    [Parameter(Mandatory,ParameterSetName='Pair')][scriptblock]$UsePair,
    [Parameter(ParameterSetName='Pair')][scriptblock]$BeforeArm,
    [switch]$Current0046,
    [ValidateSet('OverlaySettings','GameLinkTracker','GameLinkFreshProjection','GameLinkReplyMove','GameLinkPacket','GameRulesDedup','MouseSampleCommit','MouseSampleCommit0046','FoldedForeground0046','SharedForeground0046','GameLinkDedup0046','AutoLibraryIndex0046','WriterStandbyGate0046')][string]$Candidate='OverlaySettings'
)
$ErrorActionPreference='Stop'
$workspace='G:\YeManCC-Work'
$mouse0046=$Candidate -ceq 'MouseSampleCommit0046'
$sharedForeground=$Candidate -ceq 'SharedForeground0046'
$gameLinkDedup0046=$Candidate -ceq 'GameLinkDedup0046'
$autoLibraryIndex=$Candidate -ceq 'AutoLibraryIndex0046'
$writerStandbyGate=$Candidate -ceq 'WriterStandbyGate0046'
$pinnedHeaderPair=$gameLinkDedup0046 -or $autoLibraryIndex
if($Current0046 -and !$gameLinkDedup0046){throw 'Current0046 pins are only for GameLinkDedup0046'}
$foldedForeground=$sharedForeground -or $Candidate -ceq 'FoldedForeground0046'
$release0046=$mouse0046 -or $foldedForeground
$frozen=Join-Path $workspace $(if($writerStandbyGate -or $autoLibraryIndex){'Build\Exports\20261208-025613-mainline-fast\Mainline'}elseif($Current0046){'Build\Exports\20261208-014209-mainline-fast\Mainline'}elseif($gameLinkDedup0046){'Build\Exports\20261208-011308-mainline-fast\Mainline'}elseif($release0046){'Build\Exports\20261207-100144-mainline-fast\Mainline'}else{'Build\Exports\20261206-123626-mainline-fast\Mainline'})
$source=Join-Path $frozen 'YeManCC-source\YeManCC'
$native=Join-Path $source 'native'
$base=Join-Path $frozen 'Build\App\Native'
$privateNative=$Candidate -ne 'OverlaySettings'
$freshProjection=$Candidate -eq 'GameLinkFreshProjection'
$replyMove=$Candidate -eq 'GameLinkReplyMove'
$packet=$Candidate -eq 'GameLinkPacket'
$rulesDedup=$Candidate -eq 'GameRulesDedup'
$mouseSample=$mouse0046 -or $Candidate -eq 'MouseSampleCommit'
$autoLayout=$foldedForeground -or $autoLibraryIndex
$layoutCheck=$mouseSample -or $autoLayout
$headerName=switch($Candidate){
    GameLinkTracker {'sleep_steam_capture.h'}
    GameLinkFreshProjection {'steam_game_tracker_facts.h'}
    GameLinkReplyMove {'steam_game_link_runtime.h'}
    GameLinkPacket {'steam_live_cdp.h'}
    GameLinkDedup0046 {'steam_live_cdp.h'}
    GameRulesDedup {'steam_game_link_runtime.h'}
    MouseSampleCommit {'ymcc_desktop_mouse.h'}
    MouseSampleCommit0046 {'ymcc_desktop_mouse.h'}
    FoldedForeground0046 {'mouse_mode_application_rules.h'}
    SharedForeground0046 {'mouse_mode_application_rules.h'}
    AutoLibraryIndex0046 {'mouse_mode_application_rules.h'}
    WriterStandbyGate0046 {'input_host_shared_power.h'}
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
# Historical experiments must not silently change with the product worktree.
function Read-PinnedGitBlob([string]$ref,[string]$expectedSha){
    $git=[Diagnostics.ProcessStartInfo]::new((Get-Command git -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source)
    $git.WorkingDirectory=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
    $git.UseShellExecute=$false;$git.RedirectStandardOutput=$true;$git.CreateNoWindow=$true
    foreach($arg in 'cat-file','blob',$ref){$git.ArgumentList.Add($arg)}
    $reader=[Diagnostics.Process]::Start($git)
    $buffer=[IO.MemoryStream]::new()
    try {
        $reader.StandardOutput.BaseStream.CopyTo($buffer)
        $reader.WaitForExit()
        if($reader.ExitCode -ne 0){throw "Pinned source blob is missing: $ref"}
        $bytes=$buffer.ToArray()
        if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -cne $expectedSha){throw "Pinned source blob drifted: $ref"}
        return ,$bytes
    } finally {$buffer.Dispose();$reader.Dispose()}
}
$historicalGameLinkSource='c7568ce4c1201c19116211b3faad06a43a493cc1'
if($release0046){
    $pins["$native\main.cpp"]='2A9DE0F94CE7E6AD3540F1110D0E3E43534078E608B0D41422A860309AA7F769'
    $pins["$base\YeManCC.exe"]='86111436A76ADFC2B4BE1EFE8628BFE7BD5C20A4A4F6F46CAB2BCC5E10E48AAE'
    $pins["$base\dsu_server.obj"]='CEDC5C6EFB2D705C6016B4C7FE5480662B56F74362CEDC7E284BE6DB345E3AA9'
    $pins["$base\steam_original_recovery_engine.obj"]='0E77D171DA032087DF7CDC8D06FA4F187A6B68D3FC3AEED29EAF1A2DFC4CECAC'
}
if($gameLinkDedup0046){
    $pins["$native\main.cpp"]='D9E935DA9B925E6FFA2B385CF2DC56D3FCB2F92EBD3EDAA88430CEC7D245C03C'
    $pins["$base\YeManCC.exe"]='86F531694988FDC663EE6BCD12DD4925AC1230E3A3A974F27949D21AD45116E5'
    $pins["$base\dsu_server.obj"]='654C38A83C6E004A2C0DCAB01F284CFA3092A291E29E815C9B8A9C6A03E5AA4A'
    $pins["$base\steam_original_recovery_engine.obj"]='E8358B5D5148008317E59A555673A0C1E5E6CBC7AD4AACE386A7D46A53B4DFEA'
    $pins["$base\app.res"]='60FD1E18037E75AABF1339C0D2C81DC127695FBE4E615BB7D9A1A9903622D7DC'
}
if($Current0046){
    $pins["$native\main.cpp"]='CE7B2FD56EC1CEABAA7500C21DBF4E9A598C561992DD665D13DF5516DCA332B7'
    $pins["$base\YeManCC.exe"]='48C12B0DB68517A5EA1C98776BF44F689288837520405C01858872A27EBF48B7'
    $pins["$base\dsu_server.obj"]='0D3821030ADB3C709A26314FA2DBB64067488B45DB2C78A37AB505D1D025890A'
    $pins["$base\steam_original_recovery_engine.obj"]='A1EF7A412527741A0D573466C3D7BD810AFEA4E9394864BF3B2FCD6D1D2C819B'
}
if($writerStandbyGate -or $autoLibraryIndex){
    $pins["$native\main.cpp"]='4C7E2325E76B4FA0B70D79CE0280D744A32B9822C8BF91AED5A41C5370228056'
    $pins["$base\YeManCC.exe"]='2FB5A7FB3B47524F8EF87A8DD3D0D6859CAD2B5438811636561EF19C386993CE'
    $pins["$base\native-build-identity.json"]='D59EAB5CE743D3C6B685BA708B943EEC54314A3D43878A9DFFE9FF1AFC41BA6B'
    $pins["$base\dsu_server.obj"]='4CD79D11A0F3579D4167684589B201A1431C6D8A092CFDC5D1C560E98284A038'
    $pins["$base\steam_original_recovery_engine.obj"]='79BF9C01C3306004EB0BEB204BF7A9C016D1348B6381AEB74A4967312E8D3BFC'
    $pins["$base\app.res"]='5AB293EF3DF7C3CB8110D71AB35381537FA76AD13D621A36DA7D0404E8037294'
    if($autoLibraryIndex){$pins["$native\game_library_blacklist_entries.h"]='ABE0615F4F20515BFEE0B4756F47E139B458B6ACDFA2611D3116C829DFC5FD62'}
}
if($Candidate -eq 'GameLinkTracker'){
    $pins["$native\$headerName"]='8F93A1A256449F376EDA3B4A1EF4AF1E1ACD51EA245AFBD1B7387D1EA76684D5'
    $pins[$mainline]='EF00922A944CDEDF60CB8FD4B85F8A925BA259247125A86191D581767C90C02A'
    $trackingName='sleep_steam_tracking.h'
    $trackingFrozen=Join-Path $native $trackingName
    $trackingMainline=Join-Path (Split-Path -Parent $mainline) $trackingName
    $pins[$trackingFrozen]='B12E81B20E4F6F0638352A092A7E61C97489B71C5A23D594EB2EE53F4260DFD1'
    $pins[$trackingMainline]='F6E8AFD2E6B0DA800FE49BC29E880658B5C8B22CFA07B6104BF18F883118AFF6'
}elseif($freshProjection){
    $candidateSha='10E808D9489A17870D6C894919042B8CDA620190318857A6CFF7553D8B29F182'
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
    $packetSourceSha='F088C166FA2E1DAA9C890BE94DB781CDBAAB09BCE8D6B37DF5B2734841FD6221'
}elseif($mouseSample){
    $pins["$native\$headerName"]=if($mouse0046){'8650D372F8D09CBA3DAEB7C8CE3C5B5B1ADC9581CBABC729CC56344ABED36E4F'}else{'C79FC3BC917C56FB15A01D67A4924F820A2990D3E7DA040230E119BBB2976E85'}
}elseif($gameLinkDedup0046){
    $dedupInputs=@{
        A=[ordered]@{'steam_game_tracker_facts.h'='10E808D9489A17870D6C894919042B8CDA620190318857A6CFF7553D8B29F182';
                     'steam_live_cdp.h'='F088C166FA2E1DAA9C890BE94DB781CDBAAB09BCE8D6B37DF5B2734841FD6221'};
        B=[ordered]@{'steam_game_tracker_facts.h'='BE0E4CA2FF3F9B78E565EACB5E5958F113E4C6C350480BE7EC4EB7F92C060C68';
                     'steam_live_cdp.h'='AB828425651C9EDF5A1AD2EEE25F8552C2004446A7BBC6266205C308BC915DF2'}
    }
    foreach($name in $dedupInputs.A.Keys){$pins["$native\$name"]=$dedupInputs.A[$name]}
}elseif($autoLibraryIndex){
    $dedupInputs=@{
        A=[ordered]@{'game_application_catalog.h'='297F3CB9B0899C4A2DD638AFDF6F0DDB8E2B5025025E3BD5194E1721698E6B54';
                     'mouse_mode_application_rules.h'='351707637141DAD4B40C7CDFB6C09EAE3DFCDEC4738AB40C50D12F7ADE9960F2'};
        B=[ordered]@{'game_application_catalog.h'='8978A0DDCF896B3518F52028D1D171E23017291398E254640EF3E068D1E3263F';
                     'mouse_mode_application_rules.h'='742C0C40FAF598BDBF9D17BC52F64A7CB68F9877C2928E85245EF2AEB4CE5A76'}
    }
    foreach($name in $dedupInputs.B.Keys){$pins["$native\$name"]=$dedupInputs.B[$name]}
}elseif($writerStandbyGate){
    $pins["$native\$headerName"]='7E8FF2BD610E42C5D2CAEC6AB1E6D978987CB0B23B57CBA8A33130319C94BCC3'
}elseif($foldedForeground){
    $pins["$native\$headerName"]='A1A0C9B6262F407D090DE0460066E78E10F28DD0B213EC265EF5F1B524D79E56'
    $foregroundHeaderCommit=if($sharedForeground){'fd27c02'}else{'5402c6c'}
    $foregroundHeaderSha=if($sharedForeground){'A5C20CD050354D7A76FAC75AA2081FFD5512560E14504AA2F120397850C17DD3'}else{'F73FDD417A38EE817DC691E41CD8650F998E8CE05781E0E5FB2A932D84A34D91'}
    $foregroundShared=[ordered]@{
        'mouse_mode_foreground.h'='DA30048ADA90547B06F5A90C0D4E429F3834FB7BA63D933C31A01477C3891139'
        'mouse_mode_policy.h'='3418A7CCB948B266D549689597BE420B7CF1E9386015CA33DB654374A10AF69D'
        'game_application_catalog.h'='297F3CB9B0899C4A2DD638AFDF6F0DDB8E2B5025025E3BD5194E1721698E6B54'
        'game_library_blacklist_entries.h'='ABE0615F4F20515BFEE0B4756F47E139B458B6ACDFA2611D3116C829DFC5FD62'
    }
    foreach($name in $foregroundShared.Keys){$pins["$native\$name"]=$foregroundShared[$name]}
}elseif(!$rulesDedup){
    $pins["$native\$headerName"]='09D28396953FE1964C8F854236B79B9AAD73FD584BF8A903C8E97737576C9891'
    $pins[$mainline]='EC0E57559629F0BB78EDBB64ADC3C096E1BBE874FA649D515B18B381538D0EBC'
}
if($layoutCheck){
    $diagnostics=Join-Path $native 'desktop_mouse_diagnostics.h'
    $layoutSource=Join-Path $PSScriptRoot 'Resolve-MouseSampleLayout.cpp'
    $pins[$diagnostics]=if($release0046 -or $autoLibraryIndex){'D3FD0CC31AD54B1A47408ED82A52699B9D8C6E65E9EDDCB8E180914D9B9CF95D'}else{Sha $diagnostics}
    $pins[$layoutSource]=Sha $layoutSource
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
if($writerStandbyGate){
    $commit='0f5c151697778baff52bee54f8eb69f25dec8a75'
    $encoding=[Text.UTF8Encoding]::new($false,$true)
    $frozenMain=$encoding.GetString([IO.File]::ReadAllBytes("$native\main.cpp"))
    $oldMain=$encoding.GetString((Read-PinnedGitBlob "${commit}^:native/main.cpp" 'DDAF01E55DDF3AFBFDEFE97933BFF06D61B7CB4FE8875C11B7686D78206690D2'))
    $newMain=$encoding.GetString((Read-PinnedGitBlob "${commit}:native/main.cpp" 'FF529B680A614F74BDF8C8A6C1DE3730BA171F1FEABF8046C8AC953E956EDBDD'))
    $writerPattern='(?m)^static bool sgVirtualWriterAllowedNow\(\) \{\r?\n[\s\S]*?^\}(?=\r?$)'
    $matchesBySource=@(foreach($text in $frozenMain,$oldMain,$newMain){
        $writerMatches=[regex]::Matches($text,$writerPattern)
        if($writerMatches.Count -ne 1){throw 'Writer standby function is not unique'}
        $writerMatches[0]
    })
    $frozenMatch=$matchesBySource[0];$oldMatch=$matchesBySource[1];$newMatch=$matchesBySource[2]
    $prior=$oldMatch.Value.Replace("`r`n","`n")
    $next=$newMatch.Value.Replace("`r`n","`n")
    if($next -cne $frozenMatch.Value.Replace("`r`n","`n") -or $prior -ceq $next -or
        $newMain.Remove($newMatch.Index,$newMatch.Length) -cne $oldMain.Remove($oldMatch.Index,$oldMatch.Length)){
        throw 'Writer standby Git diff or installed optimized function does not match'
    }
    if($frozenMatch.Value.Contains("`r`n")){$prior=$prior.Replace("`n","`r`n")}
    $writerBytes=$encoding.GetBytes($frozenMain.Remove($frozenMatch.Index,$frozenMatch.Length).Insert($frozenMatch.Index,$prior))
    $writerMainPins=@{A='5DD04819AFFDB6A85B05C40D1FF9A6C10142FA2BF663D5D3A874C8AFE5212B58';B=$pins["$native\main.cpp"]}
    if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($writerBytes)) -cne $writerMainPins.A){throw 'Projected writer standby main drifted'}
    $baselineSha=$pins["$native\$headerName"]; $candidateSha=$baselineSha
}
if($pinnedHeaderPair){
    $candidateCommit=if($autoLibraryIndex){'88137b95f5eb6b68789cb0dbff20b11e8f3c1198'}else{'8ac7b98876fc825b99b577a652c6509f69850993'}
    $dedupBytes=@{}
    if($autoLibraryIndex){
        # The installed export is already optimized (B). Reverse only the
        # two exact inputs in A and independently bind B to the pinned Git blobs.
        foreach($name in $dedupInputs.A.Keys){$dedupBytes[$name]=Read-PinnedGitBlob "${candidateCommit}^:native/$name" $dedupInputs.A[$name]}
        foreach($name in $dedupInputs.B.Keys){$null=Read-PinnedGitBlob "${candidateCommit}:native/$name" $dedupInputs.B[$name]}
    }else{
        foreach($name in $dedupInputs.B.Keys){$dedupBytes[$name]=Read-PinnedGitBlob "${candidateCommit}:native/$name" $dedupInputs.B[$name]}
    }
    $baselineSha=$dedupInputs.A[$headerName];$candidateSha=$dedupInputs.B[$headerName]
}
if($freshProjection){
    $utf8=[Text.UTF8Encoding]::new($false,$true)
    $candidateBytes=Read-PinnedGitBlob "${historicalGameLinkSource}:native/$headerName" $candidateSha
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
    $sourceText=$utf8.GetString((Read-PinnedGitBlob "${historicalGameLinkSource}:native/$headerName" $packetSourceSha))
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
        if($mouse0046){
            if($old[0].Value.Replace("`r`n","`n") -cne $newBlock){throw "Released mouse sample scope differs from mainline: $name"}
            $control=$old[0].Value
            foreach($edit in $edits){
                if([regex]::Matches($control,[regex]::Escape($edit.New)).Count -ne 1){throw "Released mouse sample edit not unique: $name"}
                $control=$control.Replace($edit.New,$edit.Old)
            }
            $restored=$control
            foreach($edit in $edits){
                if([regex]::Matches($restored,[regex]::Escape($edit.Old)).Count -ne 1){throw "Control mouse sample edit not unique: $name"}
                $restored=$restored.Replace($edit.Old,$edit.New)
            }
            if($restored -cne $old[0].Value){throw "Control mouse sample round trip failed: $name"}
            $mouseBytes[$name]=$encoding.GetBytes($frozenText.Remove($old[0].Index,$old[0].Length).Insert($old[0].Index,$control))
            $mousePins.A[$name]=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($mouseBytes[$name]))
            $mousePins.B[$name]=$pins[$frozenPath]
            continue
        }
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
if($foldedForeground){
    # The frozen header is byte-identical to 5402c6c^; port only its caller's
    # replacement and demand exact archived before/after function hashes.
    $encoding=[Text.UTF8Encoding]::new($false,$true)
    function TextSha([string]$text){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($encoding.GetBytes($text)))}
    $frozenMain=$encoding.GetString([IO.File]::ReadAllBytes("$native\main.cpp"))
    $scope=[regex]::Matches($frozenMain,'(?ms)^static ymcc::mousePolicy::Context mouseModeObserveForeground\(\) \{.*?(?=
static json sgGameRulesSnapshot)')
    $old='classifyApplicationFacts(context,image,'
    $new='classifyFoldedApplicationFacts(context,image,'
    if($scope.Count -ne 1 -or [regex]::Matches($frozenMain,[regex]::Escape($old)).Count -ne 1 -or
        [regex]::Matches($scope[0].Value,[regex]::Escape($old)).Count -ne 1 -or $frozenMain.Contains($new)){
        throw 'Folded foreground caller anchor changed'
    }
    $oldScope=$scope[0].Value.Replace("`r`n","`n")
    $newScope=$oldScope.Replace($old,$new)
    if((TextSha $oldScope) -cne '9747B79AC1347E61AFE9A4BEF52AE04C758136E2B22352BE479BDC02AD48E7FA' -or
       (TextSha $newScope) -cne '0BFB7FD7D47B5B8EF08278DFCFFCFDDABD0DBD60DEECF2E9DE5865752597910B'){
        throw 'Folded foreground caller differs outside 5402c6c'
    }
    $candidateMain=$frozenMain.Replace($old,$new)
    if($candidateMain.Replace($new,$old) -cne $frozenMain){throw 'Folded foreground caller round trip failed'}
    if($sharedForeground){
        $oldOverride='    context=applyAutoOverrides(std::move(context),image,g_mouseAutoRules.load(std::memory_order_acquire)->overrides);'
        $split='    const auto executable=foldedForegroundExecutable(image);'
        $apply='    applyAutoOverrideName(context,executable,!image.empty(),g_mouseAutoRules.load(std::memory_order_acquire)->overrides);'
        $oldClassify='const auto classification=classifyFoldedApplicationFacts(context,image,'
        $classify='const auto classification=image.empty()?ApplicationClassification{}:classifyExecutableFacts(context,executable,'
        if(@($oldOverride,$oldClassify | Where-Object { [regex]::Matches($newScope,[regex]::Escape($_)).Count -ne 1 }).Count){throw 'Shared foreground anchors changed'}
        $at=$candidateMain.IndexOf($oldOverride,[StringComparison]::Ordinal)+$oldOverride.Length
        $nl=if($candidateMain.Substring($at,2) -ceq "`r`n"){"`r`n"}else{"`n"}
        $sharedMain=$candidateMain.Replace($oldOverride,$split+$nl+$apply).Replace($oldClassify,$classify)
        $sharedScope=$newScope.Replace($oldOverride,$split+"`n"+$apply).Replace($oldClassify,$classify)
        if($sharedMain.Replace($split+$nl+$apply,$oldOverride).Replace($classify,$oldClassify) -cne $candidateMain -or
           (TextSha $sharedScope) -cne 'B96FDCCC8C2657319358FC7A347775DF7C4D825BB8130A4A5FAFB9901DE6FCDC' -or
           (TextSha $sharedMain) -cne 'C2412C4FBCFFFDF234E0CA8C0D0DDE64FD90BF1C23EA0EFCE3C03D131370AA96'){
            throw 'Shared foreground caller differs outside the pinned Auto changes'
        }
        $candidateMain=$sharedMain
    }
    $foregroundHeaderBytes=Read-PinnedGitBlob "${foregroundHeaderCommit}:native/$headerName" $foregroundHeaderSha
    $foregroundBytes=$encoding.GetBytes($candidateMain)
    $baselineSha=$pins["$native\$headerName"]
    $foregroundPins=@{A=[ordered]@{'main.cpp'=$pins["$native\main.cpp"]; $headerName=$baselineSha};
                      B=[ordered]@{'main.cpp'=(TextSha $candidateMain); $headerName=$foregroundHeaderSha}}
}
if($PSCmdlet.ParameterSetName -eq 'Check'){
    [pscustomobject]@{Status='CHECK_ONLY';PinnedInputs=$pins.Count;Scratch=$scratch;BuildStarted=$false;Candidate=$Candidate;
        BaselineHeaderSha256=$baselineSha;CandidateHeaderSha256=$(if($foldedForeground){$foregroundHeaderSha}elseif($writerStandbyGate -or $pinnedHeaderPair -or $freshProjection -or $replyMove -or $packet -or $rulesDedup -or $mouseSample){$candidateSha}else{$pins[$mainline]});
        GameRulesInputs=$rulePins;MouseSampleInputs=$mousePins;FoldedForegroundInputs=$foregroundPins;GameLinkDedupInputs=$(if($gameLinkDedup0046){$dedupInputs});AutoLibraryIndexInputs=$(if($autoLibraryIndex){$dedupInputs});WriterStandbyMainSha256=$writerMainPins;SourceExport=$frozen;BaselineExportExeSha256=$pins["$base\YeManCC.exe"]}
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
    if($layoutCheck){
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
        }elseif($foldedForeground){
            if($arm -ceq 'B'){
                [IO.File]::WriteAllBytes($main,$foregroundBytes)
                [IO.File]::WriteAllBytes($header,$foregroundHeaderBytes)
            }
            $armHeaderSha=$foregroundPins[$arm][$headerName]
            foreach($name in $foregroundPins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $foregroundPins[$arm][$name]){throw "Folded foreground arm input changed: $name"}
            }
        }elseif($mouseSample){
            if($mouse0046 -and $arm -ceq 'B'){
                foreach($name in $mouseBytes.Keys){Copy-Item -LiteralPath (Join-Path $native $name) -Destination (Join-Path $compileRoot $name) -Force}
            }elseif(($mouse0046 -and $arm -ceq 'A') -or (!$mouse0046 -and $arm -ceq 'B')){
                foreach($name in $mouseBytes.Keys){[IO.File]::WriteAllBytes((Join-Path $compileRoot $name),$mouseBytes[$name])}
            }
            $armHeaderSha=$mousePins[$arm][$headerName]
            foreach($name in $mousePins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $mousePins[$arm][$name]){throw "Mouse sample arm input changed: $name"}
            }
        }elseif($writerStandbyGate){
            if($arm -ceq 'A'){[IO.File]::WriteAllBytes($main,$writerBytes)}else{[IO.File]::Copy("$native\main.cpp",$main,$true)}
            if((Sha $main) -cne $writerMainPins[$arm]){throw "Writer standby main drifted before compile: $arm"}
            $armHeaderSha=$baselineSha
        }elseif($pinnedHeaderPair){
            if(($autoLibraryIndex -and $arm -ceq 'A') -or (!$autoLibraryIndex -and $arm -ceq 'B')){
                foreach($name in $dedupBytes.Keys){[IO.File]::WriteAllBytes((Join-Path $compileRoot $name),$dedupBytes[$name])}
            }elseif($autoLibraryIndex){
                foreach($name in $dedupInputs.B.Keys){[IO.File]::Copy((Join-Path $native $name),(Join-Path $compileRoot $name),$true)}
            }
            $armHeaderSha=$dedupInputs[$arm][$headerName]
        }elseif($freshProjection){
            if($arm -ceq 'A'){[IO.File]::WriteAllBytes($header,$baselineBytes);$armHeaderSha=$baselineSha}
            else{[IO.File]::WriteAllBytes($header,$candidateBytes);$armHeaderSha=$candidateSha}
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
        if($foldedForeground){
            foreach($name in $foregroundShared.Keys){
                $dest=Join-Path $compileRoot $name
                if($graph -notcontains $dest -or (Sha $dest) -cne $foregroundShared[$name]){throw "Unexpected folded foreground include in arm ${arm}: $name"}
            }
            foreach($name in $foregroundPins[$arm].Keys){
                if((Sha (Join-Path $compileRoot $name)) -cne $foregroundPins[$arm][$name]){throw "Folded foreground source changed during build: $name"}
            }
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
        if($foldedForeground){$pair[$arm] | Add-Member -NotePropertyName FoldedForegroundInputs -NotePropertyValue $foregroundPins[$arm]}
        if($layoutCheck){
            if((Sha (Join-Path $compileRoot 'desktop_mouse_diagnostics.h')) -cne $pins[$diagnostics]){throw 'Mouse diagnostic source drift'}
            $pdbHash=Sha $pdb
            $layoutLog=Join-Path $dir 'mouse-layout.log'
            Invoke-BuildTool $layoutTool @($exe) $layoutLog
            $layout=Get-Content -LiteralPath $layoutLog -Raw | ConvertFrom-Json -AsHashtable
            if((Sha $pdb) -cne $pdbHash -or (Sha $exe) -ine $receipt.nativeSha256 -or
                $layout.detailRva -le 0 -or $layout.countersRva -le 0){throw 'Invalid mouse layout receipt'}
            $layout.exeSha256=$receipt.nativeSha256
            $layout.pdbSha256=$pdbHash
            if($mouseSample){$pair[$arm] | Add-Member -NotePropertyName MouseSampleInputs -NotePropertyValue $mousePins[$arm]}
            $layoutName=if($autoLayout){'FoldedForegroundPdbProof'}else{'MouseSampleLayout'}
            $pair[$arm] | Add-Member -NotePropertyName $layoutName -NotePropertyValue $layout
        }
        if($Candidate -eq 'GameLinkTracker'){$pair[$arm] | Add-Member -NotePropertyName TrackingHeaderSha256 -NotePropertyValue $pins[$trackingFrom]}
        if($freshProjection){
            $pair[$arm] | Add-Member -NotePropertyName SharedParserHeaderSha256 -NotePropertyValue $sharedTrackerHeaders['sleep_steam_capture.h']
            $pair[$arm] | Add-Member -NotePropertyName SharedTrackingHeaderSha256 -NotePropertyValue $sharedTrackerHeaders['sleep_steam_tracking.h']
        }
        if($pinnedHeaderPair){
            foreach($name in $dedupInputs[$arm].Keys){
                $inputPath=Join-Path $compileRoot $name
                if((Sha $inputPath) -cne $dedupInputs[$arm][$name] -or @($graph | Where-Object {$_ -ieq $inputPath}).Count -ne 1){
                    throw "$Candidate selected input changed or was not compiled: $name"
                }
            }
            if($autoLibraryIndex){
                $entries=Join-Path $compileRoot 'game_library_blacklist_entries.h'
                if($graph -notcontains $entries -or (Sha $entries) -cne $pins["$native\game_library_blacklist_entries.h"]){
                    throw 'Auto library catalog entries changed or were not compiled'
                }
            }
            $inputProperty=if($autoLibraryIndex){'AutoLibraryIndexInputs'}else{'GameLinkDedupInputs'}
            $pair[$arm] | Add-Member -NotePropertyName $inputProperty -NotePropertyValue $dedupInputs[$arm]
        }
        if($writerStandbyGate){
            if((Sha $main) -cne $writerMainPins[$arm]){throw "Writer standby main drifted during compile: $arm"}
            if(@($graph | Where-Object {$_ -ieq $header}).Count -ne 1){throw "Writer standby shared power header not bound in arm $arm"}
            $pair[$arm] | Add-Member -NotePropertyName WriterStandbyMainSha256 -NotePropertyValue $writerMainPins[$arm]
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
