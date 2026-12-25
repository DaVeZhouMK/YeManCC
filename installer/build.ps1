[CmdletBinding()]
param(
 [string]$WorkspaceRoot = 'G:\YeManCC-Work',
 [Parameter(Mandatory)][string]$ProgramZip,
 [Parameter(Mandatory)][string]$ReleaseManifest,
 [string]$SystemRootSource = $(if ([IO.Directory]::Exists('D:\Win11\TEST\野蛮整合优化系统')) { 'D:\Win11\TEST\野蛮整合优化系统' } else { [IO.Path]::Combine([IO.Path]::GetPathRoot([Environment]::SystemDirectory),'Win11\TEST\野蛮整合优化系统') }),
 [string]$WebViewBootstrapper = 'G:\YeManCC-Work\Environment\InstallerInputs\MicrosoftEdgeWebview2Setup.exe',
 [string]$HwExecutable = 'G:\YeManCC-Work\Environment\InstallerInputs\HWiNFO64-8.70-6150\HWiNFO64.EXE',
 [string]$BuildRoot,
 [ValidateRange(1,65534)][int]$InstallerRevision = 1,
 [ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$DesktopRuntimeVersion = '10.0.15',
 [string]$MaintenancePublicKey
)
$ErrorActionPreference='Stop'
$sourceRoot=$PSScriptRoot
$projectRoot=Split-Path $sourceRoot -Parent
$sdkRoot=Join-Path $projectRoot 'deps\webview2_raw'
. (Join-Path $projectRoot 'tools/release-version-readback.ps1')
$releaseVersion=Assert-YmccExportSourceVersion -ProjectRoot $projectRoot
$zipIdentity=Assert-YmccReleaseZipVersion -ZipPath $ProgramZip -ManifestPath $ReleaseManifest -ExpectedVersion $releaseVersion
$programVersion=$zipIdentity.version
$coreVersion="$programVersion.$InstallerRevision"
$programHash=$zipIdentity.zipSha256
$releaseManifestHash=(Get-FileHash -LiteralPath $ReleaseManifest -Algorithm SHA256).Hash
if(!$BuildRoot){$BuildRoot=Join-Path $WorkspaceRoot ('Build\Installer\v'+$programVersion+'\build-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))}
$BuildRoot=[IO.Path]::GetFullPath($BuildRoot)
if($BuildRoot.StartsWith((Split-Path $sourceRoot -Parent)+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Build output must be outside the repository'}
if(Test-Path -LiteralPath $BuildRoot){throw 'Build root must be new; preserve previous evidence'}
$null=New-Item -ItemType Directory -Path $BuildRoot
$snapshot=Join-Path $BuildRoot 'source';$null=New-Item -ItemType Directory -Path $snapshot;Get-ChildItem -LiteralPath $sourceRoot -File | Copy-Item -Destination $snapshot;Copy-Item -LiteralPath (Join-Path $sourceRoot 'ui') -Destination (Join-Path $snapshot 'ui') -Recurse;$sourceRoot=$snapshot
$stage=Join-Path $BuildRoot 'payload';$null=New-Item -ItemType Directory -Path $stage
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Copy-Item -LiteralPath $ProgramZip -Destination (Join-Path $stage 'program.zip')
if((Get-FileHash -LiteralPath (Join-Path $stage 'program.zip') -Algorithm SHA256).Hash -ne $programHash){throw 'Staged program ZIP identity mismatch'}
# Installer-only backend. Keep the published program ZIP byte-for-byte unchanged.
$earlyHashes=@{
 'EarlyStart.exe'='60B747E0C2EBEC760CF87BC5D0361B6B47281EF555EF48C3CA05389F276C8ECC'
 'Cassia.dll'='9DD228BA4E845EF20CB896B3C31FAEDAAF58066A93EE8058CE8BED2E2132CA20'
}
foreach($name in $earlyHashes.Keys){
 $target=Join-Path $BuildRoot $name
 Copy-Item -LiteralPath (Join-Path $SystemRootSource "1C盘主文件\EarlyStart\$name") -Destination $target
 if((Get-FileHash -LiteralPath $target).Hash -ne $earlyHashes[$name]){throw "Unexpected EarlyStart component: $name"}
}
$cssName='CssLoader-Standalone-Headless.exe'
$cssHash='9F9304E89682787BD3A26960EF5E0742538FD722D00014E2CE9832A6572C4E4B'
$cssSource=Join-Path $SystemRootSource "1C盘主文件\SOFT\CSSLoader Desktop\$cssName"
$cssStage=Join-Path $stage $cssName
Copy-Item -LiteralPath $cssSource -Destination $cssStage
if((Get-FileHash -LiteralPath $cssStage -Algorithm SHA256).Hash -ne $cssHash){throw 'Unexpected CSSLoader headless binary'}
$runtimeSource=Join-Path $SystemRootSource '2系统环境包\2..NET+VC'
$mapping=[ordered]@{'desktop.exe'="windowsdesktop-runtime-$desktopRuntimeVersion-win-x64.exe";'vc-x64.exe'='VC_redist.x64.exe';'vc-x86.exe'='VC_redist.x86.exe'}
$signatures=@()
foreach($item in $mapping.GetEnumerator()){
 $src=Join-Path $runtimeSource $item.Value;$sig=Get-AuthenticodeSignature -LiteralPath $src
 if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike '*O=Microsoft Corporation*'){throw "Invalid Microsoft signature: $src"}
 Copy-Item -LiteralPath $src -Destination (Join-Path $stage $item.Key)
 $signatures+=[ordered]@{name=$item.Key;source=$src;status=[string]$sig.Status;subject=$sig.SignerCertificate.Subject;thumbprint=$sig.SignerCertificate.Thumbprint;version=(Get-Item -LiteralPath $src).VersionInfo.FileVersion}
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$webSig=Get-AuthenticodeSignature -LiteralPath $WebViewBootstrapper
if($webSig.Status -ne 'Valid' -or $webSig.SignerCertificate.Subject -notlike '*O=Microsoft Corporation*'){throw 'Invalid Microsoft WebView2 bootstrapper signature'}
if((Get-Item -LiteralPath $WebViewBootstrapper).Length -gt 5MB){throw 'Bundle only the small bootstrapper, not the full WebView2 runtime'}
Copy-Item -LiteralPath $WebViewBootstrapper -Destination (Join-Path $stage 'webview2-bootstrapper.exe')
$signatures+=[ordered]@{name='webview2-bootstrapper.exe';source=$WebViewBootstrapper;status=[string]$webSig.Status;subject=$webSig.SignerCertificate.Subject;thumbprint=$webSig.SignerCertificate.Thumbprint}
$hw=Join-Path $SystemRootSource '1C盘主文件\Program Files\HWiNFO64'
$rtss=Join-Path $SystemRootSource '1C盘主文件\Program Files (x86)\RivaTuner Statistics Server'
foreach($tree in @($hw,$rtss)){
 if(Get-ChildItem -LiteralPath $tree -Recurse -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1){throw 'Scheduler resource has reparse points'}
}
$hwStage=Join-Path $BuildRoot 'hw-source';$null=New-Item -ItemType Directory -Path (Join-Path $hwStage 'YeMan')
$hwHash='8EC6B6363144996C0C8A2A0BD20214BEA3767668AF288A9E46E767FC776F0D8D'
# Reject a revision-only repack of a release that predates this native image pin.
# This checks compatibility, not authenticity; the release ZIP was verified above.
function Assert-HwCorePin([string]$ZipPath,[string]$Pin) {
    $zip=[IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $core=@($zip.Entries | Where-Object { $_.FullName.Replace('\','/') -ieq 'YeManCC/YeManCC.exe' })
        if($core.Count -ne 1 -or $core[0].Length -gt 128MB){throw 'Missing or oversized YMCC core for HWiNFO check'}
        $stream=$core[0].Open()
        $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::ASCII,$false)
        try {
            if(!$reader.ReadToEnd().Contains($Pin.ToLowerInvariant())){
                throw 'Release core lacks the HWiNFO image pin; rebuild the program before bundling'
            }
        } finally { $reader.Dispose() }
    } finally { $zip.Dispose() }
}
Assert-HwCorePin (Join-Path $stage 'program.zip') $hwHash
$hwSig=Get-AuthenticodeSignature -LiteralPath $HwExecutable
if($hwSig.Status -ne 'Valid'){throw 'Invalid local HWiNFO executable signature'}
$hwOriginalHash=(Get-FileHash -LiteralPath $HwExecutable).Hash
if($hwOriginalHash -ne $hwHash){throw 'Unqualified HWiNFO image: review native sensor policy before bundling'}
Copy-Item -LiteralPath $HwExecutable -Destination (Join-Path $hwStage 'HWiNFO64.EXE')
if((Get-FileHash -LiteralPath (Join-Path $hwStage 'HWiNFO64.EXE')).Hash -ne $hwOriginalHash){throw 'Local HWiNFO changed while being copied'}
$hwPresetHash='48CDAF01460262E51A7A01020C72D8E070762AF615911790AB2C1FBEC6FB40D8'
# Align fresh-install defaults with managedIni(). Never edit installed/user INIs.
foreach($preset in @('HWiNFO64.INI','YeMan\HWiNFO64.INI')){
    $inputIni=Join-Path $hw $preset
    if((Get-FileHash -LiteralPath $inputIni -Algorithm SHA256).Hash -ne $hwPresetHash){
        throw "Review changed HWiNFO preset before packaging: $preset"
    }
    $ini=[IO.File]::ReadAllText($inputIni)
    $ini=$ini.Replace('SensorAveragingInterval=1000',"SensorAveragingInterval=0`r`nPresentMon=1`r`nNvClockMeasuring=0`r`nUSBC_PD=0")
    [IO.File]::WriteAllText((Join-Path $hwStage $preset),$ini,[Text.UTF8Encoding]::new($false))
}
$hwInfo=(Get-Item -LiteralPath (Join-Path $hwStage 'HWiNFO64.EXE')).VersionInfo
$hwVersion=$hwInfo.FileVersion
if($hwVersion -notmatch '^[0-9]+\.[0-9]+-[0-9]+$'){throw 'Unexpected HWiNFO version format'}
$hwFileVersion=('{0}.{1}.{2}.{3}' -f $hwInfo.FileMajorPart,$hwInfo.FileMinorPart,$hwInfo.FileBuildPart,$hwInfo.FilePrivatePart)
[IO.Compression.ZipFile]::CreateFromDirectory($hwStage,(Join-Path $stage 'hw.zip'),[IO.Compression.CompressionLevel]::Optimal,$false)
[IO.Compression.ZipFile]::CreateFromDirectory($rtss,(Join-Path $stage 'rtss.zip'),[IO.Compression.CompressionLevel]::Optimal,$false)
& $csc /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /r:System.Windows.Forms.dll ('/out:'+(Join-Path $stage 'launcher.exe')) (Join-Path $sourceRoot 'Launcher.cs')
if($LASTEXITCODE){throw 'Launcher compile failed'}
$files=@(Get-ChildItem -LiteralPath $stage -File | Sort-Object Name | ForEach-Object { [ordered]@{Path=$_.Name;Sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant();Length=$_.Length} })
$bundle=[ordered]@{Schema=1;Version=$programVersion;CoreVersion=$coreVersion;Files=$files}
$manifest=Join-Path $stage 'bundle.json';$bundle|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $manifest -Encoding utf8
$hash=(Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash.ToLowerInvariant()
$buildInfo=Join-Path $BuildRoot 'BuildInfo.cs'
('namespace YeMan.Setup { public static class BuildInfo { public const string CoreVersion="'+$coreVersion+'"; public const string ProgramVersion="'+$programVersion+'"; public const string DesktopRuntimeVersion="'+$desktopRuntimeVersion+'"; public const string HwVersion="'+$hwVersion+'"; public const string HwFileVersion="'+$hwFileVersion+'"; public const string ManifestSha256="'+$hash+'"; } }') | Set-Content -LiteralPath $buildInfo -Encoding utf8
$payload=Join-Path $BuildRoot 'core-payload.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($stage,$payload,[IO.Compression.CompressionLevel]::NoCompression,$false)
$out=Join-Path $BuildRoot ('安装野蛮控制台YeManCC-{0}-{1}.exe' -f $programVersion,$InstallerRevision)
& (Join-Path $sourceRoot 'Compile-Setup.ps1') -SourceRoot $sourceRoot -Payload $payload -BuildInfo $buildInfo -SdkRoot $sdkRoot -Output $out -MaintenancePublicKey $MaintenancePublicKey
if((Get-Item -LiteralPath $out).VersionInfo.FileVersion -cne $coreVersion){throw 'Installer file version differs from its release ZIP/revision'}
$assembly=[Reflection.Assembly]::LoadFile($out)
$embedded=$assembly.GetManifestResourceStream('core.payload')
foreach($name in $earlyHashes.Keys){
 $stream=$assembly.GetManifestResourceStream("early.$name")
 try {if(!$stream -or (Get-FileHash -InputStream $stream).Hash -ne $earlyHashes[$name]){throw "Embedded EarlyStart hash mismatch: $name"}} finally {if($stream){$stream.Dispose()}}
}
if(!$embedded){throw 'Installer payload resource is missing'}
try {
 $archive=[IO.Compression.ZipArchive]::new($embedded,[IO.Compression.ZipArchiveMode]::Read,$true)
 try {
  $cssEntry=$archive.GetEntry($cssName)
  if(!$cssEntry){throw 'Missing installer CSSLoader resource'}
  $stream=$cssEntry.Open()
  try {if((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $cssHash){throw 'Embedded CSSLoader hash mismatch'}} finally {$stream.Dispose()}
  $entries=@($archive.Entries | Where-Object FullName -CEQ 'program.zip')
  if($entries.Count -ne 1){throw 'Installer must contain one program ZIP'}
  $stream=$entries[0].Open()
  try {$embeddedProgramHash=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash} finally {$stream.Dispose()}
  if($embeddedProgramHash -ne $programHash){throw 'Installer contains different program ZIP bytes'}
 } finally {$archive.Dispose()}
} finally {$embedded.Dispose()}
if((Get-FileHash -LiteralPath $ProgramZip -Algorithm SHA256).Hash -ne $programHash -or (Get-FileHash -LiteralPath $ReleaseManifest -Algorithm SHA256).Hash -ne $releaseManifestHash){throw 'Release inputs changed during installer build'}
$sourceHashes=@(Get-ChildItem -LiteralPath $sourceRoot -File -Recurse | ForEach-Object {[ordered]@{Name=$_.FullName.Substring($sourceRoot.Length+1);Sha256=(Get-FileHash -LiteralPath $_.FullName).Hash;Length=$_.Length}})
$record=[ordered]@{artifact=$out;bytes=(Get-Item -LiteralPath $out).Length;sha256=(Get-FileHash -LiteralPath $out).Hash;manifestSha256=$hash;uiSha256=(Get-FileHash -LiteralPath (Join-Path $sourceRoot 'ui\setup.html')).Hash;source=$sourceHashes;runtimeSignatures=$signatures;hw=@{source=$HwExecutable;version=$hwVersion;fileVersion=$hwFileVersion;sha256=$hwOriginalHash;signature=[string]$hwSig.Status;subject=$hwSig.SignerCertificate.Subject;presetsSource=$hw};webViewRuntimeBundled=$false;webViewBootstrapperBundled=$true;networkPolicy='WEBVIEW2_IF_MISSING_ONLY';firstInstallOnly=$false;localUpdate=$true;fixedInstallRoot='C:\SOFT\YeMan';defenderDefault=$true;defenderScope='7_EXACT_CORE_FILES_6_UNPACK_AND_7_ATOMIC_TEMPORARY_PATHS';defenderSystemTest='NOT_RUN';systemActions='NOT_RUN';fullFixtures='NOT_RUN';programBaselineUnchanged=((Get-FileHash -LiteralPath $ProgramZip).Hash -eq $programHash);compilerSha256=(Get-FileHash -LiteralPath $csc).Hash}
$record.cssLoaderHeadlessSha256=$cssHash
$record.earlyStart=$earlyHashes
$record.programVersion=$programVersion
$record.installerFileVersion=$coreVersion
$record.programZipSha256=$programHash
$record.embeddedProgramZipSha256=$embeddedProgramHash
$record.releaseManifestSha256=$releaseManifestHash
$record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $BuildRoot 'build-record.json') -Encoding utf8
[pscustomobject]$record | Select-Object artifact,bytes,sha256,webViewRuntimeBundled,webViewBootstrapperBundled,systemActions | Format-List
