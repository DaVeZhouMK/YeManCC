#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WorkspaceRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+\z')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidateSet('formal','prepare','local')][string]$Mode
)
$ErrorActionPreference = 'Stop'
$tag = "v$Version"
$commit = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $commit -cne $ExpectedCommit) { throw 'Source commit changed during build.' }
$archiveRef = $commit
if ($Mode -eq 'formal') {
  $tagCommit = (git rev-parse "$tag^{commit}").Trim()
  if ($LASTEXITCODE -ne 0 -or $tagCommit -cne $commit) { throw 'Source archive does not match the release tag.' }
  $archiveRef = $tag
}
$packageDir = Join-Path $WorkspaceRoot 'Release/Packages'
$sourceName = "YeManCC-source-$tag.zip"
$sourcePath = Join-Path $packageDir $sourceName
git archive --format=zip --prefix=YeManCC/ --output=$sourcePath $archiveRef
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $sourcePath -PathType Leaf)) { throw 'Immutable source archive creation failed.' }
Copy-Item -LiteralPath (Join-Path $WorkspaceRoot 'Release/version.json') -Destination (Join-Path $packageDir 'version.json') -Force
$rows = foreach ($name in @('YeManCC.zip', $sourceName, 'version.json')) {
  (Get-FileHash -LiteralPath (Join-Path $packageDir $name) -Algorithm SHA256).Hash + '  ' + $name
}
[IO.File]::WriteAllText((Join-Path $packageDir 'SHA256SUMS.txt'), (($rows -join "`n") + "`n"), [Text.Encoding]::ASCII)
