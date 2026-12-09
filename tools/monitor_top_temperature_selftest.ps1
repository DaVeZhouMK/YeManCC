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

function Assert-Readings($name, $rows, $expectedTemp, $expectedWatts) {
    $mapName = 'Local\YMCC-TopTemperatureTest-' + [guid]::NewGuid().ToString('N')
    $map = [System.IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew($mapName, [long](48 + 316 * $rows.Count))
    try {
        $acc = $map.CreateViewAccessor()
        try {
            $acc.Write([long]0, [uint32]0x53695748)
            $acc.Write([long]32, [uint32]48)
            $acc.Write([long]36, [uint32]316)
            $acc.Write([long]40, [uint32]$rows.Count)
            for ($i = 0; $i -lt $rows.Count; $i++) {
                $base = [long](48 + 316 * $i)
                $label, $unit, $type, $value = $rows[$i]
                $acc.Write($base, [uint32]$type)
                $acc.WriteArray($base + 12, $encoding.GetBytes($label), 0, $label.Length)
                $acc.WriteArray($base + 268, $encoding.GetBytes($unit), 0, $unit.Length)
                $acc.Write($base + 284, [double]$value)
            }
            $res = @{ tdpW = 0.0; tempC = 0.0; ok = $false; err = '' }
            & $parser
            if (!$res.ok -or $res.tempC -ne $expectedTemp -or $res.tdpW -ne $expectedWatts) {
                throw "$name`: got $($res.tempC) C, $($res.tdpW) W; expected $expectedTemp C, $expectedWatts W ($($res.err))"
            }
            "PASS $name"
        } finally { $acc.Dispose() }
    } finally { $map.Dispose() }
}

$degree = [char]0xB0
$mixed = @(
    @('CPU Package Power', 'W', 5, 52),
    @('CPU Package Power', 'W', 1, 95),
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
Assert-Readings 'Reject contradictory units/types and unrelated core readings' $mixed 0 52
Assert-Readings 'Use exact Core Temperatures as fallback' $cores 90 52
Assert-Readings 'Intel CPU Package with Fahrenheit conversion stays separate from watts' $intel 50 52
Assert-Readings 'Exact Tctl/Tdie wins over a hotter similarly named reading' $amd 65 52
