[CmdletBinding()]
param([string]$ValidationRoot='G:\YeManCC-Work\Mainline\Build\Validation\TrainerCyberpunkTitleFix-20261015')
$ErrorActionPreference='Stop'
Import-Module (Join-Path (Split-Path $PSScriptRoot) 'PowerControl/Trainer/TrainerBackend.psm1') -Force -DisableNameChecking
$module=Get-Module TrainerBackend
$testRoot=Join-Path $ValidationRoot ('shared-target-tests-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$exe=Join-Path $testRoot 'Cyberpunk2077.exe';$db=Join-Path $testRoot 'db';$gate=Join-Path $testRoot 'game-target.json'
[IO.Directory]::CreateDirectory($db)|Out-Null;[IO.File]::WriteAllText($exe,'Never execute; identity fixture')
$rows=@(@{en_US='Cyberpunk 2077';zh_CN='赛博朋克 2077';steam_id=1091500},@{en_US='Cyberpunk 2078';zh_CN='赛博朋克 2078';steam_id=1091501},@{en_US='Dead by Daylight';steam_id=381210})
function Json([string]$path,$value){[IO.File]::WriteAllText($path,(ConvertTo-Json -InputObject $value -Depth 10),[Text.UTF8Encoding]::new($false))}
Json (Join-Path $db 'translations.json') $rows
& $module {param($p,$g)$script:titleObservation=@{pid=35788;created='134365342855297510';path=$p;title='Cyberpunk 2077 (C) 2020 by CD Projekt RED'};$script:TrainerGameTargetPath=$g;function script:Get-TrainerProcessObservation([int]$ProcessId,[bool]$RequireTitle=$true){return $script:titleObservation}} $exe $gate
function Gate([hashtable]$Extra=@{}){$t=@{valid=$true;pid=35788;processCreated='134365342855297510';path=$exe;title='Cyberpunk 2077 (C) 2020 by CD Projekt RED';name='cyberpunk2077';generation=1;lastSeen=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()};foreach($k in $Extra.Keys){$t[$k]=$Extra[$k]};Json $gate $t}
Gate
$checks=[Collections.Generic.List[object]]::new()
function Assert($value,[string]$message='assertion failed'){if(-not $value){throw $message}}
function Reject([scriptblock]$body){$rejected=$false;try{& $body|Out-Null}catch{$rejected=$true};Assert $rejected 'Expected rejection'}
function Check([string]$name,[scriptblock]$body){try{& $body;$checks.Add(@{name=$name;ok=$true});Write-Output ('PASS '+$name)}catch{$checks.Add(@{name=$name;ok=$false;error=$_.Exception.Message});Write-Output ('FAIL '+$name+': '+$_.Exception.Message)}}
function Identity([string]$name='cyberpunk2077'){Resolve-TrainerIdentity $name $exe $db @{games=@{}} (Join-Path $testRoot 'no-library') 35788 '134365342855297510'}
Check '2077 consumes the same fresh native game-target as the top menu' {$r=Identity;Assert ($r.method -eq 'ymcc-game-target' -and $r.steamAppId -eq '1091500' -and $r.snapshotPath -eq $gate)}
Check 'canonical name and executable stem share the admitted target' {$r=Identity 'Cyberpunk 2077';Assert ($r.steamAppId -eq '1091500')}
Check 'another sequel cannot borrow the selected target' {Reject {Identity 'Cyberpunk 2078'}}
Check 'an expansion cannot borrow the selected base-game identity' {Reject {Identity 'Cyberpunk 2077 Phantom Liberty'}}
Check 'wrong birth remains rejected with the correct game name' {Reject {Resolve-TrainerIdentity 'cyberpunk2077' $exe $db @{games=@{}} (Join-Path $testRoot 'none') 35788 '134365342855297511'}}
Check 'raw copyright title remains diagnostic evidence' {$r=Identity;Assert ($r.windowTitle -ceq 'Cyberpunk 2077 (C) 2020 by CD Projekt RED' -and $r.gameName -eq 'cyberpunk2077')}
Check 'a missing shared snapshot cannot start a second recognizer' {[IO.File]::Delete($gate);try{Reject {Identity}}finally{Gate}}
Check 'expired snapshot is rejected even while its process is running' {Gate @{lastSeen=([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-11000)};try{Reject {Identity}}finally{Gate}}
Check 'future timestamp does not grant an indefinite target lease' {Gate @{lastSeen=([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+60000)};try{Reject {Identity}}finally{Gate}}
Check 'revoked target and changed tuple cannot lend their identity' {foreach($x in @(@{valid=$false},@{pid=35789},@{processCreated='134365342855297511'},@{path=($exe+'.other')},@{generation=0})){Gate $x;try{Reject {Identity}}finally{Gate}}}
Check 'the shared top policy preserves legitimate by in titles' {Gate @{title='Dead by Daylight';name='shipping'};try{$r=Identity 'Dead by Daylight';Assert ($r.steamAppId -eq '381210');Reject {Identity 'Dead'}}finally{Gate}}
Check 'shared copyright and launch-mode cleanup agrees with top naming' {foreach($title in @('Cyberpunk 2077 (c) 2020','Cyberpunk 2077 [C] 2020 by CD Projekt RED','Cyberpunk 2077 © 2020 by CD Projekt RED','Cyberpunk 2077 Copyright 2020 by CD Projekt RED','Cyberpunk 2077 - DX12')){Gate @{title=$title;name='shipping'};try{$r=Identity;Assert ($r.steamAppId -eq '1091500') $title}finally{Gate}}}
Check 'publisher words without copyright are not stripped' {Gate @{title='Cyberpunk 2077 by Another Game';name='shipping'};try{Reject {Identity}}finally{Gate}}
Check 'titleless admitted games can use their existing top process name' {Gate @{title=''};try{$r=Identity;Assert ($r.method -eq 'ymcc-game-target')}finally{Gate}}
Check 'D2R without Steam ID needs a unique installed editor resource and exact live title' {
 $name='Diablo II: Resurrected';$resource='GCM/GCM Trainers/Diablo II_Resurrected Character Editor [DoZerg].exe'
 $game=Join-Path $testRoot 'D2R.exe';[IO.File]::WriteAllText($game,'inert')
 $library=Join-Path $testRoot 'gcm';$folder=Join-Path $library 'Editor'
 [IO.Directory]::CreateDirectory($folder)|Out-Null
 $row=@{en_US=$name;zh_CN='暗黑破坏神II：狱火重生'}
 $editor=@{game_name=$name;gcm_url=$resource;custom_name_en='Character Editor';author='DoZerg'}
 Json (Join-Path $db 'translations.json') @($row)
 Json (Join-Path $db 'gcm_trainers.json') @($editor)
 & $module {param($p,$n)
   $script:titleObservation.path=$p;$script:titleObservation.title=$n
   function script:Update-TrainerPublicCatalog {throw 'unexpected refresh'}
   function script:Get-TrainerResponse {throw 'unexpected network'}
 } $game $name
 function RunEditor {
   Gate @{title=$name;name='d2r';path=$game}
   $id=[guid]::NewGuid().ToString('N');$cache=Join-Path $testRoot 'editor-cache';$out=Join-Path $cache "requests/$id.json"
   Invoke-TrainerPrepare -GameName $name -GameExecutablePath $game -GameProcessId 35788 -GameProcessCreated '134365342855297510' -CacheRoot $cache -ResultPath $out -RequestId $id -GcmSettingsRoot $testRoot -GcmDefaultRoot $library -CustomLibraryRoot (Join-Path $testRoot 'none') -Force
   return ([IO.File]::ReadAllText($out)|ConvertFrom-Json)
 }
 $r=RunEditor;Assert ($r.state -eq 'unavailable' -and $r.message -match '角色编辑器') $r.message
 $file=Join-Path $folder 'Editor.exe';$bytes=New-Object byte[] 72
 $bytes[0]=77;$bytes[1]=90;$bytes[60]=64;$bytes[64]=80;$bytes[65]=69;[IO.File]::WriteAllBytes($file,$bytes)
 $meta=Join-Path $folder 'gcm_info.json'
 Json $meta @{game_name=$name;extension='Editor.exe'}
 Assert ((RunEditor).state -eq 'unavailable') 'title alone cannot authorize an editor'
 Json $meta @{game_name='renamed';origin='other';extension='Editor.exe';gcm_url=$resource}
 $r=RunEditor;Assert ($r.state -eq 'ready' -and $r.identity.method -eq 'ymcc-local-editor' -and !$r.downloaded -and $r.gcmResourceId -ceq $resource) $r.message
 $plan=Resolve-TrainerLaunchPlan -Mode Trainer -TrainerPath $r.trainerPath -TrainerFolder $r.trainerFolder -ExpectedSha256 $r.sha256 -TrainerOrigin $r.origin -TrainerGameName $r.trainerGameName -GcmResourceId $r.gcmResourceId -GcmSettingsRoot $testRoot -GcmDefaultRoot $library
 Assert ($plan.program -eq $file -and !$plan.usesCheatEngine) 'editor launch plan must resolve the same file'
 # Field case: the first sample has the process stem only.
 $layout=Join-Path $testRoot 'Diablo II Resurrected Infernal Edition'
 [void][IO.Directory]::CreateDirectory($layout)
 $early=Join-Path $layout 'D2R.exe';[IO.File]::Copy($game,$early)
 foreach($case in @(@{path=$game;title='';ok=$false},@{path=$early;title='Diablo III';ok=$false},@{path=$early;title='';ok=$true})){
   & $module {param($p)$script:titleObservation.path=$p} $case.path
   Gate @{name='d2r';title=$case.title;path=$case.path}
   $observed=Resolve-TrainerIdentity 'd2r' $case.path $db @{games=@{}} (Join-Path $testRoot 'none') 35788 '134365342855297510'
   Assert (($observed.method -eq 'ymcc-local-editor') -eq $case.ok) 'stem must require exact layout and no title conflict'
 }
 & $module {param($p)$script:titleObservation.path=$p} $game
 Json (Join-Path $db 'gcm_trainers.json') @($editor,$editor)
 Gate @{title=$name;name='d2r';path=$game}
 $r=Resolve-TrainerIdentity $name $game $db @{games=@{}} (Join-Path $testRoot 'none') 35788 '134365342855297510'
 Assert ($r.method -eq 'exact-title') 'duplicate resource must not be confirmed'
}
$corpus=@('Cyberpunk 2077 (C) 2020 by CD Projekt RED','Cyberpunk 2077 © 2020 by CD Projekt RED','Dead by Daylight','Dead by Daylight (C) 2016 by Behaviour','Cyberpunk 2077 - DX12','Cyberpunk 2077 (Vulkan)','Cyberpunk 2078','Cyberpunk 2077 Phantom Liberty','TMNT.exe',"Teenage Mutant Ninja Turtles: Shredder's Revenge",'赛博朋克 2077','Cyberpunk 2077 by Another Game','Game DX12 Vulkan','Game [C] 2020','Game Copyright 2020 by Publisher','Game (C) 2020 Deluxe Edition')
$normalized=@(foreach($title in $corpus){@{input=$title;cleaned=(& $module {param($v)ConvertTo-YmccGameTitle $v} $title)}})
Json (Join-Path $ValidationRoot 'title-policy-corpus.json') $normalized
$failed=@($checks|Where-Object{-not $_.ok});$report=@{passed=$checks.Count-$failed.Count;failed=$failed.Count;checks=$checks.ToArray();root=$testRoot;networkRequests=0;realLaunches=0}
Json (Join-Path $ValidationRoot 'window-title-tests.json') $report;[pscustomobject]$report|Select-Object passed,failed,root|ConvertTo-Json
if($failed.Count){exit 1}
