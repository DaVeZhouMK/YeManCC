#Requires -Version 7.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$EvidenceDir)
$ErrorActionPreference = 'Stop'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'fan_host_path_gate.ps1') -ProjectRoot (Split-Path -Parent $PSScriptRoot) -SourceOnly -EvidencePath (Join-Path $EvidenceDir 'fan-paths-precompile.json')
if ($LASTEXITCODE -ne 0) { throw 'Fan Host V2 source paths or publication order failed before build.' }
. (Join-Path $PSScriptRoot 'release-legacy-zip-names.ps1')
Test-YmccLegacyZipInputs (Split-Path -Parent $PSScriptRoot)
& (Join-Path $PSScriptRoot 'verify-fanhost-source-baseline.ps1')
& (Join-Path $PSScriptRoot 'verify-unified-capability-catalog.ps1') -EvidenceDir (Join-Path $EvidenceDir 'release-capabilities')
foreach ($name in 'battery-charge-contract','module_package_maintenance_embed','decky_package_maintenance_embed','update_install_recovery_embed','updater_hc_runtime_embed','updater_hook_tools_embed') {
    & node (Join-Path $PSScriptRoot "$name.mjs") --check
    if ($LASTEXITCODE -ne 0) { throw "Native precompile input drift: $name" }
}
Write-Output 'RELEASE_GENERATED_INPUTS_OK'
