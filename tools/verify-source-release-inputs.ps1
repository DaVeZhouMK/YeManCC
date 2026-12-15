[CmdletBinding()]
param([string]$ProjectRoot = '')
$ErrorActionPreference = 'Stop'
if (-not $ProjectRoot) { $ProjectRoot = Split-Path -Parent $PSScriptRoot }
$root = [IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\')
# The build refreshes the child manifest's digests. Before building, require
# all of its actual inputs, even on a host with an existing installation.
$child = Join-Path $root 'CustomSteamLibrary'
$manifestPath = Join-Path $child 'package-manifest.json'
if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'CSL_SOURCE_MANIFEST_MISSING: CustomSteamLibrary/package-manifest.json' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.packageId -cne 'custom-steam-library' -or $manifest.packageType -cne 'green-child' -or
    !$manifest.fileIndex -or !$manifest.files -or !$manifest.managedPaths) { throw 'CSL_SOURCE_MANIFEST_INVALID' }
$indexed = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($entry in $manifest.fileIndex) {
  $relative = ([string]$entry.path).Replace('\','/')
  if (!$relative -or $relative -match '(^/|:|(^|/)\.{1,2}(/|$)|//|[. ](/|$)|/$)' -or !$indexed.Add($relative)) {
    throw "CSL_SOURCE_INDEX_INVALID: $relative"
  }
  $file = Join-Path $child $relative
  if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "CSL_SOURCE_FILE_MISSING: CustomSteamLibrary/$relative" }
}
foreach ($key in 'files','managedPaths') {
  $listed = [string[]]@($manifest.$key | ForEach-Object { ([string]$_).Replace('\','/') })
  if ($listed.Count -ne $indexed.Count -or !$indexed.SetEquals($listed)) { throw "CSL_SOURCE_COVERAGE_MISMATCH: $key" }
}
foreach ($file in 'CustomSteamLibrary.exe','SteamArtworkLab.exe','workspace-ui/index.html') {
  if (!$indexed.Contains($file)) { throw "CSL_SOURCE_REQUIRED_ENTRY_MISSING: $file" }
}
Write-Output "CSL_SOURCE_INPUTS_OK files=$($indexed.Count)"
$lock = Get-Content -LiteralPath (Join-Path $root 'tools\release-assets.lock.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($entry in @($lock.files)) {
  $key = [string]$entry.fallbackPath
  if (-not $key.StartsWith('PowerControl/') -or $key.Contains('..')) { throw "Unsafe locked source path: $key" }
  $file = Join-Path $root $key
  if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file).Hash -ine [string]$entry.sha256) { throw "Repository-local locked source missing/changed: $key" }
}
$cli = Join-Path $root 'PowerControl\redist\HidHideCLI.exe'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf) -or (Get-FileHash -LiteralPath $cli).Hash -ine '9DD283FEDFBD301E1A574A3D4B8663F6274CCB5C896F468ED55A6239F9ADE270') { throw 'Repository-local approved HidHide CLI missing/changed' }
# The TDP sidecar is source-owned metadata, not mutable runtime JSON.
. (Join-Path $PSScriptRoot 'lib\tdp-runtime-manifest.ps1')
$tdpManifest = Assert-YmccTdpRuntimeManifestPayload -ManifestPath (Join-Path $root 'PowerControl\pawnio\tdp-runtime-manifest.json') -PayloadRoot (Join-Path $root 'PowerControl\pawnio') -SourceFile (Join-Path $root 'PowerControl\pawnio\YeManTdpCtl.py') -RecipeFile (Join-Path $root 'PowerControl\pawnio\YeManTdpCtl.spec')
Write-Output ('TDP_SOURCE_MANIFEST_OK helper=' + $tdpManifest.HelperSha256)

Write-Output 'REPOSITORY_SOURCE_ASSETS_OK (no installed-product fallback required)'
