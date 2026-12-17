#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EvidenceDir,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+\z')][string]$Version,
    [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath $ProjectRoot).ProviderPath
$root = Join-Path $EvidenceDir 'offline-release-gates'
$null = New-Item -ItemType Directory -Path $root
$repo = 'offline/rehearsal'
$tag = "v$Version"
$other = if ($ExpectedCommit -ceq ('a'*40)) { 'b'*40 } else { 'a'*40 }
$cases = [Collections.Generic.List[string]]::new()

# Run the real two read-only clients. Substitute only their HTTP transport,
# scoped to this script. Unexpected requests must never fall through to gh.exe.
function gh {
    $repo = 'offline/rehearsal'
    if ($args[0] -cne 'api' -or $args[1] -cne '--method' -or $args[2] -cne 'GET') { throw 'Only offline API GETs are supported.' }
    $endpoint = [string]$args[-1]
    Set-Variable -Scope 1 -Name LASTEXITCODE -Value 0
    if ($args[3] -ceq '--paginate' -and $args[4] -ceq '--slurp') {
        if ($endpoint -ceq "repos/$repo/actions/workflows/release-prepare.yml/runs?event=workflow_dispatch&head_sha=$ExpectedCommit&per_page=100") {
            $run = @{id=42;event='workflow_dispatch';status='completed';conclusion='success';head_sha=$ExpectedCommit}
            if ($case -eq 'wrong-run') { $run.head_sha = $other }
            if ($case -eq 'push-only') { $run.event = 'push' }
            return ConvertTo-Json -Depth 6 -InputObject @(@{workflow_runs=@(@{id=40;event='workflow_dispatch';status='completed';conclusion='failure';head_sha=$ExpectedCommit},@{id=41;event='workflow_dispatch';status='in_progress';conclusion=$null;head_sha=$ExpectedCommit})},@{workflow_runs=@($run)})
        }
        if ($endpoint -ceq "repos/$repo/actions/runs/42/artifacts?per_page=100") {
            $item = @{name="release-preparation-$tag-42";id=123;expired=($case -eq 'expired');size_in_bytes=400}
            if ($case -eq 'diagnostics') { $item.name='release-preparation-diagnostics-42' }
            if ($case -eq 'no-artifact-id') { $item.Remove('id') }
            if ($case -eq 'empty') { $item.size_in_bytes=0 }
            $items = @($item)
            if ($case -eq 'duplicate') { $items += $item }
            return ConvertTo-Json -Depth 6 -InputObject @(@{artifacts=$items})
        }
        throw "Unexpected paginated request: $endpoint"
    }
    if ($args -cnotcontains '--include') { throw "Expected HTTP response headers: $endpoint" }
    $main = if ($case -eq 'main-moved') { $other } else { $ExpectedCommit }
    $body = $null
    switch -CaseSensitive ($endpoint) {
        "repos/$repo" { $body=@{archived=$false;disabled=$false} }
        "repos/$repo/branches/main" { $body=@{commit=@{sha=$main};protected=$false} }
        "repos/$repo/contents/version.json?ref=$main" { $body=Get-OfflineFile 'version.json' }
        "repos/$repo/contents/package.json?ref=$main" { $body=Get-OfflineFile 'package.json' }
        "repos/$repo/git/matching-refs/tags/$tag" {
            $body=@()
            if (($mode -eq 'formal' -and $case -ne 'missing-tag') -or $case -eq 'occupied') {
                $sha = if ($case -eq 'wrong-tag') { $other } else { $ExpectedCommit }
                $body=@(@{ref="refs/tags/$tag";object=@{type='commit';sha=$sha}})
            }
        }
        "repos/$repo/releases?per_page=100&page=1" {
            $body=@()
            if ($case -eq 'draft') { $body=@(@{tag_name=$tag;draft=$true;id=201;assets=@()}) }
        }
        "repos/$repo/rules/branches/main" {
            $body=@()
            if ($case -eq 'review') { $body=@(@{type='pull_request'}) }
        }
        default { throw "Unexpected offline endpoint: $endpoint" }
    }
    'HTTP/2.0 200 OK'
    ''
    ConvertTo-Json -InputObject $body -Depth 6 -Compress
}
function Get-OfflineFile([string]$Name) {
    $bytes = [IO.File]::ReadAllBytes((Join-Path $project $Name))
    if ($case -eq 'package-drift' -and $Name -eq 'package.json') {
        $bytes = [Text.Encoding]::UTF8.GetBytes('{"version":"1.2.3.4"}')
    }
    @{type='file';encoding='base64';content=[Convert]::ToBase64String($bytes,[Base64FormattingOptions]::InsertLineBreaks)}
}

function Test-Preflight([string]$case,[string]$mode,[string]$blocker='') {
    $path = Join-Path $root "$case.json"
    $failed = $false
    try {
        & (Join-Path $PSScriptRoot 'github-release-preflight.ps1') -ProjectRoot $project -Mode $mode -Repository $repo -ExpectedCommit $ExpectedCommit -EvidencePath $path -PublicationRecheckOnly | Out-Null
    } catch {
        if (!$blocker -or $_.Exception.Message -notlike 'GitHub release preflight blocked*') { throw }
        $failed=$true
    }
    $result = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
    if ($result.tag -cne $tag -or $result.commit -cne $ExpectedCommit -or !$result.requests.Count -or
        ($blocker -and (!$failed -or $blocker -cnotin $result.blockers.code)) -or
        (!$blocker -and $result.status -cne 'PASS_READONLY_PREFLIGHT')) { throw "Unexpected $case preflight outcome: $path" }
    $cases.Add($case)
}
Test-Preflight prepare prepare
Test-Preflight formal formal
Test-Preflight occupied prepare VERSION_TAG_OCCUPIED
Test-Preflight draft formal RELEASE_ALREADY_EXISTS
Test-Preflight wrong-tag formal REMOTE_TAG_COMMIT_MISMATCH
Test-Preflight missing-tag formal FORMAL_TAG_MISSING
Test-Preflight main-moved formal MAIN_RELEASE_COMMIT_MISMATCH
Test-Preflight package-drift formal MAIN_RELEASE_VERSION_MISMATCH
Test-Preflight review formal MAIN_RULES_REQUIRE_REVIEW
foreach ($case in 'full','wrong-run','push-only','diagnostics','expired','empty','duplicate','no-artifact-id') {
    try {
        $run = & (Join-Path $PSScriptRoot 'verify-release-preparation-run.ps1') -Repository $repo -ExpectedCommit $ExpectedCommit -Tag $tag
        if ($case -ne 'full' -or $run.runId -ne 42 -or $run.artifactId -ne 123) { throw "Wrong hosted preparation decision: $case" }
    } catch {
        if ($case -eq 'full' -or $_.Exception.Message -notlike 'GITHUB_FULL_PREPARATION_REQUIRED:*') { throw }
    }
    $cases.Add($case)
}
. (Join-Path $PSScriptRoot 'release-main-manifest.ps1')
$manifestFixture = Join-Path $root 'generated-version.json'
@{version=$Version;sha256=('a'*64)} | ConvertTo-Json | Set-Content -LiteralPath $manifestFixture -Encoding utf8
function Test-ManifestDecision([string]$Name,[string]$Reason,[scriptblock]$Action) {
    try { $null = & $Action }
    catch {
        if (!$_.Exception.Message.StartsWith($Reason,[StringComparison]::Ordinal)) { throw }
        $cases.Add($Name)
        return
    }
    throw "Manifest decision unexpectedly accepted: $Name"
}
$case = 'readback'
$prior = Get-OfflineFile 'version.json'
$prior.sha = '1'*40
$package = Get-OfflineFile 'package.json'
$package.sha = '2'*40
$plan = @{ExpectedCommit=$ExpectedCommit;Tag=$tag;ManifestPath=$manifestFixture;MainManifest=$prior;MainPackage=$package}
$wire = New-YmccMainManifestWrite @plan -CurrentCommit $ExpectedCommit
if ($wire.branch -cne 'main' -or $wire.sha -cne $prior.sha) { throw 'Wrong manifest target' }
$written = @{type='file';sha=('3'*40);encoding='base64';content=$wire.content}
$confirm = @{Payload=$wire;WrittenCommit=$other;MainManifest=$written;MainPackage=$package;PackageBlob=$package.sha}
$check = Confirm-YmccMainManifestWrite @confirm -CurrentCommit $other
if ($check.version -cne $Version -or $check.mainCommit -cne $other -or $check.manifestSha256 -ine (Get-FileHash $manifestFixture).Hash) { throw 'Wrong manifest receipt' }
$cases.Add('manifest-roundtrip')
Test-ManifestDecision 'same-version-wrong-commit' 'MAIN_CHANGED_BEFORE_ADVERTISEMENT' {
    New-YmccMainManifestWrite @plan -CurrentCommit $other
}
Test-ManifestDecision 'readback-main-moved' 'MAIN_CHANGED_AFTER_ADVERTISEMENT' {
    Confirm-YmccMainManifestWrite @confirm -CurrentCommit $ExpectedCommit
}
$bad = $confirm.Clone()
$bad.PackageBlob = '4'*40
Test-ManifestDecision 'same-version-package-changed' 'MAIN_READBACK_DRIFT' {
    Confirm-YmccMainManifestWrite @bad -CurrentCommit $other
}
$bad = $confirm.Clone()
$bad.MainManifest = $written.Clone()
$bad.MainManifest.content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($manifestFixture) + [byte]32)
Test-ManifestDecision 'manifest-byte-drift' 'MAIN_READBACK_DRIFT' {
    Confirm-YmccMainManifestWrite @bad -CurrentCommit $other
}
$bad = $plan.Clone()
$bad.MainManifest = $prior.Clone()
$bad.MainManifest.encoding = 'none'
Test-ManifestDecision 'unreadable-contents' 'MAIN_FILE_IDENTITY_INVALID' {
    New-YmccMainManifestWrite @bad -CurrentCommit $ExpectedCommit
}
$bad = $plan.Clone()
$bad.MainManifest = $prior.Clone()
$bad.MainManifest.content = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"version":"2147483647.2147483647.2147483647"}'))
Test-ManifestDecision 'downgrade' 'Refusing to replace main/version.json' {
    New-YmccMainManifestWrite @bad -CurrentCommit $ExpectedCommit
}
[pscustomobject]@{status='PASS_OFFLINE_RELEASE_GATES';github='NOT_RUN';cases=$cases;commit=$ExpectedCommit}
