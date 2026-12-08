[CmdletBinding()]
param([Parameter(Mandatory)][string]$RtssDirectory, [switch]$RefreshFrameLimitUi)
$ErrorActionPreference = 'Stop'

# Same disposable x64 runner as YMCC. This script dispatches existing
# configuration only; it must not save, rewrite or restart RTSS.
if (-not [IO.Path]::IsPathRooted($RtssDirectory)) { throw 'RTSS directory must be absolute' }
$dir = (Resolve-Path -LiteralPath $RtssDirectory).ProviderPath
$dll = Join-Path $dir 'RTSSHooks64.dll'
$helper = Join-Path $PSScriptRoot '..\YeManCC\YMCCRtssProfileHelper.exe'
if (-not (Test-Path -LiteralPath $helper -PathType Leaf)) { throw 'RTSS profile helper is missing; use the complete YMCC build' }
if (-not (Test-Path -LiteralPath $dll -PathType Leaf)) { throw 'RTSSHooks64.dll is missing' }
$arguments = '"' + $dll + '"'
if ($RefreshFrameLimitUi) { $arguments += ' --require-frame-limit-ui' }
$process = Start-Process -FilePath $helper -ArgumentList $arguments -WindowStyle Hidden -PassThru
try {
    if (-not $process.WaitForExit(4000)) {
        try { $process.Kill() } catch { }
        throw 'RTSS profile dispatch timed out'
    }
    if ($process.ExitCode -ne 0) { throw "RTSS profile dispatch failed (helper exit $($process.ExitCode))" }
} finally { $process.Dispose() }
