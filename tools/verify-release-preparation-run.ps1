#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\z')][string]$Repository,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidatePattern('^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z')][string]$Tag
)

$ErrorActionPreference = 'Stop'

function Get-ApiPages([string]$Endpoint) {
    $json = & gh api --method GET --paginate --slurp $Endpoint
    if ($LASTEXITCODE -ne 0 -or !$json) { throw "Cannot verify GitHub preparation: $Endpoint" }
    $json -join "`n" | ConvertFrom-Json
}

$endpoint = "repos/$Repository/actions/workflows/release-prepare.yml/runs"
# GitHub can omit successful runs from its status index. Check status and conclusion on the returned runs below.
$pages = Get-ApiPages "${endpoint}?event=workflow_dispatch&head_sha=$ExpectedCommit&per_page=100"
foreach ($run in $pages.workflow_runs) {
    if ($run.head_sha -cne $ExpectedCommit -or $run.event -cne 'workflow_dispatch' -or
        $run.status -cne 'completed' -or $run.conclusion -cne 'success' -or !$run.id) { continue }

    # Check-only runs save diagnostics, not this artifact.
    $artifactPages = Get-ApiPages "repos/$Repository/actions/runs/$($run.id)/artifacts?per_page=100"
    $name = "release-preparation-$Tag-$($run.id)"
    $matches = @($artifactPages.artifacts | Where-Object {
        $_.name -ceq $name -and $_.expired -is [bool] -and !$_.expired -and
            [string]$_.id -cmatch '^[1-9][0-9]*\z' -and [string]$_.size_in_bytes -cmatch '^[1-9][0-9]*\z'
    })
    if ($matches.Count -eq 1) {
        [pscustomobject]@{ status = 'GITHUB_FULL_PREPARATION_VERIFIED'; commit = $ExpectedCommit; tag = $Tag; runId = $run.id; artifactId = $matches[0].id }
        return
    }
}

throw "GITHUB_FULL_PREPARATION_REQUIRED: run release-prepare.yml with build_packages=true for $ExpectedCommit ($Tag) and verify its package artifact before pushing the tag."
