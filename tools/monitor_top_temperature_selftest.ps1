param([switch]$EmitPackets)
$ErrorActionPreference = 'Stop'
$source = Join-Path (Split-Path -Parent $PSScriptRoot) 'PowerControl/TopMonitor.ps1'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$errors)
if ($errors) { throw ($errors -join "`n") }
$reader = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-HwinfoAll' }, $false)
$body = $reader.Body.EndBlock.Statements |
    Where-Object { $_ -is [System.Management.Automation.Language.TryStatementAst] }
# Exercise the production header and row parser, without opening a live mapping or running the overlay.
$parser = [scriptblock]::Create(($body.Body.Statements | Select-Object -Skip 1 |
    ForEach-Object { $_.Extent.Text }) -join "`n")
$encoding = [System.Text.Encoding]::GetEncoding(28591)

function Assert-Readings($name, $rows, $expectedTemp, $expectedWatts, $stride = 316, $tempValid = $true, $powerValid = $true) {
    $mapName = 'Local\YMCC-TopTemperatureTest-' + [guid]::NewGuid().ToString('N')
    $map = [System.IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew($mapName, [long](48 + $stride * $rows.Count))
    try {
        $acc = $map.CreateViewAccessor()
        try {
            $acc.Write([long]0, [uint32]0x53695748)
            $acc.Write([long]4, [uint32]2)
            $acc.Write([long]32, [uint32]48)
            $acc.Write([long]36, [uint32]$stride)
            $acc.Write([long]40, [uint32]$rows.Count)
            for ($i = 0; $i -lt $rows.Count; $i++) {
                $base = [long](48 + $stride * $i)
                $label, $unit, $type, $value, $utf8 = $rows[$i]
                $acc.Write($base, [uint32]$type)
                $acc.WriteArray($base + 12, $encoding.GetBytes($label), 0, $label.Length)
                $acc.WriteArray($base + 268, $encoding.GetBytes($unit), 0, $unit.Length)
                $acc.Write($base + 284, [double]$value)
                if ($utf8) {
                    $bytes = [Text.Encoding]::UTF8.GetBytes($utf8)
                    $acc.WriteArray($base + 444, $bytes, 0, $bytes.Length)
                }
            }
            $res = @{ tdpW = 0.0; tempC = 0.0; cpuTempValid = $false; cpuPowerValid = $false; ok = $false; err = '' }
            & $parser
            if (!$res.ok -or $res.tempC -ne $expectedTemp -or $res.tdpW -ne $expectedWatts) {
                throw "$name`: got $($res.tempC) C, $($res.tdpW) W; expected $expectedTemp C, $expectedWatts W ($($res.err))"
            }
            if ($res.cpuTempValid -ne $tempValid -or $res.cpuPowerValid -ne $powerValid) {
                throw "$name invalid availability: temp=$($res.cpuTempValid) power=$($res.cpuPowerValid)"
            }
            "PASS $name"
        } finally { $acc.Dispose() }
    } finally { $map.Dispose() }
}

$degree = [char]0xB0
$mixed = @(
    @('CPU Package Power', 'W', 5, 52),
    @('CPU Package Power', 'W', 1, 95),
    @('CPU Package Power', 'W', 2, 115),
    @('CPU Package', 'V', 1, 1.2),
    @('CPU (Tctl/Tdie)', '%', 1, 95),
    @('CPU Package Power', 'C', 5, 97),
    @('CPU Package', 'W', 1, 99),
    @('CPU Package', 'C', 5, 96),
    @('Core Temperatures', 'mW', 1, 94),
    @('Core 0 Temperature', 'C', 1, 93),
    @('Core Distance to TjMAX', 'C', 1, 32)
)
$cores = $mixed + ,@('Core Temperatures', "${degree}C", 0, 90)
$intel = $cores + ,@('CPU Package', "${degree}F", 1, 122)
$amd = $intel + @(@('CPU (Tctl/Tdie)', 'C', 1, 65), @('CPU (Tctl)', 'C', 1, 88))
Assert-Readings 'Reject contradictory units/types and unrelated core readings' $mixed 0 52 -tempValid $false
Assert-Readings 'Use exact Core Temperatures as fallback' $cores 90 52
Assert-Readings 'Intel CPU Package with Fahrenheit conversion stays separate from watts' $intel 50 52
Assert-Readings 'Lossy degree sign preserves the Fahrenheit suffix' @(
    @('CPU Package', '?F', 1, 122),
    @('CPU Package Power', 'W', 5, 34)
) 50 34
Assert-Readings 'Lossy prefix does not hide a watt suffix' @(
    @('CPU Package', '?W', 1, 92),
    @('Core Temperatures', 'C', 1, 51),
    @('CPU Package Power', 'W', 5, 34)
) 51 34
Assert-Readings 'Exact Tctl/Tdie wins over a hotter similarly named reading' $amd 65 52
Assert-Readings 'Keep fallback degrees when v2 contradicts legacy units' @(
    @('Core Temperatures', 'C', 1, 53, 'C'),
    @('CPU Package', 'C', 1, 91, 'W'),
    @('CPU Package Power', 'W', 5, 85, 'C')
) 53 0 460 -powerValid $false
Assert-Readings 'A readable v2 unit can recover a lossy Fahrenheit sensor' @(
    @('CPU Package', '?', 1, 122, [string][char]0x2109),
    @('CPU Package Power', 'W', 5, 34, 'W')
) 50 34 460
Assert-Readings 'Valid zero is not missing' @(
    @('CPU Package', 'C', 1, 0, 'C'),
    @('CPU Package Power', 'W', 5, 0, 'W')
) 0 0 460
Assert-Readings 'Read Fahrenheit suffix from v2 when legacy is blank' @(
    @('CPU Package', '', 1, 122, '?F'),
    @('CPU Package Power', 'W', 5, 34, 'W')
) 50 34 460
Assert-Readings 'Explicit legacy Celsius wins over a damaged v2 unit' @(
    @('CPU Package', 'C', 1, 66, '?F'),
    @('CPU Package Power', 'W', 5, 34, 'W')
) 66 34 460
Assert-Readings 'Reject watt suffixes on either side of a damaged degree sign' @(
    @('CPU Package', 'W', 1, 122, '?F'),
    @('CPU Package', '?F', 1, 122, '?W'),
    @('Core Temperatures', 'C', 1, 51, 'C'),
    @('CPU Package Power', 'W', 5, 34, 'W')
) 51 34 460
Assert-Readings 'Missing readings are not measured zeroes' @(
    @('CPU Package', 'C', 0, 77, 'W'),
    @('CPU Package Power', 'W', 0, 99, 'C')
) 0 0 460 -tempValid $false -powerValid $false

$fresh = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-HwSampleFresh'}, $false)
. ([scriptblock]::Create($fresh.Extent.Text))
$lifetime = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-HwLifetimeMs'}, $false)
. ([scriptblock]::Create($lifetime.Extent.Text))
$loop = $ast.Find({param($n) $n -is [System.Management.Automation.Language.WhileStatementAst]}, $false)
$statements = ($loop.Body.Statements | Where-Object {$_ -is [System.Management.Automation.Language.TryStatementAst]}).Body.Statements
$start = 0
while ($start -lt $statements.Count -and !$statements[$start].Extent.Text.StartsWith('$publishMs =')) { $start++ }
if ($start -ge $statements.Count -or !$statements[-1].Extent.Text.StartsWith('Write-Atomic ')) { throw 'Expected publish block' }
$publish = [scriptblock]::Create(($statements[($start+1)..($statements.Count-3)].Extent.Text -join "`n"))
function Assert-Publish($period,$age,$expectedDown,$cpuPct=31) {
    $hw = @{ok=$true;poll=1700000000L;period=$period;cpuPowerValid=$true;cpuTempValid=$true;tempC=65;tdpW=34;freqMhz=4100;chargeW=12;cpuUsage=42;gpuPowerW=13;gpuClockMhz=1200;remainMin=90}
    $publishMs = 1700000000000L + $age
    $batteryStatusMs = $publishMs - 1000
    $power = @{remainMin=47}
    $hwDown=$false
    $ac=$false
    $hasBattery=$true
    . $publish
    $packet = $json | ConvertFrom-Json
    $cpuValid = $null -ne $cpuPct
    $cpuTime = if ($cpuValid) { $publishMs } else { 0L }
    if ($packet.hwDown -ne $expectedDown -or $packet.cpuTempValid -eq $expectedDown -or $packet.cpuPowerValid -eq $expectedDown -or
        ($cpuValid -and $packet.cpuUsage -ne $cpuPct) -or $packet.cpuUsageValid -ne $cpuValid -or $packet.cpuUsageTs -ne $cpuTime -or
        $packet.batteryStatusTs -ne $batteryStatusMs) { throw "Invalid availability for $period / $age" }
    $expectedTs = if ($expectedDown) { 0L } else { [math]::Min(1700000000000L,$publishMs) }
    $expectedLifetime = if ($period -ge 3000) {6000} else {5000}
    if ($packet.ts -ne $expectedTs -or $packet.hwLifetimeMs -ne $expectedLifetime) { throw 'HW time was renewed at publication' }
    if ($expectedDown) {
        if ($packet.tempC -or $packet.tdpW -or $packet.freqMhz -or $packet.chargeW -or $packet.gpuPowerW -or $packet.gpuClockMhz -or $packet.remainMin -ne 47) { throw 'Expired HW values leaked' }
    } elseif ($packet.tempC -ne 65 -or $packet.tdpW -ne 34 -or $packet.remainMin -ne 90) { throw 'Fresh HW sample lost' }
    "PASS period=$period age=$age hwDown=$expectedDown"
    if ($EmitPackets) { "PACKET $publishMs $json" }
}
foreach ($period in 500,1000,3000) {
    $limit = if ($period -eq 3000) {6000} else {5000}
    Assert-Publish $period ($limit-1) $false
    Assert-Publish $period $limit $true
}
Assert-Publish 3000 -2000 $true
Assert-Publish 3000 -500 $false
Assert-Publish 10000 6000 $true
Assert-Publish 500 100 $false $null
Assert-Publish 500 5000 $true 0

# Switch the private mapping immediately after the temperature row is read.
$stable = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-StableHwinfo'}, $false)
. ([scriptblock]::Create($stable.Extent.Text))
$read = '$tv = $acc.ReadDouble([long]($base + 284))'
if (!$parser.ToString().Contains($read)) { throw 'Temperature read not found' }
$raceParser = [scriptblock]::Create($parser.ToString().Replace($read, $read + @'

if ($state.reads -le $changes) {
    $acc.Write([long]12, [long](1700000000 + $state.reads))
    $acc.Write([long]($base + 284), [double]72)
}
'@))
function Assert-PollRace($changes) {
    $state = @{reads=0}
    $map = [IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew(('Local\YMCC-PollRace-' + [guid]::NewGuid().ToString('N')),364)
    try {
        $acc = $map.CreateViewAccessor()
        try {
            $acc.Write(0,[uint32]0x53695748)
            $acc.Write(12,1700000000L)
            $acc.Write(32,[uint32]48)
            $acc.Write(36,[uint32]316)
            $acc.Write(40,[uint32]1)
            $acc.Write(44,[uint32]1000)
            $acc.Write(48,[uint32]1)
            $acc.WriteArray(60,$encoding.GetBytes('CPU Package'),0,11)
            $acc.Write(316,[byte]67)
            $acc.Write(332,[double]61)
            function Read-HwinfoAll {
                $state.reads++
                $res = @{ok=$false}
                & $raceParser
                return $res
            }
            $sample = Read-StableHwinfo
            $expected = if ($changes) {2} else {1}
            if ($state.reads -ne $expected -or !$sample.ok) { throw 'Invalid retry count or mapping failure' }
            if ((Test-HwSampleFresh $sample 1700000002000L) -ne ($changes -lt 2)) { throw 'Invalid sample freshness' }
            if (!$changes -and $sample.tempC -ne 61) { throw 'Stable row lost' }
            if ($changes -eq 1 -and ($sample.tempC -ne 72 -or $sample.poll -ne 1700000001L)) { throw 'Mixed poll accepted' }
            "PASS changes=$changes reads=$($state.reads) poll=$($sample.poll)"
        } finally { $acc.Dispose() }
    } finally { $map.Dispose() }
}
Assert-PollRace 0
Assert-PollRace 1
Assert-PollRace 2

# Exercise the production loop only. Replace external calls, including the
# restart command, before compiling the script block.
$loopText = $loop.Extent.Text
if (!$loopText.Contains('& cmd.exe /c "$HWINFO_BAT restart" 2>$null')) { throw 'Restart command changed' }
$testLoop = [scriptblock]::Create($loopText.Replace('& cmd.exe /c "$HWINFO_BAT restart" 2>$null','Invoke-TestRestart'))
function Assert-Stop($phase,$reads,$restarts,$writes) {
    $state = @{stop=$false;reads=0;restarts=0;writes=0;sleeps=0}
    $cycle=0
    $STOPFLAG='fixture.stop'
    $HWINFO_BAT='fixture.bat'
    $RECOVERY_POLL_COUNT=120
    $RECOVERY_POLL_MS=250
    $recoveryAttempted=$false
    function Test-Path($LiteralPath,$PathType) {
        if ($LiteralPath -eq $STOPFLAG) { return $state.stop -or $cycle -gt 1 }
        return $LiteralPath -eq $HWINFO_BAT
    }
    function Invoke-TestRestart { $state.restarts++ }
    function Read-StableHwinfo {
        $state.reads++
        if ($phase -eq 'before-restart') { $state.stop=$true }
        return @{ok=($state.reads -gt 1 -and $phase -ne 'waiting');poll=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds();period=1000;remainMin=-1;tdpW=34;tempC=61;cpuTempValid=$true;cpuPowerValid=$true;chargeW=0;gpuPowerW=0;gpuClockMhz=0;freqMhz=4000}
    }
    function Start-Sleep($Milliseconds) {
        $state.sleeps++
        if ($phase -eq 'waiting') { $state.stop=$true }
    }
    function Get-CimInstance {}
    function Get-PowerStatus { return @{ac=$true;remainMin=-1} }
    function Get-CpuUsagePct {
        if ($phase -eq 'before-write') { $state.stop=$true }
        return 31
    }
    function Write-Atomic($path,$content) {
        $state.writes++
        $packet=$content | ConvertFrom-Json
        $state.valid = !$packet.hwDown -and $packet.tempC -eq 61
    }
    & $testLoop
    if ($state.reads -ne $reads -or $state.restarts -ne $restarts -or $state.writes -ne $writes -or
        ($writes -and !$state.valid) -or $state.sleeps -ne [int]($phase -in 'waiting','normal')) { throw "$phase failed: $($state | ConvertTo-Json -Compress)" }
    "PASS stop=$phase reads=$reads restarts=$restarts writes=$writes"
}
Assert-Stop 'before-restart' 1 0 0
Assert-Stop 'waiting' 2 1 0
Assert-Stop 'before-write' 2 1 0
Assert-Stop 'normal' 2 1 1

# Keep a real reader open during replacement. No delete sharing means
# replacement must fail even though the handle allows ordinary writes.
function Assert-AtomicSnapshot([string]$snapshotScratch) {
    $writer = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Write-Atomic'}, $false)
    . ([scriptblock]::Create($writer.Extent.Text))
    $path = Join-Path $snapshotScratch ('ymcc-top-' + [guid]::NewGuid().ToString('N') + '.json')
    $old = '{"ts":100,"tempC":50}'
    $new = '{"ts":200,"tempC":70}'
    try {
        Write-Atomic $path $old
        if ([IO.File]::ReadAllText($path) -ne $old) { throw 'Initial snapshot missing' }
        $reader = [IO.File]::Open($path,'Open','Read','ReadWrite')
        try {
            Write-Atomic $path $new
            if ([IO.File]::ReadAllText($path) -ne $old) { throw 'Blocked replacement wrote directly into the published file' }
            if ([IO.File]::Exists($path+'.tmp')) { throw 'Blocked replacement left a staged file' }
        } finally { $reader.Dispose() }
        Write-Atomic $path $new
        if ([IO.File]::ReadAllText($path) -ne $new -or [IO.File]::Exists($path+'.tmp')) { throw 'Snapshot failed to recover after unlock' }
        'PASS locked snapshot keeps previous content and updates after unlock'
    } finally {
        [IO.File]::Delete($path+'.tmp')
        [IO.File]::Delete($path)
    }
}
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'monitor-top' -ToolsDirectory $PSScriptRoot -Action {
    param($scratchPath)
    Assert-AtomicSnapshot $scratchPath
}
