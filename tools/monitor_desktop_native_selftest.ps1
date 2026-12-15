#requires -Version 7.4
param([switch]$ClickOwnTarget,[switch]$CompileOnly,[switch]$KeepScreenshots,[switch]$VerifyFrameStorage,
 [string]$WebDirectory,[string]$FrameFile)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'ymcc_sim\optimization\fixture-storage.ps1')
$root=Split-Path -Parent $PSScriptRoot
function Remove-ConfirmedHudProfile([string]$RunDirectory,[datetime]$Birth,[guid]$Owner){
 $profile=Join-Path $RunDirectory 'webview-profile'
 Assert-FixtureDirectory $profile
 $file=Join-Path $RunDirectory 'NATIVE-DESKTOP-SELFTEST.json'
 $info=[IO.FileInfo]::new($file)
 if(!$info.Exists -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -gt 16MB){
  throw "HUD report missing or invalid: $file"
 }
 $document=[Text.Json.JsonDocument]::Parse([IO.File]::ReadAllText($file))
 try{
  $fields=@('passed','targetCleanupConfirmed','browserExited')
  foreach($property in $document.RootElement.EnumerateObject()){
   if($property.Name -in 'passed','targetCleanupConfirmed','browserExited'){
    if($property.Name -cnotin $fields -or $property.Value.ValueKind -ne [Text.Json.JsonValueKind]::True){
     throw "HUD cleanup unconfirmed: $RunDirectory"
    }
    $fields=@($fields | Where-Object {$_ -cne $property.Name})
   }
  }
  if($fields.Count){throw "HUD cleanup unconfirmed: $RunDirectory"}
 }finally{$document.Dispose()}
 $usage=Measure-FixtureTree $profile (Get-FixtureStoragePolicy).runEntries
 Assert-FixtureDirectory $profile
 $marker=[IO.FileInfo]::new((Join-Path $profile '.hud-owner'))
 if($usage.truncated -or $usage.skippedLinks -or [IO.Directory]::GetCreationTimeUtc($profile) -ne $Birth -or
    !$marker.Exists -or ($marker.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $marker.Length -ne 32 -or
    [IO.File]::ReadAllText($marker.FullName) -cne $Owner.ToString('N')){
  throw "HUD profile changed: $profile"
 }
 [IO.Directory]::Delete($profile,$true)
}
if($VerifyFrameStorage -and $CompileOnly){throw 'Select either compile or frame storage verification'}
if(($CompileOnly -or $VerifyFrameStorage) -and ($ClickOwnTarget -or $KeepScreenshots)){throw 'Desktop options require desktop mode'}
$external=$PSBoundParameters.ContainsKey('WebDirectory') -or $PSBoundParameters.ContainsKey('FrameFile')
if($external){
 if(!$WebDirectory -or !$FrameFile -or $CompileOnly -or $VerifyFrameStorage){throw 'Supply both WebDirectory and FrameFile in desktop mode'}
 foreach($inputPath in $WebDirectory,$FrameFile){
  if(![IO.Path]::IsPathFullyQualified($inputPath) -or ![IO.Path]::GetFullPath($inputPath).StartsWith('G:\YeManCC-Work\',[StringComparison]::OrdinalIgnoreCase)){throw 'HUD input outside workspace'}
 }
 Assert-FixtureDirectory $WebDirectory
 Assert-FixtureDirectory ([IO.Path]::GetDirectoryName($FrameFile))
 $entry=Join-Path $WebDirectory 'hud-output.html'
 if(![IO.File]::Exists($entry) -or ([IO.File]::GetAttributes($entry) -band [IO.FileAttributes]::ReparsePoint) -or ![IO.File]::Exists($FrameFile) -or
    ([IO.File]::GetAttributes($FrameFile) -band [IO.FileAttributes]::ReparsePoint)){throw 'HUD web or frame input missing or redirected'}
}
$out=Join-Path (Get-FixtureStoragePolicy).root ('Runs\DesktopHud-'+[guid]::NewGuid().ToString('N'))
Invoke-FixtureStorageRun $out {
 $prior=[Environment]::GetEnvironmentVariables()
 $originalDirectory=[Environment]::CurrentDirectory
 Push-Location -LiteralPath $out
 try{
  $env:TEMP=$out
  $env:TMP=$out
  $generated=@{}
  if(!$external -and !$CompileOnly){
   $env:NODE_DISABLE_COMPILE_CACHE='1'
   $env:ESBUILD_TEMP_DIR=$out
   $env:NODE_OPTIONS=$null
   $env:ESBUILD_BINARY_PATH=$null
   $runtime='G:\YeManCC-Work\Environment\Toolchains\nodejs\node-v22.14.0-win-x64\node.exe'
   $payload=& $runtime (Join-Path $PSScriptRoot 'monitor_desktop_native_inputs.mjs')
   if($LASTEXITCODE -ne 0){throw 'Desktop HUD input build failed'}
   $assets=$payload | ConvertFrom-Json -AsHashtable
   $WebDirectory=Join-Path $out 'web'
   $FrameFile=Join-Path $out 'frame.json'
   $null=New-Item -ItemType Directory -Path $WebDirectory -ErrorAction Stop
   $total=0
   foreach($name in 'hud-output.html','hud.js','hud.css','frame.json'){
    $file=if($name -eq 'frame.json'){$FrameFile}else{Join-Path $WebDirectory $name}
    $bytes=[Convert]::FromBase64String($assets[$name])
    $total+=$bytes.Length
    if(!$bytes.Length -or $total -gt 8MB){throw 'Invalid HUD input size'}
    $stream=[IO.File]::Open($file,'CreateNew','Write','None')
    try{$stream.Write($bytes)}finally{$stream.Dispose()}
    $generated[$file]=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
   }
   Write-Output "Desktop HUD: generated $total bytes from mainline"
  }
  $vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
  $lines=& $env:ComSpec /d /s /c "`"$vcvars`" >nul && set"
  if($LASTEXITCODE -ne 0){throw 'vcvars failed'}
  foreach($line in $lines){if($line -match '^([^=]+)=(.*)$'){[Environment]::SetEnvironmentVariable($matches[1],$matches[2],'Process')}}
  $env:TEMP=$out
  $env:TMP=$out
  foreach($key in 'CL','_CL_','LINK','_LINK_','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'){
   [Environment]::SetEnvironmentVariable($key,$null,'Process')
  }
  if(!$env:WindowsSdkDir -or !([string]$env:WindowsSDKVersion).Trim('\')){
   $kits=Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
   $sdk=Get-ChildItem (Join-Path $kits Include) -Directory -Filter '10.*' |
    Where-Object { [IO.File]::Exists((Join-Path $_.FullName 'um\windows.h')) -and
     [IO.File]::Exists((Join-Path $kits "Lib\$($_.Name)\um\x64\user32.lib")) } |
    Sort-Object {[version]$_.Name} -Descending | Select-Object -First 1
   if(!$sdk){throw 'Windows SDK not found'}
   foreach($part in 'ucrt','shared','um','winrt','cppwinrt'){$env:INCLUDE+=";$($sdk.FullName)\$part"}
   foreach($part in 'ucrt','um'){$env:LIB+=";$kits\Lib\$($sdk.Name)\$part\x64"}
  }
  $exe=Join-Path $out 'desktop-native-selftest.exe'
  & cl.exe /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE (Join-Path $root 'tools\monitor_desktop_native_selftest.cpp') ("/I"+(Join-Path $root 'deps\webview2\build\native\include')) ("/I"+(Join-Path $root 'deps\json')) ("/Fo"+(Join-Path $out 'harness.obj')) ("/Fe"+$exe) /link /SUBSYSTEM:CONSOLE (Join-Path $root 'deps\webview2\build\native\x64\WebView2LoaderStatic.lib') user32.lib gdi32.lib ole32.lib shlwapi.lib version.lib advapi32.lib
  if($LASTEXITCODE -ne 0){throw 'native harness compile failed'}
  Assert-FixtureDirectory $out
  [IO.File]::Delete((Join-Path $out 'harness.obj'))
  if($VerifyFrameStorage){
   & $exe --verify-frame-storage
   if($LASTEXITCODE -ne 0){throw "HUD frame storage verification failed: $out"}
  }elseif(!$CompileOnly){
   $profile=Join-Path $out 'webview-profile'
   $created=New-Item -ItemType Directory -Path $profile -ErrorAction Stop
   $birth=$created.CreationTimeUtc
   $owner=[guid]::NewGuid()
   $marker=[IO.File]::Open((Join-Path $profile '.hud-owner'),'CreateNew','Write','None')
   try{$marker.Write([Text.Encoding]::ASCII.GetBytes($owner.ToString('N')))}finally{$marker.Dispose()}
   $arguments=@($WebDirectory,$out,$FrameFile)
   if($ClickOwnTarget){$arguments+='--click-own-target'}
   if($KeepScreenshots){$arguments+='--keep-screenshots'}
   & $exe @arguments
   if($LASTEXITCODE -ne 0){throw "Native HUD failed: $out"}
   Remove-ConfirmedHudProfile $out $birth $owner
   Write-Output "HUD evidence: $out"
  }
  Assert-FixtureDirectory $out
  [IO.File]::Delete($exe)
  if($generated.Count){
   Assert-FixtureDirectory $WebDirectory
   foreach($file in $generated.Keys){
    if(([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) -or
       (Get-FileHash -LiteralPath $file).Hash -ne $generated[$file]){throw "HUD input changed: $file"}
   }
   foreach($file in $generated.Keys){[IO.File]::Delete($file)}
   [IO.Directory]::Delete($WebDirectory,$false)
  }
 }finally{
  Pop-Location
  [Environment]::CurrentDirectory=$originalDirectory
  foreach($name in [Environment]::GetEnvironmentVariables().Keys){
   if(!$prior.Contains($name)){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  }
  foreach($name in $prior.Keys){[Environment]::SetEnvironmentVariable($name,$prior[$name],'Process')}
 }
}
