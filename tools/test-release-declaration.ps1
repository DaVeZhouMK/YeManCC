#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WorkspaceRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+\z')][string]$Version
)
$ErrorActionPreference = 'Stop'
# Inspect this release's manifest and bytes; no historical fixture receipts are consumed.
$releaseRoot = Join-Path $WorkspaceRoot 'Release'
$manifest = (Get-Content -LiteralPath (Join-Path $releaseRoot 'version.json') -Raw -Encoding UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
$expectedVersion = $Version
if ([string]$manifest.version -cne $expectedVersion) { throw 'Fast release manifest does not match the current tag.' }
if ([string]$manifest.releaseMode -cne 'fast' -or [string]$manifest.fixtureValidation -cne 'NOT_RUN') {
  throw 'Formal fast release requires releaseMode=fast and fixtureValidation=NOT_RUN.'
}
$markers = @(Get-ChildItem -LiteralPath $releaseRoot -Filter 'test-export.json' -File -Recurse -Force -ErrorAction Stop)
if ($markers.Count -gt 0) { throw 'Formal release tree must not contain test-export.json.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $releaseRoot 'Packages/YeManCC.zip'))
try {
  $zipMarkers = @($zip.Entries | Where-Object { $_.FullName.Replace('\', '/') -match '(^|/)test-export\.json$' })
  if ($zipMarkers.Count -gt 0) { throw 'Formal release ZIP must not contain test-export.json.' }
} finally {
  $zip.Dispose()
}
Write-Output 'FAST_RELEASE_DECLARATION_OK releaseMode=fast fixtureValidation=NOT_RUN; complete fixtures were not executed.'
