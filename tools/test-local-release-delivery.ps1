#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ScratchRoot,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+\z')][string]$Version,
    [ValidateRange(1,65534)][int]$InstallerRevision = 1
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $ScratchRoot).ProviderPath
$source = Join-Path $root 'Mainline/YeManCC-source/YeManCC'
$stage = Join-Path $root ('delivery-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$null = New-Item -ItemType Directory -Path $stage
$receipt = [ordered]@{status='RUNNING';commit=$ExpectedCommit;version=$Version;github='NOT_RUN';systemActions='NOT_RUN';stage=$stage}
try {
    $head = git -C $source rev-parse HEAD
    if ($LASTEXITCODE -or $head -cne $ExpectedCommit) { throw 'Simulation checkout drifted.' }
    $checked = & (Join-Path $source 'tools/test-release-attachments.ps1') -WorkspaceRoot $root -Version $Version -ExpectedCommit $ExpectedCommit
    if ($checked.status -cne 'ATTACHMENTS_VERIFIED') { throw 'Release attachments did not pass readback.' }
    $packages = Join-Path $stage 'Release/Packages'
    $localAssets = Join-Path $root 'Release/Packages'
    $sequence = 0
    $publicFiles = foreach ($item in Get-ChildItem -LiteralPath $localAssets -File) {
        @{name=$item.Name;state='uploaded';id=(++$sequence);size=$item.Length;digest=('sha256:'+(Get-FileHash -LiteralPath $item.FullName).Hash)}
    }
    $localView = @{tag_name="v$Version";id=15;draft=$false;prerelease=$false;published_at='offline';assets=$publicFiles}
    $zipResult = & node (Join-Path $source 'tools/test-release-zip-download.mjs') $Version $localAssets (Join-Path $stage 'zip-acceleration')
    if ($LASTEXITCODE -ne 0) { throw 'ZIP acceleration check failed.' }
    $receipt.zipAcceleration = $zipResult | ConvertFrom-Json
    if ($receipt.zipAcceleration.status -cne 'ZIP_ACCELERATION_VERIFIED' -or $receipt.zipAcceleration.network -ne $false) {
        throw 'Missing offline ZIP acceleration evidence.'
    }
    $fetchCopy = {
        param($assetName,$folder)
        [IO.File]::Copy((Join-Path $localAssets $assetName),(Join-Path $folder $assetName))
        return $true
    }
    $receipt.publicReadbackSimulation = & (Join-Path $source 'tools/receive-release-attachments.ps1') -WorkspaceRoot $root -DownloadRoot $packages -Tag "v$Version" -ReadRelease { $localView } -Fetch $fetchCopy
    if ($receipt.publicReadbackSimulation.status -cne 'RELEASE_READBACK_VERIFIED') { throw 'Offline release readback failed.' }
    [IO.File]::Copy((Join-Path $root 'Release/version.json'),(Join-Path $stage 'Release/version.json'))
    $copy = & (Join-Path $source 'tools/test-release-attachments.ps1') -WorkspaceRoot $stage -Version $Version -ExpectedCommit $ExpectedCommit
    foreach ($name in $checked.sha256.Keys) {
        if ($checked.sha256[$name] -cne $copy.sha256[$name]) { throw "Local delivery changed $name" }
    }
    $manifest = Join-Path $packages 'version.json'
    $zip = Join-Path $packages 'YeManCC.zip'
    $receipt.zipSha256 = $checked.sha256['YeManCC.zip']

    # Simulate the single-file GitHub API writeback in a new, unconnected repository.
    $mock = Join-Path $stage 'Mainline/YeManCC-source/YeManCC'
    $null = New-Item -ItemType Directory -Path $mock
    function Invoke-LocalGit {
        $result = git -C $mock -c core.autocrlf=false -c user.name=Rehearsal -c user.email=rehearsal@local.invalid @args
        if ($LASTEXITCODE) { throw "Local Git simulation failed: $($args[0])" }
        $result
    }
    function Get-LocalContent([string]$Name) {
        $path = Join-Path $mock $Name
        $blob = Invoke-LocalGit rev-parse "HEAD:$Name"
        if ($blob -cne (Invoke-LocalGit hash-object --no-filters -- $path)) { throw "Local version bytes differ from Git: $Name" }
        @{ type='file';encoding='base64';sha=$blob;content=[Convert]::ToBase64String([IO.File]::ReadAllBytes($path),[Base64FormattingOptions]::InsertLineBreaks) }
    }
    & git clone -q --shared --no-tags --no-checkout -- $source $mock
    if ($LASTEXITCODE) { throw 'Cannot clone the pinned commit for local advertisement.' }
    Invoke-LocalGit remote remove origin
    Invoke-LocalGit sparse-checkout set --no-cone /package.json /version.json
    Invoke-LocalGit checkout -q -b main $ExpectedCommit
    . (Join-Path $source 'tools/release-main-manifest.ps1')
    $current = Get-LocalContent 'version.json'
    $mainPackage = Get-LocalContent 'package.json'
    $payload = New-YmccMainManifestWrite -ExpectedCommit $ExpectedCommit -CurrentCommit (Invoke-LocalGit rev-parse HEAD) -Tag "v$Version" -ManifestPath $manifest -MainManifest $current -MainPackage $mainPackage
    $wire = $payload | ConvertTo-Json -Compress | ConvertFrom-Json
    if ($wire.branch -cne 'main' -or $wire.sha -cne (Invoke-LocalGit rev-parse 'HEAD:version.json')) { throw 'Local manifest write conflict.' }
    [IO.File]::WriteAllBytes((Join-Path $mock 'version.json'),[Convert]::FromBase64String($wire.content))
    Invoke-LocalGit add -- version.json
    Invoke-LocalGit commit -q --no-gpg-sign -m $wire.message
    $advertised = Invoke-LocalGit rev-parse HEAD
    $delta = @(Invoke-LocalGit diff --name-only 'HEAD^' HEAD)
    if ((Invoke-LocalGit rev-parse 'HEAD^') -cne $ExpectedCommit -or $delta.Count -ne 1 -or $delta[0] -cne 'version.json') { throw 'Unexpected manifest delta.' }
    $receipt.mainReadback = Confirm-YmccMainManifestWrite -Payload $payload -WrittenCommit $advertised -CurrentCommit (Invoke-LocalGit rev-parse main) -MainManifest (Get-LocalContent 'version.json') -MainPackage (Get-LocalContent 'package.json') -PackageBlob $mainPackage.sha
    $baseline = & (Join-Path $source 'tools/sync-quick-export-release.ps1') -WorkspaceRoot $stage -ProgramZip $zip -ReleaseManifest $manifest -PublishedMainCommit $advertised
    if ($baseline.version -cne $Version -or $baseline.zipSha256 -ine $receipt.zipSha256 -or $baseline.mainCommit -cne $advertised -or
        $baseline.manifestSha256 -ine $receipt.mainReadback.manifestSha256 -or $baseline.zipSha256 -ine $receipt.mainReadback.zipSha256) { throw 'Quick export simulation drift.' }
    $receipt.isolatedBaseline = $baseline
    $receipt.workspaceHandoff = & (Join-Path $source 'tools/test-local-workspace-handoff.ps1') -EvidenceDir $stage -ReleaseManifest $manifest -ProgramZip $zip -PublishedMainCommit $advertised
    if ($receipt.workspaceHandoff.status -cne 'WORKSPACE_HANDOFF_VERIFIED' -or
        $receipt.workspaceHandoff.zipSha256 -ine $baseline.zipSha256) { throw 'Workspace handoff rehearsal failed.' }

    $buildRoot = Join-Path $stage 'installer'
    & (Join-Path $source 'installer/build.ps1') -WorkspaceRoot $stage -BuildRoot $buildRoot -ProgramZip $zip -ReleaseManifest $manifest -InstallerRevision $InstallerRevision | Out-Host
    $build = Get-Content -LiteralPath (Join-Path $buildRoot 'build-record.json') -Raw | ConvertFrom-Json
    $fileVersion = "$Version.$InstallerRevision"
    $expected = Join-Path $buildRoot "安装野蛮控制台YeManCC-$Version-$InstallerRevision.exe"
    if ($build.programVersion -cne $Version -or $build.installerFileVersion -cne $fileVersion -or
        $build.embeddedProgramZipSha256 -ine $receipt.zipSha256 -or $build.artifact -cne $expected -or
        (Get-FileHash -LiteralPath $expected).Hash -ine $build.sha256) { throw 'Installer build identity mismatch.' }
    $unpack = Join-Path $stage 'validate'
    $process = Start-Process -FilePath $expected -ArgumentList '--validate',('"'+$unpack+'"') -PassThru -WindowStyle Hidden
    if (!$process.WaitForExit(120000) -or $process.ExitCode -ne 0) { throw 'Isolated installer validation failed or timed out.' }
    $check = Get-Content -LiteralPath (Join-Path $unpack 'validation.json') -Raw | ConvertFrom-Json
    if ($check.Status -cne 'LOCAL_PAYLOAD_VERIFIED' -or $check.Version -cne $Version -or $check.CoreVersion -cne $fileVersion -or
        $check.SystemActions -cne 'NOT_RUN' -or (Get-FileHash -LiteralPath (Join-Path $unpack 'program.zip')).Hash -ine $receipt.zipSha256) {
        throw 'Installer did not reproduce the exact program ZIP.'
    }
    $receipt.installerSha256 = $build.sha256
    $downloadTest = Join-Path $stage 'download-rehearsal'
    $result = & node (Join-Path $source 'tools/test-release-installer-download.mjs') $downloadTest $expected $Version $InstallerRevision $build.sha256
    if ($LASTEXITCODE -ne 0) { throw 'Installer delivery verification failed.' }
    $receipt.downloadRehearsal = $result | ConvertFrom-Json
    if ($receipt.downloadRehearsal.status -cne 'INSTALLER_DOWNLOAD_REHEARSAL_OK' -or
        $receipt.downloadRehearsal.network -ne $false -or $receipt.downloadRehearsal.digest -ine "sha256:$($build.sha256)") {
        throw 'Installer delivery rehearsal did not identify this exact file.'
    }
    $receipt.status = 'LOCAL_DELIVERY_VERIFIED'
    [pscustomobject]$receipt
} catch {
    $receipt.status = 'FAIL'
    $receipt.error = $_.Exception.Message
    throw
} finally {
    $receipt | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage 'delivery.json') -Encoding utf8
}
