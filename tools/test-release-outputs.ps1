#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WorkspaceRoot
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($WorkspaceRoot)
$required = @(
  'Release\YeManCC\YeManCC.exe',
  'Release\YeManCC\index.html',
  'Release\PowerControl\pawnio\YeManTdpCtl.exe',
  'Release\PowerControl\pawnio\_internal\python313.dll',
  'Release\YeManCC\update-manifest.json',
  'Release\Packages\YeManCC.zip',
  'Release\version.json'
)
foreach ($relative in $required) {
  if (-not (Test-Path -LiteralPath (Join-Path $root $relative))) {
    throw "Release output missing: $relative"
  }
}
$releaseManifest = (Get-Content -LiteralPath (Join-Path $root 'Release\version.json') -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
$layoutManifestText = Get-Content -LiteralPath (Join-Path $root 'Release\YeManCC\update-manifest.json') -Raw -Encoding UTF8
$layoutManifest = $layoutManifestText.TrimStart([char]0xFEFF) | ConvertFrom-Json
if ([int]$layoutManifest.schemaVersion -ne 1 -or [string]$layoutManifest.packageVersion -ne [string]$releaseManifest.version) {
  throw 'Release update-manifest.json has an invalid schema or package version.'
}
$declaredRoots = @($layoutManifest.roots | ForEach-Object { [string]$_.source } | Sort-Object -Unique)
$requiredRoots = @($layoutManifest.requiredRoots | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object -Unique)
$missingRoots = @($requiredRoots | Where-Object { $_ -notin $declaredRoots })
if ($missingRoots.Count -gt 0) { throw "update-manifest.json misses required roots: $($missingRoots -join ', ')" }
foreach ($definition in @($layoutManifest.roots)) {
  $rootPath = Join-Path $root (Join-Path 'Release' ([string]$definition.source))
  if (-not (Test-Path -LiteralPath $rootPath -PathType Container)) { throw "Release root missing: $($definition.source)" }
  if ($definition.packageManifest -and -not (Test-Path -LiteralPath (Join-Path $rootPath ([string]$definition.packageManifest)) -PathType Leaf)) {
    throw "Release package manifest missing: $($definition.source)/$($definition.packageManifest)"
  }
}
$localHash = (Get-FileHash -LiteralPath (Join-Path $root 'Release\Packages\YeManCC.zip') -Algorithm SHA256).Hash
if ($localHash -ne [string]$releaseManifest.sha256) {
  throw "Release manifest SHA-256 mismatch: expected $($releaseManifest.sha256), got $localHash"
}
if (Test-Path -LiteralPath (Join-Path $root 'Release\Packages\YeManCC-Complete.zip')) {
  throw 'Release\Packages must not contain the incorrect package name YeManCC-Complete.zip.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $root 'Release\Packages\YeManCC.zip'))
try {
  $roots = @($zip.Entries | ForEach-Object {
    $normalized = $_.FullName.Replace('\', '/').TrimStart('/')
    if ($normalized) { ($normalized -split '/')[0] }
  } | Sort-Object -Unique)
  $missingZipRoots = @($requiredRoots | Where-Object { $_ -notin $roots })
  $unexpectedZipRoots = @($roots | Where-Object { $_ -notin $declaredRoots })
  if ($missingZipRoots.Count -gt 0 -or $unexpectedZipRoots.Count -gt 0) {
    throw "YeManCC.zip roots do not match update-manifest.json; missing: $($missingZipRoots -join ', '); unexpected: $($unexpectedZipRoots -join ', '); got: $($roots -join ', ')"
  }
  $layoutManifestEntries = @($zip.Entries | Where-Object { $_.FullName.Replace('\', '/') -eq 'YeManCC/update-manifest.json' })
  if ($layoutManifestEntries.Count -ne 1) {
    throw 'YeManCC.zip must contain exactly one YeManCC/update-manifest.json'
  }
  $flat = @($zip.Entries | Where-Object {
    $normalized = $_.FullName.Replace('\', '/').TrimStart('/')
    $normalized -and ($normalized -split '/').Count -eq 1 -and -not $normalized.EndsWith('/')
  })
  if ($flat.Count -gt 0) { throw 'YeManCC.zip contains flattened YeManCC entries.' }
} finally {
  $zip.Dispose()
}
