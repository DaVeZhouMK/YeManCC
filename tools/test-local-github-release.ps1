#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$CandidateRepo,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][string]$ScratchRoot
)

$ErrorActionPreference = 'Stop'
$CandidateRepo = (Resolve-Path -LiteralPath $CandidateRepo).Path
$ScratchRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ScratchRoot)
$prefix = [IO.Path]::TrimEndingDirectorySeparator($CandidateRepo) + [IO.Path]::DirectorySeparatorChar
if ($ScratchRoot.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $ScratchRoot)) {
    throw 'ScratchRoot must be a new directory outside the candidate repository.'
}
$resolved = & git -C $CandidateRepo rev-parse --verify "$ExpectedCommit^{commit}"
if ($LASTEXITCODE -ne 0 -or $resolved -cne $ExpectedCommit) { throw 'Candidate commit is not available in the source repository.' }

New-Item -ItemType Directory -Path $ScratchRoot | Out-Null
$source = Join-Path $ScratchRoot 'Mainline/YeManCC-source/YeManCC'
New-Item -ItemType Directory -Path (Split-Path -Parent $source) | Out-Null
# Share immutable objects only; do not read or copy the working tree.
& git clone --shared --no-checkout -- $CandidateRepo $source
if ($LASTEXITCODE -ne 0) { throw 'Local release clone failed.' }
& git -C $source checkout --detach $ExpectedCommit
if ($LASTEXITCODE -ne 0) { throw 'Local release checkout failed.' }
$head = & git -C $source rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $head -cne $ExpectedCommit) { throw 'Local release checkout drifted.' }
foreach ($relative in 'node_modules','src/version.ts','native/version.h') {
    if (Test-Path -LiteralPath (Join-Path $source $relative)) { throw "Checkout is not clean: $relative" }
}

$msvc = & (Join-Path $source 'tools/enter-release-msvc.ps1') -EvidenceDir $ScratchRoot
$msvc | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ScratchRoot 'msvc.json') -Encoding utf8
& (Join-Path $source 'tools/test-release-frontend.ps1') -EvidenceDir $ScratchRoot
$changes = & git -C $source status --porcelain --untracked-files=no
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Precheck modified tracked candidate sources.' }
$receipt = [pscustomobject]@{
    status = 'PASS_LOCAL_CI_PRECHECK_ONLY'; commit = $head; checkout = $source
    toolset = $msvc.toolset; frontend = 'PASS'; github = 'NOT_RUN'; nativeCompile = 'NOT_RUN'; packageBuild = 'NOT_RUN'
}
$receipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $ScratchRoot 'local-ci-precheck.json') -Encoding utf8
$receipt
