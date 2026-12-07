[CmdletBinding()]
param([Parameter(Mandatory)][string]$ScratchRoot)
$ErrorActionPreference = 'Stop'
$scratch = Get-Item -LiteralPath $ScratchRoot -Force
for ($entry = $scratch; $entry; $entry = $entry.Parent) {
    if ($entry -isnot [IO.DirectoryInfo] -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Use an existing unlinked scratch directory.'
    }
}
$run = New-Item -Path $scratch.FullName -Name ('peak-disposal-test-' + [guid]::NewGuid().ToString('N')) -ItemType Directory
if ($run.Parent.FullName -ine $scratch.FullName) { throw 'Unexpected test directory.' }
$entryPoint = Join-Path $PSScriptRoot 'Compare-YmccCpuPeaks.ps1'
function Assert($condition, [string]$message) { if (!$condition) { throw $message } }
function WriteFixtureJson($directory, $name, $data) {
    $data | ConvertTo-Json -Depth 8 | Out-File -LiteralPath (Join-Path $directory $name) -Encoding utf8 -NoClobber
}
function NewFixture($name) {
    $root = (New-Item -Path $run.FullName -Name $name -ItemType Directory).FullName
    $reports = @(); $traces = @()
    foreach ($i in 1..2) {
        $arm = (New-Item -Path $root -Name ('20261206T180000000Z-0000000' + $i) -ItemType Directory).FullName
        $trace = Join-Path $arm 'YMCC-CPU.etl'
        [IO.File]::WriteAllText($trace, 'small synthetic trace ' + $i)
        $sha = (Get-FileHash -LiteralPath $trace).Hash.ToLowerInvariant()
        $instance = 'YMCC-CPU-' + (Split-Path -Leaf $arm)
        $identity = @{pid=1234; birthFileTime=134000000000000000; diskImageSha256=('1'*64); profileSha256=('2'*64);
            instanceName=$instance; peakSweep=$true; profile='YmccCpuScheduling.Verbose.File'}
        $begin = "2026-12-06T18:0${i}:00.0000000Z"
        $end = "2026-12-06T18:0${i}:10.0000000Z"
        $partial = $name -eq 'partial' -and $i -eq 2
        $window = @{pid=$identity.pid; birthFileTime=$identity.birthFileTime;
            diskImageSha256=$identity.diskImageSha256; heldAlive=$true; beginUtc=$begin; endUtc=$end}
        if ($name -like 'foreground-*' -and !($name -eq 'foreground-mixed' -and $i -eq 2)) {
            $fgPid = if ($name -eq 'foreground-other' -and $i -eq 2) { 1236 } else { 1235 }
            $sample = { param($tick) @{pid=$fgPid; expectedPid=$fgPid; capturedAtQpc=$tick; heldAlive=$true; matched=$true} }
            $points = @(foreach ($j in 0..40) { & $sample (1000 + 250 * $j) })
            if ($name -eq 'foreground-gap' -and $i -eq 2) { $points = @($points[0]) + $points[4..40] }
            $identity.foregroundAdmission = & $sample 10
            $identity.expectedForegroundBirthFileTime = '134000000000000001'
            $window.foreground = @{pid=$fgPid; birthFileTime=$identity.expectedForegroundBirthFileTime; frequency=1000; samples=$points}
            WriteFixtureJson $arm 'FOREGROUND-END.json' (& $sample 12000)
        }
        WriteFixtureJson $arm 'IDENTITY.json' $identity
        WriteFixtureJson $arm 'WPR-STOP.json' @{traceSaved=$true; exitCode=0; sha256=$sha; onlyOwnInstanceStopped=$instance}
        WriteFixtureJson $arm 'PEAK-SWEEP-WINDOW.json' $window
        WriteFixtureJson $arm 'PEAKS.json' @{etl=$trace; sha256=$sha; eventsLost=0; report=@{
            status=if($partial){'PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY'}else{'COMPLETE_SCHEDULER_INTERVAL'}
            beginUtc=$begin; endUtc=$end; targetPid=$identity.pid; unobservedCpuMs=[int]$partial; unboundCpuMs=0
            processes=@(@{role='host'}); peaks=@(@{scope='tree'; windowMs=25; scheduledMs=5; startUtc=$begin; samples=@();
                threads=@(@{pid=$identity.pid; tid=456; process='YeManCC'; role='host'; scheduledMs=5; threadInstance='thread'})})}}
        $reports += Join-Path $arm 'PEAKS.json'
        $traces += $trace
    }
    @{root=$root; reports=$reports; traces=$traces; output=(Join-Path $root 'COMPARISON.json')}
}
function AssertRefused($fixture, [string]$disposable, [string]$reason) {
    $errorText = try { $null = & $entryPoint -PeakReport $fixture.reports -OutputPath $fixture.output -DisposableCaptureRoot $disposable; '' }
        catch { $_.Exception.Message }
    Assert ($errorText -like $reason) "Unexpected refusal: $errorText"
    foreach ($trace in $fixture.traces) { Assert (Test-Path -LiteralPath $trace -PathType Leaf) 'Refusal deleted an input.' }
}
try {
    $default = NewFixture 'default'
    $null = & $entryPoint -PeakReport $default.reports -OutputPath $default.output
    foreach ($trace in $default.traces) { Assert (Test-Path -LiteralPath $trace -PathType Leaf) 'Default deleted an input.' }
    $partial = NewFixture 'partial'
    AssertRefused $partial $partial.root '*Cannot discard trace*'
    foreach ($sceneCase in 'foreground-mixed','foreground-other','foreground-gap') {
        $case = NewFixture $sceneCase
        $reason = if ($sceneCase -eq 'foreground-gap') { '*Foreground samples do not cover*' } else { '*Replay cannot mix foreground*' }
        AssertRefused $case $case.root $reason
    }
    $foreign = NewFixture 'foreign'
    AssertRefused $foreign $default.root '*Cannot discard trace*'
    $tampered = NewFixture 'tampered'
    [IO.File]::AppendAllText($tampered.traces[1], 'changed')
    AssertRefused $tampered $tampered.root '*Trace, identity or window mismatch*'
    $blocked = NewFixture 'existing-output'
    [IO.File]::WriteAllText($blocked.output, 'do not overwrite')
    AssertRefused $blocked $blocked.root '*already exists*'
    Assert ([IO.File]::ReadAllText($blocked.output) -ceq 'do not overwrite') 'Overwrote an existing output.'
    $linked = NewFixture 'linked'
    $alias = New-Item -Path $run.FullName -Name 'alias' -ItemType Junction -Target $linked.root
    try { AssertRefused $linked $alias.FullName '*Linked capture path*' }
    finally { [IO.Directory]::Delete($alias.FullName, $false) }
    $success = NewFixture 'foreground-success'
    $sibling = Join-Path (Split-Path -Parent $success.traces[0]) 'OTHER.etl'
    [IO.File]::WriteAllText($sibling, 'not selected')
    $bytes = ($success.traces | ForEach-Object { (Get-Item -LiteralPath $_).Length } | Measure-Object -Sum).Sum
    $summary = & $entryPoint -PeakReport $success.reports -OutputPath $success.output -DisposableCaptureRoot $success.root | ConvertFrom-Json
    Assert ($summary.discardedTraceCount -eq 2 -and $summary.discardedTraceBytes -eq $bytes) 'Wrong count or byte total.'
    foreach ($trace in $success.traces) { Assert (!(Test-Path -LiteralPath $trace)) 'Disposable trace still present.' }
    foreach ($report in $success.reports) { Assert (Test-Path -LiteralPath $report -PathType Leaf) 'Peak report removed.' }
    Assert (Test-Path -LiteralPath $sibling -PathType Leaf) 'Unselected sibling removed.'
    $receipt = Get-Content -LiteralPath $success.output -Raw | ConvertFrom-Json
    Assert ($receipt.plannedTraceDisposal.Count -eq 2 -and $receipt.repeatedOwners.Count -eq 1) 'Comparison receipt incomplete.'
    Assert ($receipt.foregroundQualification.Count -eq 2 -and $receipt.foregroundQualification[0].samples -eq 41) 'Foreground receipt incomplete.'
    'PASS: default retention, partial interval, foreign root, hash drift, existing output, linked root, foreground identity and continuity checks, and exact disposable cleanup.'
} finally {
    $target = Get-Item -LiteralPath $run.FullName -Force
    if ($target.Parent.FullName -ine $scratch.FullName -or $target.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Refusing to clean an unexpected fixture path.'
    }
    Remove-Item -LiteralPath $target.FullName -Recurse -Force
}
