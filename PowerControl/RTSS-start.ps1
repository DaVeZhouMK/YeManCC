[CmdletBinding()]
param(
    # Optional explicit directory for portable installs and isolated validation.
    [string]$RtssDirectory,
    # Prepare exclusions only; never launch or restart RTSS in this mode.
    [switch]$InstallOnly
)
$ErrorActionPreference = 'Stop'

function Resolve-RTSS {
    if ($RtssDirectory) {
        if (-not [IO.Path]::IsPathRooted($RtssDirectory)) { throw 'RTSS directory must be absolute' }
        $dir = (Resolve-Path -LiteralPath $RtssDirectory).Path
        foreach ($file in @('RTSS.exe', 'RTSSHooks64.dll')) {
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
# Preserve running hosts during upgrade preparation.
if ($InstallOnly -and $wasRunning) { return }
$null = & (Join-Path $PSScriptRoot 'RTSS-InjectionBlacklist.ps1') -RtssDirectory $rtss.Dir -RetireLegacyBridge:(-not $wasRunning)
if ($wasRunning -or (Test-SelectedRtssRunning)) {
    if (-not $InstallOnly) {
        # Apply durable exclusions to this host only. This is not a plugin
        # update or an acknowledgement that the running DLL is current.
        & (Join-Path $PSScriptRoot 'RTSS-ReloadProfiles.ps1') -RtssDirectory $rtss.Dir
    } else {
        Write-Warning 'RTSS is running; exclusion maintenance deferred.'
    }
    return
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
