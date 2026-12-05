[CmdletBinding()]
param([Parameter(Mandatory)][string]$VerifiedPackage,[Parameter(Mandatory)][string]$ExtractedRoot)
$ErrorActionPreference = 'Stop'
$subject = Join-Path $PSScriptRoot 'Start-Win5MouseTest.ps1'
$receipt = Join-Path $VerifiedPackage 'PACKAGE-READBACK.json'
$envBefore = $env:YEMAN_POWER_CONTROL_DIR
$result = & $subject -ExtractedRoot $ExtractedRoot -Receipt $receipt | ConvertFrom-Json
if ($result.status -cne 'MATCHING_TEST_FILES' -or $result.pid -or
    $result.powerControl -ne (Join-Path (Get-Item -LiteralPath $ExtractedRoot).FullName 'PowerControl') -or
    $env:YEMAN_POWER_CONTROL_DIR -cne $envBefore) { throw 'Matching package did not pass read-only preflight.' }
$errorText = try {
    & $subject -ExtractedRoot (Join-Path $ExtractedRoot 'YeManCC') -Receipt $receipt | Out-Null
    ''
} catch { $_.Exception.Message }
if ($errorText -notlike '*Extract the complete matching YeManCC.zip.*') { throw 'Partial directory was not refused.' }
'WIN5_MOUSE_TEST_LAUNCH_SELFTEST PASS (verified files and incomplete directory; no launch)'
