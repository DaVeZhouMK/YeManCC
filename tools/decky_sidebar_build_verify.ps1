param([switch]$Native,[switch]$Selftests,[switch]$UiController,[switch]$WakeTests,[switch]$QamTests,[switch]$BuildReceiptTests)
$ErrorActionPreference='Stop'
$workspace=Split-Path -Parent $PSScriptRoot
$task=if($env:YMCC_DECKY_ARTIFACT_ROOT){$env:YMCC_DECKY_ARTIFACT_ROOT}else{'G:\YeManCC-Work\Build\Tasks\YMCC-Decky-Sidebar'}
$build=Join-Path $task 'Build'
$evidence=Join-Path $task 'validation'
New-Item -ItemType Directory -Path $build,$evidence -Force | Out-Null
$mainline='G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC'
$vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$envLines=& $env:ComSpec /d /s /c "`"$vcvars`" >nul && set"
if($LASTEXITCODE -ne 0){throw 'vcvars64 failed'}
foreach($line in $envLines){if($line -match '^([^=]+)=(.*)$'){[Environment]::SetEnvironmentVariable($matches[1],$matches[2],'Process')}}
$sdk='C:\Program Files (x86)\Windows Kits\10'
$version='10.0.26100.0'
$includes=@(("/I"+(Join-Path $mainline 'deps\webview2\build\native\include')),("/I"+(Join-Path $mainline 'deps\json')),("/I"+(Join-Path $sdk "Include\$version\cppwinrt")))
$includes+=@(("/I"+(Join-Path $workspace 'native')))
$common=@('/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/bigobj','/DNDEBUG','/DUNICODE','/D_UNICODE')
function Invoke-Checked([string]$program,[string[]]$arguments,[string]$log){
  & $program @arguments 2>&1 | ForEach-Object { $text=$_.ToString();Add-Content -LiteralPath $log -Value $text -Encoding utf8;Write-Output $text }
  $exit=$LASTEXITCODE
  "COMMAND_EXIT=$exit" | Add-Content -LiteralPath $log -Encoding utf8;Write-Output "COMMAND_EXIT=$exit"
  if($exit -ne 0){throw "$program failed ($exit)"}
}
if($Selftests -or $BuildReceiptTests){
  $priorRoot=$env:YMCC_DECKY_ARTIFACT_ROOT
  $receipt=Join-Path $evidence ("receipt-"+[Guid]::NewGuid().ToString('N'))
  $reports=Join-Path $receipt 'validation'
  New-Item -ItemType Directory -Path $reports -Force | Out-Null
  $log=Join-Path $reports 'receipt.log'
  try {
    $env:YMCC_DECKY_ARTIFACT_ROOT=$receipt
    $manifest=& node.exe (Join-Path $PSScriptRoot 'build-decky-sidebar-plugin.mjs') --out (Join-Path $receipt 'Build/DeckyPlugin')
    if($LASTEXITCODE -ne 0){throw 'Decky receipt plugin build failed'}
    $manifest | Set-Content -LiteralPath (Join-Path $reports 'plugin-build.json') -Encoding utf8
    Invoke-Checked 'node.exe' @((Join-Path $PSScriptRoot 'decky_sidebar_build_fingerprint_selftest.mjs')) $log
    $exe=Join-Path $reports 'receipt.exe'
    $obj=Join-Path $reports 'receipt.obj'
    Invoke-Checked 'cl.exe' ($common+$includes+@((Join-Path $reports 'native-build-receipt-fixture.cpp'),"/Fo$obj","/Fe$exe")) $log
    Invoke-Checked $exe @() $log
    Write-Output "DECKY_BUILD_RECEIPT_OK $reports"
  } finally { $env:YMCC_DECKY_ARTIFACT_ROOT=$priorRoot }
}
if($Selftests -or $QamTests){
  $qam=Join-Path $evidence ("qam-"+[Guid]::NewGuid().ToString('N'))
  $nativeRoot=Join-Path $qam 'native'
  $pageReport=Join-Path $qam 'locked-foreground.json'
  Push-Location -LiteralPath $workspace
  try {
    & (Join-Path $PSScriptRoot 'verify-screen-touchpads-standalone-special.ps1') -ValidationRoot $nativeRoot -MenuPopupContinuationOnly -MenuPopupContinuationCase page-held-shortcut
    $result=Get-Content -Raw -LiteralPath (Join-Path $nativeRoot 'native-menu-continuation.json') | ConvertFrom-Json
    if($result.ok -ne $true -or $result.selected -ne 'page-held-shortcut'){throw 'Native QAM selection failed'}
    foreach($name in 'relative-launcher-exact-native-host','relative-launcher-refuse-invalid-host','relative-launcher-duplicate',
        'first-read-busy','first-read-timeout','first-read-unavailable','first-read-unknown',
        'first-read-normalized-timeout','first-read-normalized-other',
        'cold-recheck-page-timeout','cold-recheck-native-timeout','cold-recheck-unavailable',
        'cold-recheck-does-not-copy-raw-transport-detail'){
      if(@($result.cases | Where-Object {$_.name -eq $name -and $_.ok -eq $true}).Count -ne 1){throw "Missing or failed Native QAM case: $name"}
    }
    & node.exe tools/steam_live_script_embed.mjs --check
    if($LASTEXITCODE -ne 0){throw 'Steam live script embed is stale'}
    $liveReport=Join-Path $qam 'steam-live.json'
    & node.exe tools/steam_live_script_selftest.mjs | Set-Content -LiteralPath $liveReport -Encoding utf8
    if($LASTEXITCODE -ne 0){throw 'Steam live script regression failed'}
    $live=Get-Content -Raw -LiteralPath $liveReport | ConvertFrom-Json
    if($live.suite -ne 'Steam live production JS mocked' -or $live.hardwareOperations -ne 0 -or
       $live.passed -ne $live.cases.Count -or $live.cases -notcontains 'actual embedded script is in sync' -or
       $live.cases -notcontains 'source: Decky mode timeout releases the slot and ignores late replies' -or
       $live.cases -notcontains 'source: Decky mode event survives timeout without granting readiness' -or
       $live.cases -notcontains 'source: newer unknown mode invalidates an in-flight Big Picture observation' -or
       $live.cases -notcontains 'source: retained mode watcher honors unknown readback without resubscribing' -or
       $live.cases -notcontains 'embedded-mode: retained mode watcher honors unknown readback without resubscribing' -or
       $live.cases -notcontains 'embedded-mode: newer unknown mode invalidates an in-flight Big Picture observation' -or
       $live.cases -notcontains 'embedded-mode: Decky mode event survives timeout without granting readiness' -or
       $live.cases -notcontains 'embedded-mode: Decky mode timeout releases the slot and ignores late replies' -or
       $live.cases -notcontains 'embedded-mode: Decky current-user proof revokes immediately and recovers only on current readback'){
      throw 'Missing Steam live script or Decky account recovery coverage'
    }
    & node.exe tools/screen_standalone_special_actions_selftest.mjs $pageReport --case=menu-composition/locked-foreground | Out-Null
    if($LASTEXITCODE -ne 0){throw 'Steam foreground QAM failed'}
    $page=Get-Content -Raw -LiteralPath $pageReport | ConvertFrom-Json
    if($page.ok -ne $true -or $page.caseFilter -ne 'locked-foreground'){throw 'Steam foreground QAM selection failed'}
    foreach($name in 'native-launcher-existing-edge-0','native-launcher-existing-edge-1','native-launcher-existing-edge-2','native-launcher-no-card-repair',
        'native-launcher-gap-before','native-launcher-gap-denied','native-launcher-gap-no-replay','native-launcher-gap-restored',
        'native-launcher-rebuild-before','native-launcher-rebuild-stale','native-launcher-rebuild-current',
        'inspect-revoked-account','inspect-revoked-lock','inspect-card-after-browser-running','inspect-card-after-browser-stopped',
        'inspect-shortcut-snapshot-unique','inspect-shortcut-snapshot-shared','inspect-expired-before-account',
        'inspect-publication-owner-ui','inspect-publication-owner-apps','inspect-publication-owner-map',
        'inspect-publication-owner-running','inspect-publication-owner-unavailable','inspect-publication-owner-stable',
        'inspect-publication-owner-filled','inspect-publication-owner-oversize',
        'inspect-publication-owner-copy','inspect-publication-owner-other','inspect-publication-owner-in-place',
        'inspect-publication-owner-final-lock','inspect-publication-owner-final-account',
        'inspect-shortcut-owner-unsigned-stable','inspect-shortcut-owner-unsigned-replace',
        'inspect-shortcut-owner-unsigned-conflict','inspect-shortcut-owner-unsigned-removed',
        'inspect-shortcut-owner-signed-stable','inspect-shortcut-owner-signed-replace',
        'inspect-shortcut-owner-signed-conflict','inspect-shortcut-owner-signed-removed',
        'inspect-shortcut-expired-status','inspect-shortcut-expired-lock',
        'native-launcher-inspect-final-card','native-launcher-inspect-final-row','native-launcher-inspect-final-valid',
        'native-launcher-inspect-budget','native-launcher-inspect-entry-clock','native-launcher-inspect-regressed','native-launcher-inspect-elapsed',
        'native-launcher-inspect-partial','native-launcher-rebuild-clock-wall','native-launcher-rebuild-clock-monotonic',
        'native-launcher-rebuild-sync-cost','native-launcher-rebuild-sync-expired',
        'native-launcher-rebuild-transport-timeout','native-launcher-rebuild-read-pending','native-launcher-rebuild-busy',
        'native-launcher-rebuild-expired','native-launcher-rebuild-late'){
      if(@($page.checks | Where-Object {$_.name -eq $name -and $_.pass -eq $true}).Count -ne 1){throw "Missing or failed Steam QAM check: $name"}
    }
    Write-Output "DECKY_QAM_OK native=$($result.cases.Count) page=$($page.passed) live=$($live.passed) $qam"
  } finally { Pop-Location }
}
if($Selftests -or $WakeTests){
  $log=Join-Path $evidence 'decky-wake-tests.txt'
  "Decky wake and wallpaper checks: $(Get-Date -Format o)" | Set-Content -LiteralPath $log -Encoding utf8
  $src=Join-Path $workspace 'tools\decky_demand_successor_selftest.cpp'
  $exe=Join-Path $build 'decky-demand-successor-test.exe'
  $obj=Join-Path $build 'decky-demand-successor-test.obj'
  Invoke-Checked 'cl.exe' ($common+@('/DNOMINMAX')+$includes+@($src,"/Fo$obj","/Fe$exe",'/link','/SUBSYSTEM:CONSOLE','/MACHINE:x64','advapi32.lib','user32.lib')) $log
  Invoke-Checked $exe @() $log
  Invoke-Checked 'node.exe' @((Join-Path $workspace 'tools\dynamic_background_power_selftest.mjs')) $log
  $hostTest=Join-Path $build 'steam-wallpaper-host-selftest.mjs'
  Push-Location -LiteralPath $workspace
  try {
    Invoke-Checked 'node.exe' @('node_modules/esbuild/bin/esbuild','tools/steam_wallpaper_host_selftest.ts','--bundle','--platform=node','--format=esm','--log-level=error',"--outfile=$hostTest") $log
    Invoke-Checked 'node.exe' @($hostTest) $log
    $playbackTest=Join-Path $build 'steam-wallpaper-playback-selftest.mjs'
    Invoke-Checked 'node.exe' @('node_modules/esbuild/bin/esbuild','tools/steam_wallpaper_playback_selftest.ts','--bundle','--platform=node','--format=esm','--log-level=error',"--outfile=$playbackTest") $log
    Invoke-Checked 'node.exe' @($playbackTest) $log
    $playerRoot=Join-Path $evidence ("sidebar-player-"+[Guid]::NewGuid().ToString('N'))
    $priorRoot=$env:YMCC_DECKY_ARTIFACT_ROOT
    try {
      $env:YMCC_DECKY_ARTIFACT_ROOT=$playerRoot
      Invoke-Checked 'node.exe' @('tools/decky_sidebar_client_selftest.mjs') $log
      Invoke-Checked 'node.exe' @('tools/decky_sidebar_readonly_selftest.mjs','--case','relay retires observations interrupted during registration') $log
      Invoke-Checked 'node.exe' @('tools/decky_sidebar_mutation_selftest.mjs') $log
    } finally { $env:YMCC_DECKY_ARTIFACT_ROOT=$priorRoot }
    foreach($group in 'app-player','dc-power'){
      Invoke-Checked 'node.exe' @('tools/shared_game_media_own_background_selftest.mjs',(Join-Path $playerRoot $group),"--$group") $log
    }
    Write-Output "SIDEBAR_PLAYER_OK $playerRoot"
    $repair=Join-Path $playerRoot 'manual-repair'
    Invoke-Checked 'node.exe' @('tools/decky_manual_repair_selftest.mjs',$repair,'--wake-delivery') $log
    $readyExe=Join-Path $build 'decky-public-ready-test.exe'
    $readyObj=Join-Path $build 'decky-public-ready-test.obj'
    Invoke-Checked 'cl.exe' ($common+@('/DNOMINMAX')+$includes+@("/I$repair",'tools/decky_public_ready_selftest.cpp',"/Fo$readyObj","/Fe$readyExe")) $log
    Invoke-Checked $readyExe @() $log
  } finally { Pop-Location }
}
if($Selftests){
  $log=Join-Path $evidence 'native-selftests-mainline15.txt'
  "YMCC Decky 侧边栏 — source-built no-deployment fixtures; $(Get-Date -Format o)" | Set-Content -LiteralPath $log -Encoding utf8
  foreach($test in @('startup_race','runtime','broker','bootstrap','bootstrap_watch','lifecycle','context')){
    $src=Join-Path $workspace "tools\decky_sidebar_${test}_selftest.cpp"
    $exe=Join-Path $build "decky-sidebar-$test-test.exe"
    $obj=Join-Path $build "decky-sidebar-$test-test.obj"
    Invoke-Checked 'cl.exe' ($common+@('/DNOMINMAX')+$includes+@($src,"/Fo$obj","/Fe$exe",'/link','/SUBSYSTEM:CONSOLE','/MACHINE:x64','advapi32.lib','ws2_32.lib','bcrypt.lib','winhttp.lib','user32.lib')) $log
    Invoke-Checked $exe @() $log
  }
}
if($UiController){
  $log=Join-Path $evidence 'native-ui-controller-build.txt'
  $exe=Join-Path $build 'decky-sidebar-ui-controller.exe'
  $obj=Join-Path $build 'decky-sidebar-ui-controller.obj'
  Invoke-Checked 'cl.exe' ($common+@('/DNOMINMAX')+$includes+@((Join-Path $workspace 'tools\decky_sidebar_real_ui_controller.cpp'),"/Fo$obj","/Fe$exe",'/link','/SUBSYSTEM:CONSOLE','/MACHINE:x64','advapi32.lib','ws2_32.lib','bcrypt.lib','winhttp.lib','user32.lib')) $log
}
if($Native){
  # Use the authoritative application recipe: do not duplicate its feature defines here.
  # This remains a task-only build and never launches or deploys the resulting program.
  $log=Join-Path $evidence 'native-link-official-loader.txt'
  $priorWorkspace=$env:YEMAN_WORKSPACE_ROOT
  try {
    $env:YEMAN_WORKSPACE_ROOT=$task
    Invoke-Checked $env:ComSpec @('/d','/c',(Join-Path $workspace 'native\build_native.bat')) $log
    'NATIVE_LINK_EXIT=0; CANDIDATE_EXECUTED=false' | Add-Content -LiteralPath $log -Encoding utf8
  } finally { $env:YEMAN_WORKSPACE_ROOT=$priorWorkspace }
}
