#Requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$EvidenceDir)
$ErrorActionPreference = 'Stop'
$work = Join-Path $EvidenceDir 'readback-retry'
$original = Join-Path $work 'Release/Packages'
$null = New-Item -ItemType Directory -Path $original
$assetNames = @('YeManCC.zip','YeManCC-source-v1.2.3.zip','version.json','SHA256SUMS.txt')
foreach ($leaf in $assetNames) { [IO.File]::WriteAllText((Join-Path $original $leaf),"original fixture $leaf") }
$bundle = Get-Item (Join-Path $original 'YeManCC.zip')
@{version='1.2.3';sha256=(Get-FileHash $bundle.FullName).Hash;packageBytes=$bundle.Length} | ConvertTo-Json |
    Set-Content (Join-Path $original 'version.json') -Encoding utf8
[IO.File]::Copy((Join-Path $original 'version.json'),(Join-Path $work 'Release/version.json'))
$cases = [ordered]@{
    'clean'=''; 'retry-short'=''; 'retry-error'=''; 'read-retry'=''
    'corrupt'='Published asset SHA-256 mismatch'
    'too-big'='Unexpected public file'
    'offline'='Cannot download complete attachment'
    'no-release'='Cannot read stable release'
    'asset-replaced'='Attachment changed'
    'release-replaced'='Release changed'
    'metadata-mismatch'='Published attachment metadata mismatch'
    'duplicate'='Published attachment metadata mismatch'
    'retired'='Retired ZIP'
    'draft'='Expected the published stable release'
}
$rows = foreach ($scenario in $cases.Keys) {
    $state = @{reads=0;fetches=@{};waits=0}
    $output = Join-Path $work $scenario
    $readFixture = {
        $state.reads++
        if ($scenario -eq 'no-release' -or ($scenario -eq 'read-retry' -and $state.reads -eq 1)) { return $null }
        $number = 0
        $assets = foreach ($entry in $assetNames) {
            $f = Get-Item (Join-Path $original $entry)
            @{name=$entry;id=(++$number);state='uploaded';size=$f.Length;digest=('sha256:'+(Get-FileHash $f.FullName).Hash)}
        }
        if ($scenario -eq 'asset-replaced' -and $state.reads -gt 1) { $assets[1].id = 501 }
        if ($scenario -eq 'metadata-mismatch') { $assets[2].size++ }
        if ($scenario -eq 'duplicate') { $assets += $assets[1] }
        if ($scenario -eq 'retired') { $assets += @{name='YeManCC-Complete.zip'} }
        $ref = if ($scenario -eq 'release-replaced' -and $state.reads -gt 1) { 16 } else { 15 }
        @{tag_name='v1.2.3';id=$ref;draft=($scenario -eq 'draft');prerelease=$false;published_at='fixture';assets=$assets}
    }
    $fetchFixture = {
        param($assetName,$folder)
        $state.fetches[$assetName]++
        $from = Join-Path $original $assetName
        $to = Join-Path $folder $assetName
        if (Test-Path -LiteralPath $to) { throw 'Reused earlier attempt bytes.' }
        if ($assetName -eq 'YeManCC-source-v1.2.3.zip') {
            if ($scenario -eq 'offline') { return $false }
            if ($state.fetches[$assetName] -eq 1) {
                if ($scenario -in 'retry-short','retry-error') {
                    [IO.File]::WriteAllText($to,'partial')
                    return ($scenario -eq 'retry-short')
                }
                if ($scenario -in 'too-big','corrupt') {
                    $data = [IO.File]::ReadAllBytes($from)
                    $data[0] = $data[0] -bxor 1
                    [IO.File]::WriteAllBytes($to,$data)
                    if ($scenario -eq 'too-big') { [IO.File]::AppendAllText($to,'+') }
                    return $true
                }
            }
        }
        [IO.File]::Copy($from,$to)
        $true
    }
    $failure = ''
    try {
        $answer = & (Join-Path $PSScriptRoot 'receive-release-attachments.ps1') -WorkspaceRoot $work -DownloadRoot $output -Tag v1.2.3 -ReadRelease $readFixture -Fetch $fetchFixture -Wait { $state.waits++ }
    } catch { $failure = $_.Exception.Message }
    if ($cases[$scenario]) {
        if (!$failure.StartsWith($cases[$scenario]) -or (Test-Path -LiteralPath $output)) { throw "Unexpected $scenario result: $failure" }
    } else {
        if ($failure -or $answer.status -cne 'RELEASE_READBACK_VERIFIED') { throw "Unexpected $scenario failure: $failure" }
        foreach ($entry in $assetNames) {
            if ((Get-FileHash (Join-Path $output $entry)).Hash -cne (Get-FileHash (Join-Path $original $entry)).Hash) { throw "Wrong bytes for $entry" }
        }
    }
    $total = switch ($scenario) {
        'offline' {3}
        {$_ -in 'retry-short','retry-error'} {2}
        {$_ -in 'no-release','metadata-mismatch','duplicate','retired','draft'} {0}
        default {1}
    }
    if ([int]$state.fetches['YeManCC-source-v1.2.3.zip'] -ne $total -or
        [int]$state.fetches['YeManCC.zip'] -ne [int]($total -gt 0) -or
        ($scenario -eq 'no-release' -and $state.reads -ne 3)) { throw "Wrong retry counts: $scenario" }
    [ordered]@{case=$scenario;state=$state;rejection=$failure}
}
$rows | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $work 'results.json')
[pscustomobject]@{status='PASS_READBACK_RETRY';cases=$rows.Count;github='NOT_RUN'}
