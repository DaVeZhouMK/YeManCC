[CmdletBinding()]
param(
    # Optional explicit directory for portable installs and isolated validation.
    [string]$RtssDirectory,
    # Provision files/config only; never launch or restart RTSS in this mode.
    [switch]$InstallOnly
)
$ErrorActionPreference = 'Stop'

function Resolve-RTSS {
    if ($RtssDirectory) {
        if (-not [IO.Path]::IsPathRooted($RtssDirectory)) { throw 'RTSS directory must be absolute' }
        $dir = (Resolve-Path -LiteralPath $RtssDirectory).Path
        foreach ($file in @('RTSS.exe', 'RTSSHooks64.dll', 'Plugins\Client\OverlayEditor.dll')) {
            if (-not (Test-Path -LiteralPath (Join-Path $dir $file) -PathType Leaf)) { throw "RTSS installation is incomplete: $file" }
        }
        return @{ Exe=(Join-Path $dir 'RTSS.exe'); Dir=$dir }
    }
    $candidates = @()
    try {
        $p = @(Get-Process -Name RTSS -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($p) { $candidates += $p.Path }
    } catch { }
    $candidates += @(
        (Join-Path ${env:ProgramFiles(x86)} 'RivaTuner Statistics Server\RTSS.exe'),
        (Join-Path ${env:ProgramFiles} 'RivaTuner Statistics Server\RTSS.exe'),
        (Join-Path ${env:LOCALAPPDATA} 'RivaTuner Statistics Server\RTSS.exe')
    )
    foreach ($k in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
        Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'RivaTuner Statistics Server|RTSS' } | ForEach-Object {
            if ($_.InstallLocation) { $candidates += (Join-Path $_.InstallLocation 'RTSS.exe') }
            if ($_.DisplayIcon) { $candidates += ($_.DisplayIcon -replace ',.*$','').Trim('"') }
        }
    }
    foreach ($candidate in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $dir = Split-Path -Parent (Resolve-Path -LiteralPath $candidate).Path
            if (Test-Path -LiteralPath (Join-Path $dir 'RTSSHooks64.dll') -PathType Leaf) { return @{ Exe=(Join-Path $dir 'RTSS.exe'); Dir=$dir } }
        }
    }
    throw 'RTSS.exe was not found; install RivaTuner Statistics Server'
}

function Test-SelectedRtssRunning {
    $running = @(Get-Process -Name RTSS -ErrorAction SilentlyContinue)
    if ($running.Count -eq 0) { return $false }
    if ($running.Count -ne 1 -or $running[0].Path -ne $rtss.Exe) {
        throw 'RTSS is running from a different or unconfirmed installation; no process was restarted'
    }
    return $true
}

$rtss = Resolve-RTSS
$wasRunning = Test-SelectedRtssRunning
# InstallOnly is used for upgrade preparation. A confirmed running RTSS is
# a deferral, not a reason to rewrite or require access to its exclusions.
# Explicit startup retains the separate blacklist/dispatch behavior below.
if ($InstallOnly -and $wasRunning) {
    Write-Warning 'RTSS is running; bridge maintenance is deferred until it exits.'
    return
}
$null = & (Join-Path $PSScriptRoot 'RTSS-InjectionBlacklist.ps1') -RtssDirectory $rtss.Dir
if ($wasRunning -or (Test-SelectedRtssRunning)) {
    if (-not $InstallOnly) {
        # Apply durable exclusions to this host only. This is not a plugin
        # update or an acknowledgement that the running DLL is current.
        & (Join-Path $PSScriptRoot 'RTSS-ReloadProfiles.ps1') -RtssDirectory $rtss.Dir
    } else {
        Write-Warning 'RTSS is running; bridge maintenance is deferred until it exits.'
    }
    return
}
# YMCC's documented x86 RTSS client plugin invokes OverlayEditor's official
# PostOverlayMessage("Load") inside the RTSS host. Install before a normal
# launch only; NEVER stop/restart RTSS here while it is hooked into a game.
$client = Join-Path $rtss.Dir 'Plugins\Client'
if (-not (Test-Path -LiteralPath (Join-Path $client 'OverlayEditor.dll') -PathType Leaf)) {
    throw 'RTSS OverlayEditor.dll is missing; repair the RTSS installation'
}
$bridge = Join-Path $client 'YMCCOverlayBridge.dll'
$source = Join-Path $PSScriptRoot '..\YeManCC\YMCCOverlayBridge.dll'
if (-not ('YMCC.RtssIni' -as [type])) {
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
namespace YMCC { public static class RtssIni {
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
 public static extern bool WritePrivateProfileString(string section, string key, string value, string file);
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
 public static extern uint GetPrivateProfileInt(string section, string key, int fallback, string file);
 [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
 public static extern bool MoveFileEx(string source, string destination, uint flags);
}}
"@
}
# Neither mode replaces the bridge for a running host. InstallOnly never launches RTSS.
$installed = Test-Path -LiteralPath $bridge -PathType Leaf
if (Test-Path -LiteralPath $source -PathType Leaf) {
    $needsCopy = -not $installed
    if ($installed) {
        try { $needsCopy = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash }
        catch { Write-Warning "RTSS bridge comparison deferred: $($_.Exception.Message)" }
    }
    if ($needsCopy) {
        $temp = $bridge + ".ymcc-start-$PID.tmp"
        try {
            Copy-Item -LiteralPath $source -Destination $temp -Force -ErrorAction Stop
            if (Test-SelectedRtssRunning) {
                Write-Warning 'RTSS started during bridge preparation; no plugin was replaced.'
                return
            }
            if (-not [YMCC.RtssIni]::MoveFileEx($temp, $bridge, 9)) {
                $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
                throw "RTSS bridge atomic replacement failed (Win32 $code): $bridge"
            }
        } catch {
            if (-not $installed) { throw }
            Write-Warning "RTSS bridge update deferred; keeping installed DLL: $($_.Exception.Message)"
        } finally {
            if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
        }
    }
}
if (-not (Test-Path -LiteralPath $bridge -PathType Leaf)) { throw 'YMCCOverlayBridge.dll is missing; use the complete YMCC build' }
# Normal cold launch is a hard boundary: an old DLL kept after a deferred
# update must not be loaded again. InstallOnly can defer without launching.
if (-not $InstallOnly) {
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw 'RTSS bridge update source is missing; repair YMCC before starting RTSS' }
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash) {
        throw 'RTSS bridge update has not completed; close RTSS and retry. The old plugin was not launched.'
    }
}
# Provision the fixed trust anchor next to the DLL using the package's own
# Native image, not a path supplied by the bridge caller.
$nativeImage = Join-Path (Split-Path -Parent $source) 'YeManCC.exe'
if (-not $InstallOnly -and -not (Test-Path -LiteralPath $nativeImage -PathType Leaf)) {
    throw 'RTSS Native anchor source is missing; repair YMCC before starting RTSS'
}
if ((Test-Path -LiteralPath $nativeImage -PathType Leaf) -and (Test-Path -LiteralPath $source -PathType Leaf)) {
    $nativePath = (Get-Item -LiteralPath $nativeImage -ErrorAction Stop).FullName
    if (-not $InstallOnly -and ($nativePath -notmatch '^[A-Za-z]:\\' -or $nativePath.Length -ge 1024)) {
        throw 'RTSS Native anchor path is invalid; RTSS was not started'
    }
    if ($nativePath -match '^[A-Za-z]:\\' -and $nativePath.Length -lt 1024) {
        $anchor = Join-Path $client 'YMCCOverlayBridge.native'
        $bytes = [Text.Encoding]::Unicode.GetBytes($nativePath)
        $temp = $anchor + ".ymcc-$PID-$([Guid]::NewGuid().ToString('N')).tmp"
        try {
            $existing = Get-Item -LiteralPath $anchor -ErrorAction SilentlyContinue
            $same = $null -ne $existing -and (-not $existing.PSIsContainer) -and $existing.Length -eq $bytes.Length -and
                ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0 -and
                [Convert]::ToBase64String([IO.File]::ReadAllBytes($anchor)) -eq [Convert]::ToBase64String($bytes)
            if (-not $same) {
                [IO.File]::WriteAllBytes($temp, $bytes)
                if (-not [YMCC.RtssIni]::MoveFileEx($temp, $anchor, 9)) {
                    throw "RTSS Native anchor replacement failed (Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))"
                }
            }
        } catch {
            if (-not $InstallOnly) { throw }
            Write-Warning "RTSS scoped bridge cannot authenticate YMCC until its trust anchor is installed: $($_.Exception.Message)"
        } finally {
            if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
        }
    }
}
$overlays = Join-Path $client 'Overlays'
New-Item -ItemType Directory -Path $overlays -Force | Out-Null
foreach ($name in @('YeManOBS-W-1.ovl','YeManOBS-L-1.ovl','YeManOBS-JJ-1.ovl','Empty.ovl')) {
    $target = Join-Path $overlays $name
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
        $asset = Join-Path $PSScriptRoot ('RTSS-Overlays\' + $name)
        if (-not (Test-Path -LiteralPath $asset -PathType Leaf)) { throw "RTSS template is missing: $name" }
        $temp = $target + ".ymcc-start-$PID.tmp"
        Copy-Item -LiteralPath $asset -Destination $temp -Force
        Move-Item -LiteralPath $temp -Destination $target -Force
    }
}
# Use the same section-scoped INI API as RTSS. Preserve all other config,
# selected Layout and user hotkeys; no full-file truncation/rewrite.
New-Item -ItemType Directory -Path (Join-Path $rtss.Dir 'Profiles') -Force | Out-Null
$config = Join-Path $rtss.Dir 'Profiles\Config'
foreach ($plugin in @('OverlayEditor.dll','YMCCOverlayBridge.dll')) {
    if (-not [YMCC.RtssIni]::WritePrivateProfileString('Plugins', $plugin, '1', $config) -or
        [YMCC.RtssIni]::GetPrivateProfileInt('Plugins', $plugin, 0, $config) -ne 1) {
        throw "RTSS plugin enable failed: $plugin"
    }
}

if ($InstallOnly) { return }

if (Test-SelectedRtssRunning) {
    # Even an idempotent exclusion run may follow a partial write or an
    # InstallOnly run. File state cannot acknowledge this running instance.
    & (Join-Path $PSScriptRoot 'RTSS-ReloadProfiles.ps1') -RtssDirectory $rtss.Dir
    return
}
Start-Process -FilePath $rtss.Exe -WorkingDirectory $rtss.Dir -WindowStyle Hidden | Out-Null
for ($i = 0; $i -lt 80; $i++) {
    if (Test-SelectedRtssRunning) { return }
    Start-Sleep -Milliseconds 100
}
throw 'RTSS.exe did not stay running after launch'
