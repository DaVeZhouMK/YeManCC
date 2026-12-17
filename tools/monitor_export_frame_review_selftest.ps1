$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'monitor-frame-review' -ToolsDirectory $PSScriptRoot -Action {
param($reviewScratch)
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Test-WindowBoundary([string]$name, [long]$sample, [long]$shown, $observed, $expected) {
    $archive = Join-Path $reviewScratch ("ymcc-window-" + [guid]::NewGuid().ToString('N') + ".zip")
    $start = 1700000000000L
    $owner = @{writerPid=123;writerProcessCreation100ns='134416114147236690'}
    $summary = @{snapshot=@{session=1;generation=2;relayEpoch=1;seq=7;collectedAt=$start+$sample;fpsPresent=$false}}
    if ($null -ne $observed) { $summary.observedAtMs=$start+$observed }
    $fact = $owner + @{event='pbt-resume-keep-writer';writerPowerGeneration=5;utcEpochMs=$start}
    $event = @{pid=123;writerProcessCreation100ns=$owner.writerProcessCreation100ns;event='desktop-hud-event'
        hudEvent='desktopHud.windowShown';powerGeneration=5;hud=@{visible=$true;shownUtcMs=$start+$shown}}
    $zip = [IO.Compression.ZipFile]::Open($archive,'Create')
    try {
        try {
            $files = @{
                'YeManCC-export-manifest.txt'='exportOperation='+($owner|ConvertTo-Json -Compress)
                'monitor-export-state.json'=($summary|ConvertTo-Json -Compress)
                'sleep-facts.log'=($fact|ConvertTo-Json -Compress)
                'native-lifecycle.log'=($event|ConvertTo-Json -Compress)
            }
            foreach ($key in $files.Keys) {
                $writer=[IO.StreamWriter]::new($zip.CreateEntry($key).Open())
                try { $writer.WriteLine($files[$key]) } finally { $writer.Dispose() }
            }
        } finally { $zip.Dispose() }
        $result = & "$PSScriptRoot/monitor_export_frame_review.ps1" -Archive $archive -Resume | ConvertFrom-Json
        if ($result.resume.resumeUtcMs -ne $start -or $expected -ne $result.resume.firstWindowShownMs -or
            $result.resume.samples -ne 0 -or $result.match -ne 'not-found') { throw "$name failed: $($result | ConvertTo-Json -Compress)" }
        "PASS $name"
    } finally { [IO.File]::Delete($archive) }
}
Test-WindowBoundary 'after-sample' 100 150 200 150
Test-WindowBoundary 'wake-after-sample' -50 150 200 150
Test-WindowBoundary 'after-export' 100 201 200 $null
Test-WindowBoundary 'at-export' 100 200 200 200
Test-WindowBoundary 'legacy-at-sample' 100 100 $null 100
Test-WindowBoundary 'legacy-after-sample' 100 101 $null $null

function Test-SelectedRows([string]$mode) {
    $owner = @{writerPid=123;writerProcessCreation100ns='134416114147236690'}
    $sample = @{session=1;generation=2;relayEpoch=1;seq=7;collectedAt=1700000000000L;fpsPresent=$false}
    $proof = @{presented='below-display-minimum';displayed='foreign-target'}
    $selected = @{gameIsBin=$true;presented=@{captionKind='bin';atLeastOneFps=$false};
        displayed=@{captionKind='exe';atLeastOneFps=$true;name='private-title'}}
    if ($mode -ne 'legacy') { $proof.selectedRowsV1=$selected }
    if ($mode -eq 'invalid') {
        $selected.presented.atLeastOneFps='false'
        $selected.displayed.captionKind='private-title'
    }
    $row = $owner + @{snapshot=$sample;hwinfoFpsEvidence=$proof}
    $neighbor = $owner + @{snapshot=($sample.Clone());hwinfoFpsEvidence=@{selectedRowsV1=@{gameIsBin=$false}}}
    $neighbor.snapshot.seq=8
    $lines = @($row,$neighbor)
    if ($mode -eq 'duplicate') { $lines+=$row }
    $files = @{
        'YeManCC-export-manifest.txt'='exportOperation='+($owner|ConvertTo-Json -Compress)
        'monitor-export-state.json'=(@{snapshot=$sample}|ConvertTo-Json -Compress)
        'monitor-detail.log'=(($lines|ForEach-Object {$_|ConvertTo-Json -Depth 8 -Compress}) -join [Environment]::NewLine)
    }
    $archive = Join-Path $reviewScratch ("ymcc-fps-" + [guid]::NewGuid().ToString('N') + ".zip")
    $zip = [IO.Compression.ZipFile]::Open($archive,'Create')
    try {
        try {
            foreach ($key in $files.Keys) {
                $writer=[IO.StreamWriter]::new($zip.CreateEntry($key).Open())
                try { $writer.WriteLine($files[$key]) } finally { $writer.Dispose() }
            }
        } finally { $zip.Dispose() }
        $text = & "$PSScriptRoot/monitor_export_frame_review.ps1" -Archive $archive
        $result = $text | ConvertFrom-Json
        $actual = $result.selectedRowsV1
        $expected = if ($mode -eq 'duplicate') {'ambiguous'} else {'exact'}
        if ($result.match -ne $expected -or $text -match 'private-title') { throw "Wrong match or unexpected label: $mode" }
        if ($mode -in 'legacy','duplicate') {
            if ($null -ne $actual) { throw "Unexpected sensor evidence: $mode" }
        } elseif ($actual.gameIsBin -ne $true) { throw 'Wrong game identity' }
        elseif ($mode -eq 'invalid') {
            if ($actual.presented -or $actual.displayed) { throw 'Malformed evidence accepted' }
        } elseif ($actual.presented.atLeastOneFps -ne $false -or $actual.displayed.atLeastOneFps -ne $true -or
            $actual.presented.captionKind -ne 'bin' -or $actual.displayed.captionKind -ne 'exe') { throw 'Wrong row details' }
        "PASS selected-rows-$mode"
    } finally { [IO.File]::Delete($archive) }
}
foreach ($mode in 'exact','legacy','invalid','duplicate') { Test-SelectedRows $mode }
}
