#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EvidenceDir,
    [Parameter(Mandatory)][string]$ReleaseManifest,
    [Parameter(Mandatory)][string]$ProgramZip,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}\z')][string]$PublishedMainCommit
)
$ErrorActionPreference = 'Stop'
$work = Join-Path ([IO.Path]::GetFullPath($EvidenceDir)) 'quick-export-handoff'
$null = New-Item -ItemType Directory -Path $work
$bytes = [IO.File]::ReadAllBytes($ReleaseManifest)
$manifest = [Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xfeff) | ConvertFrom-Json
$version = [string]$manifest.version
$manifestHash = (Get-FileHash $ReleaseManifest).Hash.ToLowerInvariant()
$zip = Get-Item -LiteralPath $ProgramZip
$zipHash = (Get-FileHash $zip.FullName).Hash.ToLowerInvariant()
if ($manifest.sha256 -ine $zipHash) { throw 'Invalid rehearsal ZIP.' }
$remotePackage = [Text.Encoding]::UTF8.GetBytes((@{name='ymcc-rehearsal';version=$version} | ConvertTo-Json))
$results = [Collections.Generic.List[object]]::new()
$client = @'
param([string[]]$Arguments)
if ($Arguments.Count -ne 4 -or ($Arguments[0..2] -join ' ') -cne 'api --method GET') { throw 'Only fixture GETs are supported.' }
$endpoint = $Arguments[3]
$ref = $caseData.head
$prefix = 'repos/DaVeZhouMK/YeManCC'
switch -CaseSensitive ($endpoint) {
    "$prefix/releases/latest" { $caseData.release | ConvertTo-Json -Depth 6 }
    "$prefix/git/ref/heads/main" {
        $caseData.pins++
        if ($caseData.pins -eq 2) {
            if ($caseData.mode -eq 'head-moved') { $ref = 'd'*40 }
            if ($caseData.mode -eq 'concurrent-package') { [IO.File]::AppendAllText($caseData.packagePath,' ') }
        }
        @{object=@{sha=$ref}} | ConvertTo-Json
    }
    "$prefix/contents/version.json?ref=$ref" { @{type='file';encoding='base64';content=$caseData.manifest} | ConvertTo-Json }
    "$prefix/contents/package.json?ref=$ref" { @{type='file';encoding='base64';content=$caseData.package} | ConvertTo-Json }
    default { throw "Unexpected offline operation: $endpoint" }
}
'@
foreach ($mode in 'old','interrupted','bad-pointer','same-version-different-zip','wrong-length','head-moved','concurrent-package','future',
                  'zip-swapped','no-zip','busy','snapshot-rollback') {
    $root = Join-Path $work $mode
    $source = Join-Path $root 'Mainline/YeManCC-source/YeManCC'
    $tools = Join-Path $source 'tools'
    $exports = Join-Path $root 'Build/Exports'
    $bootstrap = Join-Path $root 'Environment/Bootstrap'
    $null = New-Item -ItemType Directory -Path $tools,$exports,$bootstrap
    $entry = Join-Path $tools 'sync-workspace-quick-export.ps1'
    foreach ($name in 'sync-workspace-quick-export.ps1','release-version-readback.ps1') {
        [IO.File]::Copy((Join-Path $PSScriptRoot $name),(Join-Path $tools $name))
    }
    [IO.File]::WriteAllText((Join-Path $bootstrap 'Invoke-YmccGitHub.ps1'),$client)
    $packagePath = Join-Path $source 'package.json'
    $local = Join-Path $source 'version.json'
    $pointer = Join-Path $exports 'CURRENT-QUICK-EXPORT-BASELINE.json'
    $from = if ($mode -eq 'future') { '2147483647.0.0' } else { '0.0.0' }
    $old = @{schemaVersion=1;version=$from;tag="v$from";mainCommit=('a'*40);manifestSha256=('b'*64)}
    if ($mode -in 'interrupted','same-version-different-zip') {
        $old.version=$version; $old.tag="v$version"; $old.mainCommit=$PublishedMainCommit; $old.manifestSha256=$manifestHash
        if ($mode -eq 'same-version-different-zip') { $old.zipSha256='c'*64 }
    }
    $current = if ($mode -eq 'interrupted') { $version } else { $from }
    @{version=$current;notes='local';keep=4;sha256='';publishedAt=''} | ConvertTo-Json | Set-Content -LiteralPath $local
    @{name='local';version=$from;scripts=@{privateTask='keep me'}} | ConvertTo-Json | Set-Content -LiteralPath $packagePath
    $prior = if ($mode -eq 'bad-pointer') { '{broken' } else { $old | ConvertTo-Json }
    [IO.File]::WriteAllText($pointer,$prior)
    $before = [IO.File]::ReadAllText($packagePath)
    $beforeManifest = [IO.File]::ReadAllText($local)
    $caseData = @{
        mode=$mode;head=$PublishedMainCommit;pins=0;packagePath=$packagePath
        manifest=[Convert]::ToBase64String($bytes,[Base64FormattingOptions]::InsertLineBreaks)
        package=[Convert]::ToBase64String($remotePackage)
        release=@{tag_name="v$version";draft=$false;prerelease=$false;published_at='2026-01-01';assets=@(
            @{name='version.json';state='uploaded';size=$bytes.Length;digest="sha256:$manifestHash"}
            @{name='YeManCC.zip';state='uploaded';size=$zip.Length;digest="sha256:$zipHash"}
        )}
    }
    if ($mode -eq 'wrong-length') { $caseData.release.assets[1].size++ }
    $expected = @{
        'same-version-different-zip'='SAME_VERSION_DIFFERENT_RELEASE'
        'wrong-length'='Public Release and main'
        'head-moved'='GitHub main changed'
        'concurrent-package'='File changed concurrently'
        'future'='Refusing to downgrade'
        'zip-swapped'='Downloaded ZIP differs'
        'no-zip'='PROGRAM_ZIP_REQUIRED'
        'busy'='QUICK_EXPORT_LOCK_UNAVAILABLE'
    }
    $failed = ''
    $syncArgs = @{Version=$version;Apply=$true;ProgramZip=$zip.FullName}
    if ($mode -eq 'zip-swapped') { $syncArgs.ProgramZip = $ReleaseManifest }
    if ($mode -eq 'no-zip') { $syncArgs.Remove('ProgramZip') }
    $held = if ($mode -eq 'busy') { [IO.File]::Open(($pointer+'.lock'),'CreateNew','ReadWrite','None') }
    try { $result = & $entry @syncArgs }
    catch { $failed = $_.Exception.Message }
    finally { if ($held) { $held.Dispose() } }
    if ($expected.ContainsKey($mode)) {
        if ($failed -notlike ('*'+$expected[$mode]+'*')) { throw "Expected $mode rejection, got: $failed" }
        if ($mode -eq 'concurrent-package') { $before+=' ' }
        if ([IO.File]::ReadAllText($packagePath) -cne $before -or [IO.File]::ReadAllText($pointer) -cne $prior -or
            [IO.File]::ReadAllText($local) -cne $beforeManifest) { throw "Rejected sync changed local state: $mode" }
    } else {
        if ($failed) { throw "Unexpected failure for $mode : $failed" }
        $pin = Get-Content $pointer -Raw | ConvertFrom-Json
        $pkg = Get-Content $packagePath -Raw | ConvertFrom-Json
        $meta = Get-Content $local -Raw | ConvertFrom-Json
        if ($result.status -cne 'QUICK_EXPORT_HANDOFF_VERIFIED' -or $pkg.version -cne $version -or $pkg.scripts.privateTask -cne 'keep me' -or
            $meta.version -cne $version -or $meta.keep -ne 4 -or $pin.zipSha256 -ine $zipHash -or $pin.mainCommit -cne $PublishedMainCommit -or
            $pin.manifestSha256 -ine $manifestHash -or $pin.version -cne $version) { throw "Workspace handoff mismatch: $mode" }
        if ($mode -eq 'bad-pointer' -and [IO.File]::ReadAllText((Join-Path $result.backupDirectory 'CURRENT-QUICK-EXPORT-BASELINE.json')) -cne $prior) {
            throw 'Corrupt baseline backup was not preserved.'
        }
        $synced = [IO.File]::ReadAllText($pointer)
        $again = & $entry -Version $version -Apply -ProgramZip $zip.FullName
        if ($again.backupDirectory -or [IO.File]::ReadAllText($pointer) -cne $synced) { throw 'Repeated sync is not idempotent.' }
        if ($mode -eq 'snapshot-rollback') {
            . (Join-Path $tools 'release-version-readback.ps1')
            $staleSnapshot = Join-Path $exports 'stale'
            $null = New-Item -ItemType Directory -Path $staleSnapshot
            try { Assert-YmccQuickExportFloor $staleSnapshot $from }
            catch { $failed = $_.Exception.Message }
            if ($failed -notlike 'QUICK_EXPORT_VERSION_ROLLBACK:*') { throw 'Old snapshot was not rejected.' }
        }
    }
    $results.Add([ordered]@{mode=$mode;verified=$true;rejection=$failed})
}
$results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $work 'results.json')
[pscustomobject]@{status='WORKSPACE_HANDOFF_VERIFIED';cases=$results.Count;zipSha256=$zipHash;github='NOT_RUN';productionWrites='NOT_RUN'}
