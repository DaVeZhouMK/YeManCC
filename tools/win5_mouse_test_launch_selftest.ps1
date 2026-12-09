[CmdletBinding()]
param([Parameter(Mandatory)][string]$VerifiedPackage,[Parameter(Mandatory)][string]$ExtractedRoot,
      [string]$OtherExtractedRoot,[string]$ScratchRoot)
$ErrorActionPreference = 'Stop'
$subject = Join-Path $PSScriptRoot 'Start-Win5MouseTest.ps1'
$receipt = Join-Path $VerifiedPackage 'PACKAGE-READBACK.json'
$expected = Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json
$envBefore = $env:YEMAN_POWER_CONTROL_DIR
$result = & $subject -ExtractedRoot $ExtractedRoot -Receipt $receipt | ConvertFrom-Json
if ($result.status -cne 'MATCHING_TEST_FILES' -or $result.pid -or
    $result.nativeBuildId -cne $expected.nativeBuildId -or $result.nativeSha256 -cne $expected.archiveFiles.'YeManCC.exe'.sha256 -or
    $result.powerControl -ne (Join-Path (Get-Item -LiteralPath $ExtractedRoot).FullName 'PowerControl') -or
    $env:YEMAN_POWER_CONTROL_DIR -cne $envBefore) { throw 'Matching package did not pass read-only preflight.' }
$errorText = try {
    & $subject -ExtractedRoot (Join-Path $ExtractedRoot 'YeManCC') -Receipt $receipt | Out-Null
    ''
} catch { $_.Exception.Message }
if ($errorText -notlike '*Extract the complete matching YeManCC.zip.*') { throw 'Partial directory was not refused.' }
if ($OtherExtractedRoot) {
    if (!$ScratchRoot) { throw 'Specify a new ScratchRoot for the crossed-identity tests.' }
    $copy = (New-Item -ItemType Directory -Path $ScratchRoot).FullName
    foreach ($part in 'YeManCC','PowerControl') {
        Copy-Item -LiteralPath (Join-Path $ExtractedRoot $part) -Destination $copy -Recurse
    }
    foreach ($name in 'native-build-identity.json','export-identity.json') {
        $part = "YeManCC/$name"
        $correct = Join-Path $ExtractedRoot $part
        $wrong = Join-Path $OtherExtractedRoot $part
        if ((Get-FileHash -LiteralPath $correct).Hash -eq (Get-FileHash -LiteralPath $wrong).Hash) {
            throw "Need a genuinely different $name for the crossed-identity test."
        }
        $target = Join-Path $copy $part
        Copy-Item -LiteralPath $wrong -Destination $target -Force
        $errorText = try {
            & $subject -ExtractedRoot $copy -Receipt $receipt | Out-Null
            ''
        } catch { $_.Exception.Message }
        if ($errorText -notlike "*$name*Extract the complete matching YeManCC.zip.*") { throw "Crossed $name was not refused." }
        Copy-Item -LiteralPath $correct -Destination $target -Force
    }
}
'WIN5_MOUSE_TEST_LAUNCH_SELFTEST PASS (read-only preflight; no launch)'
