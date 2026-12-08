param([string]$ProjectRoot=(Split-Path -Parent $PSScriptRoot),[string]$EvidenceRoot)
$ErrorActionPreference='Stop'
$ProjectRoot=(Resolve-Path -LiteralPath $ProjectRoot).ProviderPath
if($ProjectRoot -ine (Split-Path -Parent $PSScriptRoot)){throw 'Run this fixture against the sole workspace mainline'}
. (Join-Path $PSScriptRoot 'fixture_workspace_scope.ps1')
Invoke-YmccWorkspaceFixture -Prefix 'fan-resume-owner' -OutputDirectory $EvidenceRoot -ToolsDirectory $PSScriptRoot -Action {
    param($output)
    $source=Join-Path $ProjectRoot 'native/main.cpp'
    $header=Join-Path $ProjectRoot 'native/fan_resume_owner.h'
    $fixture=Join-Path $ProjectRoot 'tools/fan_resume_owner_selftest.cpp'
    $pins=@($source,$header,$fixture | ForEach-Object { @{path=$_;sha256=(Get-FileHash -LiteralPath $_).Hash} })
    $text=[IO.File]::ReadAllText($source)
    function Read-Caller([string]$signature){
        $first=$text.IndexOf($signature,[StringComparison]::Ordinal)
        if($first -lt 0 -or $text.IndexOf($signature,$first+1,[StringComparison]::Ordinal) -ge 0){throw "Missing or ambiguous caller: $signature"}
        $last=$text.IndexOf("`n}",$first,[StringComparison]::Ordinal)
        if($last -lt 0){throw "Missing caller boundary: $signature"}
        $text.Substring($first,$last+2-$first)
    }
    $worker=Read-Caller 'static void fanHostEmergencyResume(unsigned long long generation, ymcc::fan_resume::RequestTicket ticket) {'
    $admission=Read-Caller 'static FanResumeScheduleResult fanHostScheduleFanResume(unsigned long long generation, bool explicitManual, unsigned long long continuingManual) {'
    if($worker -notmatch 'g_fanResumeRequestOwner\.offer\(' -or $admission -notmatch 'g_fanResumeRequestOwner\.offer\('){throw 'Production admission no longer uses original request ledger'}
    if($worker -notmatch 'g_fanResumeRequestOwner\.reservePost\(ticket,'){throw 'Production POST bypasses cumulative slots'}
    if($worker -notmatch 'const auto next=g_fanResumeRequestOwner\.finishRequest\(ticket,[^\r\n]+\);\s+if \(next\) fanHostStartResumeTicket\(next\);'){throw 'Production completion no longer hands off the exact retained ticket'}
    if($text -match 'g_fanResumeRecoveryInFlight'){throw 'Obsolete drop-on-busy owner reappeared'}
    $build=Join-Path $output 'compile.cmd'
    $exe=Join-Path $output 'fan-resume-owner.exe'
    $vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
    @(
        '@echo off'
        "call `"$vcvars`" >nul"
        'if errorlevel 1 exit /b %ERRORLEVEL%'
        "cl /nologo /std:c++17 /EHsc /utf-8 /MT `"$fixture`" /Foowner.obj /Fefan-resume-owner.exe"
        'exit /b %ERRORLEVEL%'
    ) | Set-Content -LiteralPath $build -Encoding ascii
    & (Join-Path $env:SystemRoot 'System32\cmd.exe') /d /c compile.cmd *> (Join-Path $output 'build.out')
    if($LASTEXITCODE -ne 0){Get-Content -LiteralPath (Join-Path $output 'build.out');throw 'Owner gate compile failed'}
    $log=Join-Path $output 'gate.out'
    & $exe *> $log
    $code=$LASTEXITCODE
    Get-Content -LiteralPath $log
    if($code -ne 0){throw 'Owner gate failed'}
    $actual=Get-Content -LiteralPath $log -Raw
    $summary=[regex]::Matches($actual,'(?m)^checks=(?<checks>[1-9][0-9]*) failed=0\r?$')
    if($summary.Count -ne 1 -or [regex]::Matches($actual,'(?m)^PASS ').Count -ne [int]$summary[0].Groups['checks'].Value){throw 'Missing or incomplete owner gate receipt'}
    foreach($pin in $pins){if((Get-FileHash -LiteralPath $pin.path).Hash -cne $pin.sha256){throw "Owner fixture input drift: $($pin.path)"}}
    @{scope='production request ledger plus static caller-shape checks; no FanHost or hardware';exit=$code;checks=[int]$summary[0].Groups['checks'].Value;headerSha256=$pins[1].sha256;sources=$pins}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $output 'result.json') -Encoding utf8
}
