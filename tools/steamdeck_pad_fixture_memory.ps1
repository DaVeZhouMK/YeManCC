#requires -Version 7.4
param([Parameter(Mandatory)][ValidateSet('submission','report_observation','sdk_memory','sdk_queue')][string]$Suite,
      [switch]$Worker, [switch]$ReadSdkReports, [switch]$ReadEdgeReports, [switch]$ReadEliteStates)
$ErrorActionPreference = 'Stop'
if (([int]$ReadSdkReports.IsPresent + [int]$ReadEdgeReports.IsPresent + [int]$ReadEliteStates.IsPresent) -gt 1) { throw 'Choose one report layout' }
if (($ReadSdkReports -or $ReadEdgeReports -or $ReadEliteStates) -and (!$Worker -or $Suite -ne 'sdk_memory')) { throw 'Expected SDK memory worker' }
if (!$Worker) {
    $json = & "$PSHOME/pwsh.exe" -NoProfile -NonInteractive -File $PSCommandPath -Suite $Suite -Worker
    if ($LASTEXITCODE -ne 0) { throw "Pad fixture worker failed ($LASTEXITCODE)" }
    return $json -join [Environment]::NewLine
}
$arguments = [string[]]@(':memory:')
if ($ReadSdkReports -or $ReadEdgeReports -or $ReadEliteStates) {
    # 512 hex reports need 67,584 ASCII bytes with the field reader's JSON separators.
    $buffer = [char[]]::new(73729)
    $count = [Console]::In.ReadBlock($buffer,0,$buffer.Length)
    if ($count -eq $buffer.Length) { throw 'SDK input exceeds 72 Ki characters' }
    $reports = [string]::new($buffer,0,$count) | ConvertFrom-Json -NoEnumerate -Depth 3
    if ($reports -isnot [array] -or $reports.Count -lt 1 -or $reports.Count -gt 512) { throw 'Invalid report batch' }
    if ($ReadEliteStates) { $arguments += ':elite:' }
    if ($ReadEdgeReports) { $arguments += ':edge:' }
    foreach ($hex in $reports) {
        if ($ReadEliteStates) {
            if ($hex -isnot [string] -or $hex -notmatch '^[0-9a-f]{54}\z') { throw 'Invalid Elite state' }
            continue
        }
        if ($ReadEdgeReports) {
            if ($hex -isnot [string] -or $hex -notmatch '^[0-9a-f]{126}\z') { throw 'Invalid Edge report' }
            continue
        }
        if ($hex -isnot [string] -or $hex -notmatch '^01000940[0-9a-f]{120}\z') { throw 'Invalid SD64 report' }
    }
    $arguments = [string[]]($arguments + $reports)
}
$sdkMode = $Suite.StartsWith('sdk_')
$source = if ($sdkMode) { "steamdeck_${Suite}_selftest.cs" } else { "steamdeck_pad_${Suite}_selftest.cs" }
$inputs = @("$PSScriptRoot/steamdeck_pad_fixture_memory.cs", "$PSScriptRoot/$source")
$extra = @()
$entry = 'Program'
$options = @('/nullable:enable','/optimize+')
if ($Suite -eq 'submission') {
    $inputs += "$PSScriptRoot/../InputHost/SteamDeckPadSubmissionEvidence.cs"
} elseif ($Suite -ne 'sdk_memory') {
    $inputs += "$PSScriptRoot/../InputHost/SteamDeckPadReportObservation.cs"
    $inputs += "$PSScriptRoot/../InputHost/UsbipTransportObservation.cs"
    $options += '/define:USBIP_OBSERVER_FIXTURE'
    if (!$sdkMode) { $entry = 'Probe' }
}
if ($sdkMode) {
    $dll = (Get-Item -LiteralPath "$PSScriptRoot/../deps/hidmaestro/HIDMaestro.Core.dll").FullName
    $lock = "$PSScriptRoot/../deps/hidmaestro/dependency-lock.json"
    $extra = @($dll,$lock)
}
$files = $inputs + $extra
$before = (Get-FileHash -LiteralPath $files).Hash
if ($sdkMode) {
    $expected = '8FE7BDB21EC497591F527B7B87C4BC7B41B45C35A06CC211A7A0DCE48838ED2C'
    $pin = @((Get-Content -LiteralPath $lock -Raw | ConvertFrom-Json).files | Where-Object path -eq 'deps/hidmaestro/HIDMaestro.Core.dll')
    if ($before[-2] -ne $expected -or (Get-Item -LiteralPath $dll).Length -ne 63076352 -or
        $pin.Count -ne 1 -or $pin[0].sha256 -ne $expected -or $pin[0].bytes -ne 63076352) { throw 'SDK identity mismatch' }
    $assembly = [Reflection.Assembly]::LoadFrom($dll)
    if ($assembly.Location -ne $dll) { throw 'Unexpected SDK location' }
    $refs = "$PSScriptRoot/../../../../Environment/Toolchains/dotnet-sdk/10.0.400/packs/Microsoft.NETCore.App.Ref/10.0.11/ref/net10.0"
    $paths = @((Get-ChildItem -LiteralPath $refs -Filter '*.dll').FullName) + $dll
    $references = [Microsoft.CodeAnalysis.MetadataReference[]]@(
        foreach ($path in $paths) { [Microsoft.CodeAnalysis.MetadataReference]::CreateFromFile($path) }
    )
    $parse = [Microsoft.CodeAnalysis.CSharp.CSharpParseOptions]::Default
    if ($Suite -eq 'sdk_queue') { $parse = $parse.WithPreprocessorSymbols([string[]]@('USBIP_OBSERVER_FIXTURE')) }
    $trees = [Microsoft.CodeAnalysis.SyntaxTree[]]@(
        foreach ($path in $inputs) {
            [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree]::ParseText([IO.File]::ReadAllText($path),$parse,$path)
        }
    )
    $settings = [Microsoft.CodeAnalysis.CSharp.CSharpCompilationOptions]::new([Microsoft.CodeAnalysis.OutputKind]::DynamicallyLinkedLibrary)
    $settings = $settings.WithOptimizationLevel([Microsoft.CodeAnalysis.OptimizationLevel]::Release).WithNullableContextOptions([Microsoft.CodeAnalysis.NullableContextOptions]::Enable)
    $build = [Microsoft.CodeAnalysis.CSharp.CSharpCompilation]::Create('PadFixture',$trees,$references,$settings)
    $buffer = [IO.MemoryStream]::new()
    try {
        $emit = $build.Emit($buffer)
        if (!$emit.Success) { throw ($emit.Diagnostics -join [Environment]::NewLine) }
        $types = [Reflection.Assembly]::Load($buffer.ToArray()).GetTypes()
    } finally { $buffer.Dispose() }
} else {
    $types = Add-Type -LiteralPath $inputs -CompilerOptions $options -PassThru
}
$flags = [Reflection.BindingFlags]'NonPublic, Static'
$receipt = ($types | Where-Object FullName -eq 'PadFixtureReceipt').GetField('Json',$flags)
if ($null -ne $receipt.GetValue($null)) { throw 'Run in a fresh PowerShell process' }
$main = ($types | Where-Object FullName -eq $entry).GetMethod('Main',$flags)
$code = $main.Invoke($null, (, $arguments))
$result = $receipt.GetValue($null) | ConvertFrom-Json
if (($before -join ',') -ne ((Get-FileHash -LiteralPath $files).Hash -join ',')) { throw 'Inputs changed' }
$failures = @($result.cases | Where-Object { !$_.ok })
if ($code -ne 0 -or !$result.ok -or $failures.Count -or !$result.checks -or $result.checks -ne $result.cases.Count) {
    throw "Pad fixture failed $code $($failures.name -join ', ')"
}
$result | Add-Member -NotePropertyName fixtureRuntime -NotePropertyValue ([Environment]::Version.ToString())
$result | Select-Object -Property * -ExcludeProperty cases | ConvertTo-Json -Depth 6
