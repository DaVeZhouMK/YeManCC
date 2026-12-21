[CmdletBinding()]
param([ValidateRange(0,2147483647)][int]$Limit = 0, [string]$RtssDirectory)
$ErrorActionPreference = 'Stop'

function Resolve-RTSS {
    if ($RtssDirectory) {
        if (-not [IO.Path]::IsPathRooted($RtssDirectory)) { throw 'RTSS directory must be absolute' }
        $dir = (Resolve-Path -LiteralPath $RtssDirectory).ProviderPath
        foreach ($name in @('RTSS.exe','RTSSHooks64.dll')) {
            if (-not (Test-Path -LiteralPath (Join-Path $dir $name) -PathType Leaf)) { throw "RTSS installation is incomplete: $name" }
        }
        return @{ Exe=(Join-Path $dir 'RTSS.exe'); Dir=$dir }
    }
    $candidates = @()
    try {
        $p = @(Get-Process -Name RTSS -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($p -and $p.Path) { $candidates += $p.Path }
    } catch { }
    $candidates += @(
        (Join-Path ${env:ProgramFiles(x86)} 'RivaTuner Statistics Server\RTSS.exe'),
        (Join-Path ${env:ProgramFiles} 'RivaTuner Statistics Server\RTSS.exe'),
        (Join-Path ${env:LOCALAPPDATA} 'RivaTuner Statistics Server\RTSS.exe')
    )
    foreach ($k in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
        Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'RivaTuner Statistics Server|RTSS' } | ForEach-Object {
            if ($_.InstallLocation) { $candidates += (Join-Path $_.InstallLocation 'RTSS.exe') }
            elseif ($_.DisplayIcon) { $candidates += ($_.DisplayIcon -replace ',.*$', '').Trim('"') }
        }
    }
    foreach ($candidate in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $dir = Split-Path -Parent (Resolve-Path -LiteralPath $candidate).Path
            if (Test-Path -LiteralPath (Join-Path $dir 'RTSSHooks64.dll') -PathType Leaf) {
                return @{ Exe=(Join-Path $dir 'RTSS.exe'); Dir=$dir }
            }
        }
    }
    throw 'RTSS.exe was not found; install RivaTuner Statistics Server'
}

$rtss = Resolve-RTSS
$running = @(Get-Process -Name RTSS -ErrorAction SilentlyContinue)
if ($running.Count -gt 0 -and ($running.Count -ne 1 -or $running[0].Path -ne $rtss.Exe)) {
    throw 'RTSS is running from a different or unconfirmed installation'
}
# Keep the exclusion check before a cold launch. When RTSS is already
# running, this legacy command only owns the Global limiter and its dispatch.
# A failed write to an unrelated profile must not block that dispatch.
if (-not $running.Count) {
    $null = & (Join-Path $PSScriptRoot 'RTSS-InjectionBlacklist.ps1') -RtssDirectory $rtss.Dir -RetireLegacyBridge
}
$globalPath = Join-Path $rtss.Dir 'Profiles\Global'

# Preserve the Windows INI encoding and every unrelated setting. Publish
# a complete temp file before starting or dispatching to the RTSS host.
if (-not ('YMCC.RtssFrameLimitIni' -as [type])) {
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
using System.Text;
namespace YMCC { public static class RtssFrameLimitIni {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool WritePrivateProfileString(string section, string key, string value, string path);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern uint GetPrivateProfileString(string section, string key, string fallback, StringBuilder value, uint size, string path);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool MoveFileEx(string source, string destination, uint flags);
    public static string ReadLimit(string path) {
        var value = new StringBuilder(32);
        GetPrivateProfileString("Framerate", "Limit", "", value, 32, path);
        return value.ToString();
    }
}}
"@
}
$value = $Limit.ToString([Globalization.CultureInfo]::InvariantCulture)
if ([YMCC.RtssFrameLimitIni]::ReadLimit($globalPath) -ne $value) {
    $tmp = "$globalPath.ymcc-$([guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::Copy($globalPath, $tmp, $false)
        if (-not [YMCC.RtssFrameLimitIni]::WritePrivateProfileString('Framerate','Limit',$value,$tmp) -or
            [YMCC.RtssFrameLimitIni]::ReadLimit($tmp) -ne $value) { throw 'RTSS Global limit could not be prepared' }
        $committed = $false
        for ($i = 0; $i -lt 6; $i++) {
            if ([YMCC.RtssFrameLimitIni]::MoveFileEx($tmp,$globalPath,9)) { $committed = $true; break }
            Start-Sleep -Milliseconds 50
        }
        if (-not $committed) { throw 'RTSS Global limit could not be committed; live dispatch was not attempted' }
    } finally {
        if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    }
}
if ([YMCC.RtssFrameLimitIni]::ReadLimit($globalPath) -ne $value) { throw 'RTSS Global limit readback did not match' }

if (-not $running) {
    Start-Process -FilePath $rtss.Exe -WorkingDirectory $rtss.Dir -WindowStyle Hidden | Out-Null
    Start-Sleep -Milliseconds 800
}
$running = @(Get-Process -Name RTSS -ErrorAction SilentlyContinue)
if ($running.Count -ne 1 -or $running[0].Path -ne $rtss.Exe) { throw 'Selected RTSS process is not running' }
# A matching Limit can follow an unsuccessful dispatch, so still reload.
& (Join-Path $PSScriptRoot 'RTSS-ReloadProfiles.ps1') -RtssDirectory $rtss.Dir -RefreshFrameLimitUi
Write-Output "RTSS profile dispatch acknowledged (configured limit: $Limit FPS; 0 is uncapped)"
