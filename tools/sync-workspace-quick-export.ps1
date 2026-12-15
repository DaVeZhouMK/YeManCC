#Requires -Version 7.0
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')][string]$Version,
  [string]$ProgramZip,
  [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$source = Join-Path $root 'Mainline/YeManCC-source/YeManCC'
if ([IO.Path]::GetFullPath($source) -ine (Split-Path -Parent $PSScriptRoot)) {
  throw 'Quick-export sync requires the standard workspace layout.'
}
$pointer = Join-Path $root 'Build/Exports/CURRENT-QUICK-EXPORT-BASELINE.json'
$repo = 'DaVeZhouMK/YeManCC'
$tag = 'v' + $Version

function Read-GitHub([string]$Endpoint) {
  (& (Join-Path $root 'Environment/Bootstrap/Invoke-YmccGitHub.ps1') -Arguments @('api', '--method', 'GET', "repos/$repo/$Endpoint")) | ConvertFrom-Json
}
function Read-ContentBytes($Item) {
  if ($Item.type -cne 'file' -or $Item.encoding -cne 'base64') { throw 'Expected a GitHub file response.' }
  ,([Convert]::FromBase64String(($Item.content -replace '\s', '')))
}
function Assert-Unchanged([string]$Path,[string]$Hash) {
  if ((!$Hash -and (Test-Path -LiteralPath $Path)) -or ($Hash -and
      (![IO.File]::Exists($Path) -or (Get-FileHash -LiteralPath $Path).Hash -cne $Hash))) {
    throw "File changed concurrently: $Path; rerun sync."
  }
}
function Write-Atomic([string]$Path, [string]$Text, [string]$Hash) {
  $tmp = $Path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
  try {
    [IO.File]::WriteAllText($tmp, $Text, [Text.UTF8Encoding]::new($false))
    Assert-Unchanged $Path $Hash
    if ($Hash) {
      $backup = Join-Path $backupDirectory ([IO.Path]::GetFileName($Path))
      [IO.File]::Replace($tmp, $Path, $backup)
      if ((Get-FileHash -LiteralPath $backup).Hash -cne $Hash) {
        throw "File changed concurrently during replacement: $Path; preserved in $backup"
      }
    } else {
      [IO.File]::Move($tmp, $Path)
    }
  } finally {
    if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
  }
}

$release = Read-GitHub 'releases/latest'
if ($release.tag_name -cne $tag -or $release.draft -or $release.prerelease -or !$release.published_at) {
  throw "Expected current public stable $tag, found $($release.tag_name)."
}
$head = [string](Read-GitHub 'git/ref/heads/main').object.sha
if ($head -cnotmatch '^[a-f0-9]{40}$') { throw 'Cannot pin GitHub main.' }
$publicBytes = Read-ContentBytes (Read-GitHub "contents/version.json?ref=$head")
$publicHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($publicBytes)).ToLowerInvariant()
$manifest = [Text.Encoding]::UTF8.GetString($publicBytes).TrimStart([char]0xFEFF) | ConvertFrom-Json
$remotePackage = [Text.Encoding]::UTF8.GetString((Read-ContentBytes (Read-GitHub "contents/package.json?ref=$head"))).TrimStart([char]0xFEFF) | ConvertFrom-Json
$asset = @($release.assets | Where-Object name -CEQ 'version.json')
$archive = @($release.assets | Where-Object name -CEQ 'YeManCC.zip')
if ($manifest.version -cne $Version -or $remotePackage.version -cne $Version -or
    $asset.Count -ne 1 -or $asset[0].state -cne 'uploaded' -or $asset[0].size -ne $publicBytes.Length -or
    $asset[0].digest -cne "sha256:$publicHash" -or $archive.Count -ne 1 -or $archive[0].state -cne 'uploaded' -or
    $archive[0].size -le 0 -or $manifest.sha256 -inotmatch '^[a-f0-9]{64}$' -or $archive[0].digest -ine "sha256:$($manifest.sha256)" -or
    ($manifest.PSObject.Properties['packageBytes'] -and
        (($manifest.packageBytes -isnot [int] -and $manifest.packageBytes -isnot [long]) -or $manifest.packageBytes -ne $archive[0].size))) {
  throw 'Public Release and main do not agree with the requested version and package hash.'
}
$zipHash=([string]$manifest.sha256).ToLowerInvariant()
if ($Apply -and $manifest.PSObject.Properties['packageBytes'] -and !$ProgramZip) {
  throw 'PROGRAM_ZIP_REQUIRED: supply the downloaded release ZIP before changing the quick-export baseline.'
}
if ($ProgramZip) {
  $zip = Get-Item -LiteralPath $ProgramZip -ErrorAction Stop
  if ($zip.Length -ne $archive[0].size -or (Get-FileHash -LiteralPath $zip.FullName).Hash -ine $zipHash) {
    throw 'Downloaded ZIP differs from the public Release.'
  }
}

$manifestPath = Join-Path $source 'version.json'
$packagePath = Join-Path $source 'package.json'
$backupDirectory=$null
$lock=$null
try {
if ($Apply) {
  $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $pointer))
  try { $lock = [IO.File]::Open(($pointer + '.lock'),'OpenOrCreate','ReadWrite','None') }
  catch [IO.IOException] { throw "QUICK_EXPORT_LOCK_UNAVAILABLE: $($_.Exception.Message)" }
}
$manifestBefore = (Get-FileHash -LiteralPath $manifestPath).Hash
$packageBefore = (Get-FileHash -LiteralPath $packagePath).Hash
$sourceText = [IO.File]::ReadAllText($manifestPath)
$packageText = [IO.File]::ReadAllText($packagePath)
$localManifest = $sourceText | ConvertFrom-Json -AsHashtable
$localPackage = $packageText | ConvertFrom-Json -AsHashtable
$hasPointer = [IO.File]::Exists($pointer)
$pin=$null
$priorHash=''
if ($hasPointer) {
  $priorHash = (Get-FileHash -LiteralPath $pointer).Hash
  $pointerText = [IO.File]::ReadAllText($pointer)
  try { $pin = $pointerText | ConvertFrom-Json -ErrorAction Stop }
  catch { if (!$Apply -or !$ProgramZip) { throw } }
  if (!$pin -or $pin.version -isnot [string] -or $pin.version -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z') {
    if (!$Apply -or !$ProgramZip) { throw 'Invalid existing baseline: verified ZIP required for repair.' }
    $pin=$null
  }
  if ($pin -and $pin.schemaVersion -ne 1) { throw 'Unknown quick-export baseline schema.' }
  if ($pin -and $pin.version -ceq $Version -and
      (($pin.manifestSha256 -and $pin.manifestSha256 -ine $publicHash) -or ($pin.zipSha256 -and $pin.zipSha256 -ine $zipHash))) {
    throw 'QUICK_EXPORT_BASELINE_SAME_VERSION_DIFFERENT_RELEASE'
  }
}
foreach ($current in (@($localManifest.version, $localPackage.version) + @($pin.version | Where-Object { $_ }))) {
  if ($current -cnotmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$') { throw 'Invalid local quick-export version.' }
  if ([version]$current -gt [version]$Version) { throw "Refusing to downgrade quick-export inputs from $current to $Version." }
}

if ($Apply) {
  if ([string](Read-GitHub 'git/ref/heads/main').object.sha -cne $head) { throw 'GitHub main changed during verification; retry.' }
  Assert-Unchanged $packagePath $packageBefore
  Assert-Unchanged $manifestPath $manifestBefore
  Assert-Unchanged $pointer $priorHash
  $updatePin = !$pin -or $pin.version -cne $Version -or $pin.tag -cne $tag -or $pin.mainCommit -cne $head -or
      $pin.manifestSha256 -ine $publicHash -or $pin.zipSha256 -ine $zipHash
  if ($updatePin -or $localManifest.version -cne $Version -or $localPackage.version -cne $Version) {
    $backupDirectory=Join-Path (Split-Path -Parent $pointer) ('QuickExportSyncBackup/' + [guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path $backupDirectory
  }
  # Publish the floor first. An interrupted local sync then fails closed at export time.
  if ($updatePin) {
    $receipt = [ordered]@{schemaVersion=1;version=$Version;tag=$tag;mainCommit=$head;manifestSha256=$publicHash;zipSha256=$zipHash;verifiedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')}
    Write-Atomic $pointer (($receipt | ConvertTo-Json) + "`n") $priorHash
  }
  if ($localManifest.version -cne $Version) {
    $localManifest.version = $Version
    $localManifest.notes = [string]$manifest.notes
    foreach ($name in @('sha256','publishedAt')) { if ($localManifest.Contains($name)) { $localManifest[$name] = '' } }
    foreach ($name in 'packageBytes','buildId','nativeSha256','pluginSha256') { $localManifest.Remove($name) }
    Write-Atomic $manifestPath (($localManifest | ConvertTo-Json -Depth 100) + "`n") $manifestBefore
  }
  if ($localPackage.version -cne $Version) {
    $localPackage.version = $Version
    Write-Atomic $packagePath (($localPackage | ConvertTo-Json -Depth 100) + "`n") $packageBefore
  }
}

. (Join-Path $source 'tools/release-version-readback.ps1')
$checked = Assert-YmccExportSourceVersion $source $Version ''
$readback = Get-Content -LiteralPath $pointer -Raw -Encoding UTF8 | ConvertFrom-Json
if ($readback.schemaVersion -ne 1 -or $readback.version -cne $Version -or $readback.tag -cne $tag -or
    $readback.mainCommit -cne $head -or $readback.manifestSha256 -ine $publicHash -or
    (($Apply -or $readback.zipSha256) -and $readback.zipSha256 -ine $zipHash)) {
  throw 'Quick-export baseline readback failed.'
}
Assert-YmccQuickExportFloor $source $checked
[pscustomobject]@{status='QUICK_EXPORT_HANDOFF_VERIFIED';version=$checked;mainCommit=$head;baseline=$pointer;source=$source
  zipSha256=$readback.zipSha256;manifestSha256=$publicHash;backupDirectory=$backupDirectory}
} finally { if ($lock) { $lock.Dispose() } }
