#Requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$EvidenceDir)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$root = Join-Path ([IO.Path]::GetFullPath($EvidenceDir)) 'updater-release'
$null = New-Item -ItemType Directory -Path $root
$source = Join-Path $project 'native/main.cpp'
$receipt = [ordered]@{
    status='RUNNING'; mainSha256=(Get-FileHash -LiteralPath $source).Hash
    policy='NOT_RUN'; cache='NOT_RUN'; manifest='NOT_RUN'; manifestUI='NOT_RUN'; pump='NOT_RUN'; rollback='NOT_RUN'
    archiveRetry='NOT_RUN'; networkRetry='NOT_RUN'; policyRace='NOT_RUN'; manualPriority='NOT_RUN'; archivePower='NOT_RUN'; traceProjection='NOT_RUN'
    productInstall='NOT_RUN'; hardware='NOT_RUN'
}
try {
    $receipt.policy='RUNNING'
    Push-Location -LiteralPath $project
    try {
        $bundle = Join-Path $root 'policy.cjs'
        # Dependencies were already installed by the frozen frontend step.
        # Don't let pnpm exec try to rebuild/remove node_modules during validation.
        & node node_modules/esbuild/bin/esbuild tools/updater_policy_selftest.ts --bundle --platform=node --format=cjs "--outfile=$bundle" --alias:@=./src
        if ($LASTEXITCODE) { throw "Updater policy bundle failed: $LASTEXITCODE" }
        & node $bundle | Out-Host
        if ($LASTEXITCODE) { throw "Updater policy failed: $LASTEXITCODE" }
        $receipt.manifestUI='RUNNING'
        $ui = Join-Path $root 'manifest-ui.mjs'
        & node node_modules/esbuild/bin/esbuild tools/updater_manager_resume_selftest.ts --bundle --platform=node --format=esm "--outfile=$ui" --alias:@=./src
        if ($LASTEXITCODE) { throw 'Manifest UI bundle failed.' }
        $result = & node $ui --manifest-failover | Tee-Object -FilePath (Join-Path $root 'manifest-ui.log')
        if ($LASTEXITCODE -or !($result -match '^MANIFEST_UI_OK checks=[1-9][0-9]*')) { throw 'Manifest UI retry check failed.' }
        # Reuse the existing UI bundle; a fresh manager per ordering prevents
        # an earlier test's successful offer from hiding a cold-cache fault.
        foreach($case in @(
            @{ key='archiveRetry'; mode='--saved-archive-failure'; terminal='UPDATER_SAVED_ARCHIVE_RETRY_OK' }
            @{ key='networkRetry'; mode='--saved-network-failure'; terminal='UPDATER_SAVED_NETWORK_RETRY_OK' },
            @{ key='policyRace'; mode='--policy-hint-race'; terminal='UPDATER_POLICY_HINT_RACE_OK' }
        )){
            $receipt[$case.key]='RUNNING'
            $result = & node $ui $case.mode | Tee-Object -FilePath (Join-Path $root ($case.key+'.log'))
            if ($LASTEXITCODE -or $result[-1] -cne $case.terminal) { throw "Updater UI regression: $($case.key)" }
            $receipt[$case.key]='PASS'
        }
        $receipt.manualPriority='RUNNING'
        # Explicit output also works in a clean hosted checkout with no local workspace Temp.
        $gameFixture = Join-Path $PSScriptRoot 'updater_service_game_selftest.mjs'
        $result = & node $gameFixture (Join-Path $root 'manual-priority.mjs') --manual-priority |
            Tee-Object -FilePath (Join-Path $root 'manual-priority.log')
        if ($LASTEXITCODE -or $result[-1] -notmatch '^UPDATER_SERVICE_GAME_SELFTEST_OK checks=([1-9][0-9]*) ' -or
            [int]$Matches[1] -ne @($result -cmatch '^PASS ').Count) { throw 'Updater manual priority checks failed.' }
        $receipt.manualPriority='PASS'
        $receipt.manifestUI='PASS'
    } finally { Pop-Location }
    $receipt.policy='PASS'
    $receipt.cache='RUNNING'
    & (Join-Path $PSScriptRoot 'updater_resume_native_selftest.ps1') -OutputRoot (Join-Path $root 'cache') | Out-Host
    $receipt.cache='PASS'
    $receipt.manifest='RUNNING'
    & (Join-Path $PSScriptRoot 'updater_resume_native_selftest.ps1') -OutputRoot (Join-Path $root 'manifest') -ManifestSerializationOnly | Out-Host
    $receipt.manifest='PASS'
    # Reuse the existing archive power fixture. The hosted and rehearsal
    # paths consume the same code, without operating on an installed copy.
    $receipt.archivePower='RUNNING'
    $archiveRoot=Join-Path $root 'archive'
    $null=New-Item -ItemType Directory -Path $archiveRoot
    $prepare=Join-Path $PSScriptRoot 'prepare_update_extract_power_selftest.ps1'
    $template=Join-Path $PSScriptRoot 'fixtures/update_extract_power.cpp.in'
    $archiveInputs=@($prepare,$template)+@('update_archive_reader.h','update_extract_space.h','update_stage_cleanup.h' |
        ForEach-Object { Join-Path $project "native/$_" })
    $receipt.archiveInputs=[ordered]@{}
    foreach($file in $archiveInputs){ $receipt.archiveInputs[(Split-Path $file -Leaf)]=(Get-FileHash -LiteralPath $file).Hash }
    $projection=& $prepare -MainText ([IO.File]::ReadAllText($source)) -TemplateText ([IO.File]::ReadAllText($template))
    [IO.File]::WriteAllText((Join-Path $archiveRoot 'archive.cpp'),$projection,[Text.UTF8Encoding]::new($false))
    $setup=''
    if(!(Get-Command cl.exe -ErrorAction SilentlyContinue)){
        $vc=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
        $setup='call "'+$vc+'" >nul || exit /b 1'
    }
    $commands=@('@echo off',$setup,('cl /nologo /std:c++20 /EHsc /utf-8 /MT /I"'+$project+'\native" archive.cpp /Fe:archive.exe'))
    Push-Location -LiteralPath $archiveRoot
    try{
        $commands | Set-Content -LiteralPath build.cmd -Encoding ascii
        & .\build.cmd | Out-Host
        if ($LASTEXITCODE) { throw 'Archive recovery fixture compile failed.' }
        $result = & .\archive.exe (Join-Path $archiveRoot 'isolated-stage') | Tee-Object -FilePath result.json
        if ($LASTEXITCODE) { throw 'Archive recovery fixture failed.' }
        $observed=$result | ConvertFrom-Json
        if ($observed.allPassed -ne $true -or $observed.checks -lt 34) { throw 'Incomplete archive recovery result.' }
        $receipt.archiveChecks=$observed.checks
    } finally { Pop-Location }
    foreach($file in $archiveInputs){
        if($receipt.archiveInputs[(Split-Path $file -Leaf)] -cne (Get-FileHash -LiteralPath $file).Hash){ throw 'Archive input changed.' }
    }
    $receipt.archivePower='PASS'
    $receipt.pump="RUNNING"
    & (Join-Path $PSScriptRoot 'updater_handshake_pump_selftest.ps1') -OutputRoot (Join-Path $root 'pump') | Out-Host
    $receipt.pump='PASS'
    $receipt.rollback='RUNNING'
    # Execute the generated helper branches in the same PowerShell edition used on client machines.
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'updater_install_trace_selftest.ps1') -EvidenceDir (Join-Path $root 'trace') | Out-Host
    if ($LASTEXITCODE) { throw "Installer rollback/trace failed: $LASTEXITCODE" }
    $receipt.rollback='PASS'
    # Read the actual helper's trace, not a synthetic success label. Use
    # absolute paths: the native state reader deliberately refuses relative IO.
    $receipt.traceProjection='RUNNING'
    $traceRoot=Join-Path $root 'trace'
    $traceCompile='cl /nologo /std:c++20 /EHsc /utf-8 /MT /I"'+$project+'\native" /I"'+$project+'\deps\json" "'+$PSScriptRoot+'\updater_install_trace_fixture.cpp" /Fe:trace.exe /link advapi32.lib'
    Push-Location -LiteralPath $traceRoot
    try {
        @('@echo off',$setup,$traceCompile) | Set-Content -LiteralPath project-trace.cmd -Encoding ascii
        & .\project-trace.cmd | Out-Host
        if ($LASTEXITCODE) { throw 'Installer trace projection compile failed.' }
        $result=& .\trace.exe $traceRoot | Tee-Object -FilePath trace-projection.log
        if ($LASTEXITCODE -or $result -notmatch '^PASS: ([0-9]+) native trace projection checks$' -or [int]$Matches[1] -lt 26) {
            throw 'Installer trace projection failed or incomplete.'
        }
        $receipt.traceChecks=[int]$Matches[1]
        $receipt.traceProjection='PASS'
    } finally { Pop-Location }
    if ((Get-FileHash -LiteralPath $source).Hash -cne $receipt.mainSha256) { throw 'Updater source changed during release checks.' }
    $receipt.status='PASS'
    Write-Output 'UPDATER_RELEASE_CHECKS_OK'
} catch {
    $receipt.status='FAIL'
    $receipt.error=$_.Exception.Message
    throw
} finally {
    $receipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'receipt.json') -Encoding utf8
}
