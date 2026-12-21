#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WorkspaceRoot,
    [Parameter(Mandatory)][string]$DownloadRoot,
    [Parameter(Mandatory)][ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+\z')][string]$Tag,
    [scriptblock]$ReadRelease = {
        try {
            Invoke-RestMethod -Uri "https://api.github.com/repos/DaVeZhouMK/YeManCC/releases/tags/$Tag" -MaximumRedirection 0 -TimeoutSec 20
        } catch { return $null }
    },
    [scriptblock]$Fetch,
    [scriptblock]$Wait = { param($seconds) Start-Sleep -Seconds $seconds }
)
$ErrorActionPreference = 'Stop'
$packages = Join-Path $WorkspaceRoot 'Release/Packages'
$manifestFile = Join-Path $WorkspaceRoot 'Release/version.json'
$manifest = Get-Content -LiteralPath $manifestFile -Raw -Encoding utf8 | ConvertFrom-Json
$names = @('YeManCC.zip',"YeManCC-source-$Tag.zip",'version.json','SHA256SUMS.txt')
$files = [ordered]@{}
foreach ($name in $names) {
    $file = Get-Item -LiteralPath (Join-Path $packages $name)
    if ($file.Length -le 0 -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Invalid build attachment: $name" }
    $files[$name] = [ordered]@{size=$file.Length;sha256=(Get-FileHash -LiteralPath $file.FullName).Hash;id=$null;attempts=0}
}
if ("v$($manifest.version)" -cne $Tag -or $files['YeManCC.zip'].sha256 -ine $manifest.sha256 -or
    $files['YeManCC.zip'].size -ne $manifest.packageBytes -or
    $files['version.json'].sha256 -ine (Get-FileHash -LiteralPath $manifestFile).Hash) {
    throw 'Published asset inputs disagree with the release manifest.'
}

function Read-PinnedRelease([string]$ExpectedId) {
    for ($read = 1; $read -le 3; $read++) {
        $view = & $ReadRelease
        if ($null -ne $view) { break }
        if ($read -eq 3) { throw 'Cannot read stable release after 3 attempts.' }
        & $Wait $read | Out-Null
    }
    if ($view.tag_name -cne $Tag -or $view.draft -ne $false -or $view.prerelease -ne $false -or
        !$view.published_at -or [string]$view.id -cnotmatch '^[1-9][0-9]*\z') { throw 'Expected the published stable release.' }
    if ($ExpectedId -and $ExpectedId -cne [string]$view.id) { throw 'Release changed during readback.' }
    if (@($view.assets | Where-Object { $_.name -eq 'YeManCC-Complete.zip' }).Count) { throw 'Retired ZIP name in public assets.' }
    $ids = [Collections.Generic.HashSet[string]]::new()
    foreach ($leaf in $names) {
        $found = @($view.assets | Where-Object { $_.name -eq $leaf })
        $local = $files[$leaf]
        if ($found.Count -ne 1 -or $found[0].name -cne $leaf -or $found[0].state -cne 'uploaded' -or
            [string]$found[0].id -cnotmatch '^[1-9][0-9]*\z' -or !$ids.Add([string]$found[0].id) -or
            $found[0].size -ne $local.size -or $found[0].digest -ine "sha256:$($local.sha256)") {
            throw "Published attachment metadata mismatch: $leaf"
        }
        if ($ExpectedId -and $local.id -cne [string]$found[0].id) { throw "Attachment changed during readback: $leaf" }
        $local.id = [string]$found[0].id
    }
    [string]$view.id
}

$releaseId = Read-PinnedRelease
$stage = $DownloadRoot + '.incoming-' + [guid]::NewGuid().ToString('N')
$complete = Join-Path $stage 'verified'
$null = New-Item -ItemType Directory -Path $complete
foreach ($name in $names) {
    $file = $files[$name]
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        $file.attempts = $attempt
        # Each attempt has an empty directory. A failed CLI can leave a partial file.
        $dir = Join-Path $stage "$name-$attempt"
        $null = New-Item -ItemType Directory -Path $dir
        if ($Fetch) {
            # Hosted CI and offline simulations supply their own transport.
            $ok = & $Fetch $name $dir
        } elseif ($name.EndsWith('.zip')) {
            $kind = if ($name -ceq 'YeManCC.zip') { 'program' } else { 'source' }
            $worker = Join-Path $PSScriptRoot 'release-zip-download.mjs'
            $header = Join-Path $PSScriptRoot '../native/update_download_routes.h'
            $digest = 'sha256:' + $file.sha256.ToLowerInvariant()
            $ok = & {
                $PSNativeCommandUseErrorActionPreference = $false
                & node --use-system-ca $worker $manifest.version $kind $dir $dir $header $releaseId $file.id $file.size $digest | Out-Host
                return ($LASTEXITCODE -eq 0)
            }
        } else {
            # Only official GitHub may supply the manifest and checksum list.
            try {
                Invoke-WebRequest -Uri "https://github.com/DaVeZhouMK/YeManCC/releases/download/$Tag/$name" -OutFile (Join-Path $dir $name) -TimeoutSec 45
                $ok = $true
            } catch { $ok = $false }
        }
        $path = Join-Path $dir $name
        if ($ok -is [bool] -and $ok -and (Test-Path -LiteralPath $path -PathType Leaf)) {
            $received = Get-Item -LiteralPath $path
            if ($received.Attributes -band [IO.FileAttributes]::ReparsePoint -or $received.Length -gt $file.size) {
                throw "Unexpected public file or size: $name"
            }
            if ($received.Length -eq $file.size) {
                if ((Get-FileHash -LiteralPath $path).Hash -ine $file.sha256) { throw "Published asset SHA-256 mismatch: $name" }
                [IO.File]::Move($path,(Join-Path $complete $name))
                Write-Host "PUBLIC_ATTACHMENT_HASH_OK $name"
                break
            }
        }
        if ($attempt -eq 3) { throw "Cannot download complete attachment after 3 attempts: $name" }
        & $Wait $attempt | Out-Null
    }
}
$null = Read-PinnedRelease $releaseId
[IO.Directory]::Move($complete,$DownloadRoot)
[pscustomobject]@{status='RELEASE_READBACK_VERIFIED';releaseId=$releaseId;tag=$Tag;files=$files;directory=$DownloadRoot}
