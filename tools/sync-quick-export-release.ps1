[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$WorkspaceRoot,
  [Parameter(Mandatory)][string]$ProgramZip,
  [Parameter(Mandatory)][string]$ReleaseManifest,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$PublishedMainCommit
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-version-readback.ps1')
$workspace = (Resolve-Path -LiteralPath $WorkspaceRoot).ProviderPath
$source = Join-Path $workspace 'Mainline/YeManCC-source/YeManCC'
$version = Assert-YmccExportSourceVersion -ProjectRoot $source -ExpectedCommit $PublishedMainCommit
$branch = git -C $source branch --show-current
if ($LASTEXITCODE -ne 0 -or $branch -cne 'main') { throw 'QUICK_EXPORT_SYNC_REQUIRES_MAIN' }
$dirty = @(git -C $source status --porcelain -- version.json package.json)
if ($LASTEXITCODE -ne 0 -or $dirty.Count) { throw 'QUICK_EXPORT_SYNC_VERSION_FILES_DIRTY' }
$manifestPath = (Resolve-Path -LiteralPath $ReleaseManifest).ProviderPath
$mainBlob = git -C $source rev-parse "${PublishedMainCommit}:version.json"
if ($LASTEXITCODE -ne 0) { throw 'QUICK_EXPORT_SYNC_MAIN_MANIFEST_MISSING' }
$downloadedBlob = git -C $source hash-object --no-filters -- $manifestPath
if ($LASTEXITCODE -ne 0 -or $mainBlob -cne $downloadedBlob) { throw 'QUICK_EXPORT_SYNC_MANIFEST_NOT_ADVERTISED' }
$manifestHash = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
$identity = Assert-YmccReleaseZipVersion -ZipPath $ProgramZip -ManifestPath $manifestPath -ExpectedVersion $version
$readBackHead = git -C $source rev-parse --verify 'HEAD^{commit}'
if ($LASTEXITCODE -ne 0 -or $readBackHead -cne $PublishedMainCommit -or (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash -ine $manifestHash) {
  throw 'QUICK_EXPORT_SYNC_INPUT_CHANGED'
}
$dir = Join-Path $workspace 'Build/Exports'
$null = New-Item -ItemType Directory -Path $dir -Force
$baseline = Join-Path $dir 'CURRENT-QUICK-EXPORT-BASELINE.json'
$lock = [IO.File]::Open(($baseline + '.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
  if (Test-Path -LiteralPath $baseline -PathType Leaf) {
    $old = Get-Content -LiteralPath $baseline -Raw | ConvertFrom-Json
    if ($old.schemaVersion -ne 1 -or $old.version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'QUICK_EXPORT_BASELINE_INVALID' }
    if ([version]$version -lt [version]$old.version) { throw 'QUICK_EXPORT_BASELINE_DOWNGRADE' }
    if ($old.version -ceq $version -and ($old.manifestSha256 -ine $manifestHash -or ($old.zipSha256 -and $old.zipSha256 -ine $identity.zipSha256))) {
      throw 'QUICK_EXPORT_BASELINE_SAME_VERSION_DIFFERENT_RELEASE'
    }
  }
  $record = [ordered]@{schemaVersion=1;version=$version;tag="v$version";mainCommit=$PublishedMainCommit;manifestSha256=$manifestHash;zipSha256=$identity.zipSha256.ToLowerInvariant();verifiedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')}
  $tmp = Join-Path $dir ('quick-export-' + [guid]::NewGuid().ToString('N') + '.tmp')
  try {
    $record | ConvertTo-Json | Set-Content -LiteralPath $tmp -Encoding utf8
    if (Test-Path -LiteralPath $baseline -PathType Leaf) { [IO.File]::Replace($tmp,$baseline,[NullString]::Value) }
    else { [IO.File]::Move($tmp,$baseline) }
  } finally { if (Test-Path -LiteralPath $tmp -PathType Leaf) { Remove-Item -LiteralPath $tmp -Force } }
  $record
} finally { $lock.Dispose() }
