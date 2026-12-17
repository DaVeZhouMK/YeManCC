[CmdletBinding()]
param([string]$OutputRoot='')
$ErrorActionPreference='Stop'
$project=Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'fan-resume-evidence' -OutputDirectory $OutputRoot -ToolsDirectory $PSScriptRoot -Action {
    param($output)
    $sources=@('native/fan_resume_evidence.h','deps/json/json.hpp','tools/fan_resume_evidence_selftest.cpp' | ForEach-Object {
        $file=Join-Path $project $_
        @{path=$file;sha256=(Get-FileHash -LiteralPath $file).Hash}
    })
    $compilerLog=Join-Path $output 'compile.log'
    $exe=Join-Path $output 'selftest.exe'
    try {
        Invoke-YmccFixtureCompiler @('/nologo','/std:c++20','/utf-8','/EHsc','/W4','/WX','/MT',
            "/I$project\deps\json","/I$project\native","$project\tools\fan_resume_evidence_selftest.cpp",
            "/Fo$output\owner.obj","/Fe$exe") *> $compilerLog
    } catch { Get-Content -LiteralPath $compilerLog;throw }
    $gateLog=Join-Path $output 'gate.log'
    & $exe *> $gateLog
    $exit=$LASTEXITCODE
    Get-Content -LiteralPath $gateLog
    if($exit){throw "FAN_RESUME_EVIDENCE_TEST_FAILED $exit"}
    $report=Get-Content -LiteralPath $gateLog -Raw|ConvertFrom-Json
    if($report.ok -ne $true -or $report.checks -le 0 -or $report.hardwareCalls -ne 0 -or $report.networkCalls -ne 0){throw 'Invalid Fan resume evidence receipt'}
    foreach($pin in $sources){if((Get-FileHash -LiteralPath $pin.path).Hash -cne $pin.sha256){throw "Fan evidence fixture input changed: $($pin.path)"}}
    @{result=$report;sources=$sources}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $output 'result.json') -Encoding utf8
}
