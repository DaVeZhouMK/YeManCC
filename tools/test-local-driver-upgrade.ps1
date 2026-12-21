#Requires -Version 7.0
# Offline, file-only. No production setup mode is invoked.
param([Parameter(Mandatory)][string]$EvidenceDir)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$out=[IO.Path]::GetFullPath($EvidenceDir)
if(!$out.StartsWith('G:\YeManCC-Work\',[StringComparison]::OrdinalIgnoreCase) -or
   $out.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $out)){
    throw 'Use a fresh workspace directory outside the source tree.'
}
for($dir=[IO.DirectoryInfo]::new($out);$dir;$dir=$dir.Parent){
    if($dir.Exists -and ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Linked evidence directory'}
}
$probe=Join-Path $out 'probe'
New-Item -ItemType Directory -Path $probe|Out-Null
$env:TEMP=$env:TMP=$env:TMPDIR=(New-Item -ItemType Directory -Path "$out/tmp").FullName
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE='false'
$env:DOTNET_CLI_HOME="$out/dotnet"
$env:NUGET_PACKAGES="$out/nuget"
$env:NUGET_HTTP_CACHE_PATH="$out/http"
$env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
Set-Location -LiteralPath $root
$escaped=[Security.SecurityElement]::Escape($root)
@"
<Project Sdk="Microsoft.NET.Sdk">
 <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0-windows</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup>
 <ItemGroup>
  <Compile Include="$escaped/GamepadPrerequisites/ModulePayloadBootstrap.cs" />
  <Compile Include="$escaped/native/ModuleMaintenanceGate.cs" />
 </ItemGroup>
</Project>
"@ | Set-Content "$probe/Probe.csproj"
@"
var root=Path.GetFullPath(args[1]);
if(args.Length!=2 || args[0]!="apply" || !root.StartsWith(@"$out\files\",StringComparison.OrdinalIgnoreCase))return 2;
try {
    ModulePayloadBootstrap.Apply(root,"",0,()=>true);
    return ModulePayloadBootstrap.ReceiptCurrent(root)?0:3;
} catch(Exception e) {Console.Error.WriteLine(e.Message);return 1;}
"@ | Set-Content "$probe/Program.cs"
& dotnet build "$probe/Probe.csproj" -c Release -v:q
if($LASTEXITCODE){throw 'Driver bootstrap consumer build failed'}
& pwsh -NoProfile -File "$PSScriptRoot/updater_bootstrap_recovery_selftest.ps1" -EvidenceDir "$out/files" -ModuleConsumer "$probe/bin/Release/net10.0-windows/Probe.dll" -CaseFilter 'future-driver-*' -Cycles 1 -CollectAfterFailure
if($LASTEXITCODE){throw 'Driver bootstrap recovery failed'}
& node "$PSScriptRoot/usbip_upgrade_selftest.mjs" "$out/usbip"
if($LASTEXITCODE){throw 'Driver version simulation failed'}
$files=Get-Content "$out/files/result.json" -Raw|ConvertFrom-Json
$usb=Get-Content "$out/usbip/usbip-upgrade-result.json" -Raw|ConvertFrom-Json
if($files.status -ne 'PASS' -or $usb.status -ne 'PASS'){throw 'Unconfirmed driver simulation'}
[ordered]@{status='PASS';fileCases=$files.executedCases;usbipChecks=$usb.consumer.checks;metadata=$usb.metadata;physicalUpgradeVerified=$false}|
 ConvertTo-Json -Depth 5|Set-Content "$out/result.json"
