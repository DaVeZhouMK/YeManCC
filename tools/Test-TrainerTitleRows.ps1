#requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$TranslationCatalog, [switch]$Measure)
$ErrorActionPreference = 'Stop'
$catalog = Get-Item -LiteralPath $TranslationCatalog
if ($catalog -isnot [IO.FileInfo] -or $catalog.Length -gt 8MB) { throw 'Expected a bounded translation catalog.' }
$rows = @(Get-Content -LiteralPath $catalog.FullName -Raw -Encoding UTF8 | ConvertFrom-Json | ForEach-Object { $_ })
if ($rows.Count -lt 1000) { throw 'Expected a representative translation catalog.' }
$module = Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'PowerControl/Trainer/TrainerBackend.psm1') -Force -DisableNameChecking -PassThru
& $module {
    param($rows, $measure)
    # Original Resolve-TrainerAliases predicate with the current normalization helpers.
    function Find-TrainerTitleRowsBaseline([object[]]$Rows, [string]$Key) {
        $Rows | Where-Object {
            $row = $_
            @('en_US','zh_CN','zh_TW' | Where-Object { (Get-TrainerNameKey ([string](Get-TrainerProperty $row $_ ''))) -eq $Key }).Count -gt 0
        }
    }
    function Assert-SameRows($scan, [string]$key, [int]$count = -1) {
        $baseline = @(Find-TrainerTitleRowsBaseline $scan $key)
        $candidate = @(Find-TrainerTitleRows $scan $key)
        if ($candidate.Count -ne $baseline.Count -or ($count -ge 0 -and $candidate.Count -ne $count)) {
            throw "Unexpected match count for '$key'."
        }
        for ($i = 0; $i -lt $baseline.Count; $i++) {
            if (![object]::ReferenceEquals($baseline[$i], $candidate[$i])) { throw "Matched row or order differs for '$key'." }
        }
    }
    $picked = @($rows | Where-Object { $_.en_US -ceq 'Red Dead Redemption 2' })
    if ($picked.Count -ne 1 -or !(Get-TrainerProperty $picked[0] 'zh_CN' '')) { throw 'Missing representative RDR2 titles.' }
    foreach ($title in @($picked[0].en_US,$picked[0].zh_CN,'Red Dead Redemption')) {
        $key = Get-TrainerNameKey $title
        Assert-SameRows $rows $key
        if (!@(Find-TrainerTitleRows $rows $key).Count) { throw "Missing expected title '$title'." }
    }
    Assert-SameRows $rows (Get-TrainerNameKey 'YMCC fixture unknown title 592884') 0
    Assert-SameRows $rows ''
    $first = @{en_US='Match';zh_CN='Match';zh_TW='Other'}
    $second = [pscustomobject]@{en_US='Other';zh_CN='Else';zh_TW='Match'}
    $mixed = @($first, $second, $first, @{en_US='No match'})
    Assert-SameRows $mixed (Get-TrainerNameKey 'Match') 3
    Assert-SameRows $mixed '' 1
    Assert-SameRows @() '' 0
    [pscustomobject]@{rows=$rows.Count; differentialCases=8; powershell=$PSVersionTable.PSVersion.ToString()}
    if (!$measure) { return }
    $key = Get-TrainerNameKey $picked[0].en_US
    $proc = [Diagnostics.Process]::GetCurrentProcess()
    try {
        function Measure-Arm([string]$entry) {
            $proc.Refresh()
            $cpu = $proc.TotalProcessorTime
            $watch = [Diagnostics.Stopwatch]::StartNew()
            for ($i=0; $i -lt 3; $i++) { $null = @(& $entry $rows $key) }
            $watch.Stop()
            $proc.Refresh()
            @{cpuMs=($proc.TotalProcessorTime-$cpu).TotalMilliseconds;wallMs=$watch.Elapsed.TotalMilliseconds}
        }
        for ($pair=0; $pair -lt 6; $pair++) {
            if ($pair % 2) { $b=Measure-Arm Find-TrainerTitleRows; $a=Measure-Arm Find-TrainerTitleRowsBaseline }
            else { $a=Measure-Arm Find-TrainerTitleRowsBaseline; $b=Measure-Arm Find-TrainerTitleRows }
            [pscustomobject]@{pair=($pair+1); baseline=$a; candidate=$b; cpuRatio=$b.cpuMs/$a.cpuMs; wallRatio=$b.wallMs/$a.wallMs}
        }
    } finally { $proc.Dispose() }
} $rows $Measure.IsPresent
