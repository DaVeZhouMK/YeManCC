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
    productInstall='NOT_RUN'; hardware='NOT_RUN'
}
try {
    $receipt.policy='RUNNING'
    Push-Location -LiteralPath $project
    try {
        $bundle = Join-Path $root 'policy.cjs'
        & pnpm exec esbuild tools/updater_policy_selftest.ts --bundle --platform=node --format=cjs "--outfile=$bundle" --alias:@=./src
        if ($LASTEXITCODE) { throw "Updater policy bundle failed: $LASTEXITCODE" }
        & node $bundle | Out-Host
        if ($LASTEXITCODE) { throw "Updater policy failed: $LASTEXITCODE" }
        $receipt.manifestUI='RUNNING'
        $ui = Join-Path $root 'manifest-ui.mjs'
        & pnpm exec esbuild tools/updater_manager_resume_selftest.ts --bundle --platform=node --format=esm "--outfile=$ui" --alias:@=./src
        if ($LASTEXITCODE) { throw 'Manifest UI bundle failed.' }
        $result = & node $ui --manifest-failover | Tee-Object -FilePath (Join-Path $root 'manifest-ui.log')
        if ($LASTEXITCODE -or !($result -match '^MANIFEST_UI_OK checks=[1-9][0-9]*')) { throw 'Manifest UI retry check failed.' }
        $receipt.manifestUI='PASS'
    } finally { Pop-Location }
    $receipt.policy='PASS'
    $receipt.cache='RUNNING'
    & (Join-Path $PSScriptRoot 'updater_resume_native_selftest.ps1') -OutputRoot (Join-Path $root 'cache') | Out-Host
    $receipt.cache='PASS'
    $receipt.manifest='RUNNING'
    & (Join-Path $PSScriptRoot 'updater_resume_native_selftest.ps1') -OutputRoot (Join-Path $root 'manifest') -ManifestSerializationOnly | Out-Host
    $receipt.manifest='PASS'
    $receipt.pump='RUNNING'
    & (Join-Path $PSScriptRoot 'updater_handshake_pump_selftest.ps1') -OutputRoot (Join-Path $root 'pump') | Out-Host
    $receipt.pump='PASS'
    $receipt.rollback='RUNNING'
    # Execute the generated helper branches in the same PowerShell edition used on client machines.
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'updater_install_trace_selftest.ps1') -EvidenceDir (Join-Path $root 'trace') | Out-Host
    if ($LASTEXITCODE) { throw "Installer rollback/trace failed: $LASTEXITCODE" }
    $receipt.rollback='PASS'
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
