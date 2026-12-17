[CmdletBinding()]
param([string]$WorkspaceRoot = $env:YEMAN_WORKSPACE_ROOT, [string]$BridgePath)
$ErrorActionPreference = 'Stop'
$project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $WorkspaceRoot) { $WorkspaceRoot = [IO.Path]::GetFullPath((Join-Path $project '..\..')) }
$source = if ($BridgePath) { $BridgePath } else { Join-Path $WorkspaceRoot 'Build\App\Native\YMCCOverlayBridge.dll' }
if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw 'Build the RTSS bridge before running the installation test' }
$out = Join-Path $WorkspaceRoot ('Build\Validation\RTSS\startup-install-' + [Guid]::NewGuid().ToString('N'))
$rtss = Join-Path $out 'RTSS'
$client = Join-Path $rtss 'Plugins\Client'
$program = Join-Path $out 'YeManCC'
$powerControl = Join-Path $out 'PowerControl'
New-Item -ItemType Directory -Path $client,$program,$powerControl -Force | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $program 'YMCCOverlayBridge.dll')
foreach ($script in @('RTSS-start.ps1','RTSS-InjectionBlacklist.ps1','RTSS-ReloadProfiles.ps1','RTSS-FPS.ps1')) {
    Copy-Item -LiteralPath (Join-Path $project "PowerControl\$script") -Destination $powerControl
}
Copy-Item -LiteralPath (Join-Path $project 'PowerControl\RTSS-Overlays') -Destination $powerControl -Recurse
# These are file markers, NOT executables/DLLs. Keep all discovery and
# launch isolated from any installed RTSS, including during InstallOnly.
function Get-Process { [CmdletBinding()] param([string]$Name); if ($Name -ne 'RTSS') { throw 'Unexpected process query in RTSS fixture' } }
Set-Content -LiteralPath (Join-Path $program 'YeManCC.exe') -Value 'private Native anchor fixture' -Encoding ascii
foreach ($name in @('RTSS.exe','RTSSHooks64.dll','Plugins\Client\OverlayEditor.dll')) {
    Set-Content -LiteralPath (Join-Path $rtss $name) -Value 'private installation fixture, never executed' -Encoding ascii
}
function Require([bool]$Condition, [string]$Label) {
    if (-not $Condition) { throw "FAIL $Label" }
    Write-Output "PASS $Label"
}
function Hash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Prepare {
    & (Join-Path $powerControl 'RTSS-start.ps1') -RtssDirectory $rtss -InstallOnly
}
$bridge = Join-Path $client 'YMCCOverlayBridge.dll'
$config = Join-Path $rtss 'Profiles\Config'
Require (-not (Test-Path -LiteralPath $bridge)) 'boot-script fixture begins without deployed bridge'
Prepare
Require ((Test-Path -LiteralPath $bridge -PathType Leaf) -and (Hash $bridge) -eq (Hash $source)) 'boot script installs missing bridge from retained program file'
foreach ($name in @('NieRAutomata.exe','NieRAutomataCompat.exe','YeManCC.exe','msedgewebview2.exe')) {
    $profile = Join-Path $rtss ('Profiles\' + $name + '.cfg')
    Require ((Get-Content -LiteralPath $profile -Raw) -match '(?m)^EnableHooking=0\r?$') "boot provisions RTSS-only exclusion for $name"
}
Require ((Hash (Join-Path $program 'YMCCOverlayBridge.dll')) -eq (Hash $source)) 'boot script retains original DLL beside YMCC'
$configText = Get-Content -LiteralPath $config -Raw
Require ($configText -match '(?m)^YMCCOverlayBridge\.dll=1\r?$' -and $configText -match '(?m)^OverlayEditor\.dll=1\r?$') 'boot script creates config and enables both plugins'
foreach ($name in @('YeManOBS-W-1.ovl','YeManOBS-L-1.ovl','YeManOBS-JJ-1.ovl','Empty.ovl')) {
    Require ((Hash (Join-Path $client ('Overlays\' + $name))) -eq (Hash (Join-Path $powerControl ('RTSS-Overlays\' + $name)))) "boot script supplies complete template $name"
}
$custom = Join-Path $client 'Overlays\YeManOBS-W-1.ovl'
$editor = Join-Path $client 'OverlayEditor.cfg'
$global = Join-Path $rtss 'Profiles\Global'
Set-Content -LiteralPath $custom -Value "[General]`r`nLayers=1`r`n[Layer0]`r`nText=user-custom" -Encoding ascii
Set-Content -LiteralPath $editor -Value "[Settings]`r`nLayout=user-custom.ovl`r`nSMART=0" -Encoding ascii
Set-Content -LiteralPath $global -Value "[Framerate]`r`nLimit=144`r`n[OSD]`r`nZoomRatio=3" -Encoding ascii
Set-Content -LiteralPath $config -Value "[Plugins]`r`nHotkeyHandler.dll=0`r`nOverlayEditor.dll=0`r`nYMCCOverlayBridge.dll=0`r`n[Other]`r`nKeep=7" -Encoding ascii
$before = @{}
$unrelated = Join-Path $rtss 'Profiles\Unrelated.exe.cfg'
$nier = Join-Path $rtss 'Profiles\NieRAutomata.exe.cfg'
Set-Content -LiteralPath $unrelated -Value "[Hooking]`r`nEnableHooking=1" -Encoding ascii
Set-Content -LiteralPath $nier -Value "[Hooking]`r`nEnableHooking=1`r`nInjectionDelay=200`r`n[Framerate]`r`nLimit=60" -Encoding Unicode
foreach ($path in @($custom,$editor,$global,$unrelated)) { $before[$path] = Hash $path }
$bridgeTime = (Get-Item -LiteralPath $bridge).LastWriteTimeUtc
Prepare
Require ((Get-Item -LiteralPath $bridge).LastWriteTimeUtc -eq $bridgeTime) 'repeat boot script does not replace an installed bridge'
foreach ($path in @($custom,$editor,$global,$unrelated)) { Require ((Hash $path) -eq $before[$path]) 'repeat boot script preserves unrelated profiles and configuration' }
$nierText = Get-Content -LiteralPath $nier -Raw
Require ($nierText -match '(?m)^EnableHooking=0\r?$' -and $nierText -match '(?m)^InjectionDelay=200\r?$' -and $nierText -match '(?m)^Limit=60\r?$') 'existing Unicode game profile keeps non-exclusion fields'
$nierBefore = Hash $nier
Prepare
Require ((Hash $nier) -eq $nierBefore) 'repeated exclusion preserves already-correct profile bytes'
$configText = Get-Content -LiteralPath $config -Raw
Require ($configText -match '(?m)^HotkeyHandler\.dll=0\r?$' -and $configText -match '(?m)^Keep=7\r?$') 'boot script preserves unrelated INI settings'
Require ($configText -match '(?m)^YMCCOverlayBridge\.dll=1\r?$' -and $configText -match '(?m)^OverlayEditor\.dll=1\r?$') 'boot script re-enables required plugins'
# Single-file deletion only, within a checked private fixture; real RTSS is
# never touched and the test fixtures are retained for diagnostics.
$resolvedBridge = [IO.Path]::GetFullPath($bridge)
$resolvedFixture = [IO.Path]::GetFullPath($out).TrimEnd('\') + '\'
if (-not $resolvedBridge.StartsWith($resolvedFixture, [StringComparison]::OrdinalIgnoreCase)) { throw 'Refuse deletion outside the test fixture' }
Remove-Item -LiteralPath $resolvedBridge
Prepare
Require ((Hash $bridge) -eq (Hash $source)) 'boot script repairs deleted DLL on next startup'
Set-Content -LiteralPath $bridge -Value 'old offline bridge version' -Encoding ascii
Prepare
Require ((Hash $bridge) -eq (Hash $source)) 'boot script updates old bridge before normal startup'
$sourceBackup = [IO.File]::ReadAllBytes((Join-Path $program 'YMCCOverlayBridge.dll'))
[IO.File]::WriteAllBytes((Join-Path $program 'YMCCOverlayBridge.dll'), ($sourceBackup + [byte[]](1,2,3)))
$installedBeforeLock = Hash $bridge
$locked = [IO.File]::Open($bridge, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try { Prepare } finally { $locked.Dispose() }
Require ((Hash $bridge) -eq $installedBeforeLock) 'locked existing DLL update is deferred without deleting usable bridge'
Prepare
Require ((Hash $bridge) -eq (Hash (Join-Path $program 'YMCCOverlayBridge.dll'))) 'deferred update succeeds when lock is released'
[IO.File]::WriteAllBytes((Join-Path $program 'YMCCOverlayBridge.dll'), $sourceBackup)
Prepare
$scriptText = Get-Content -LiteralPath (Join-Path $powerControl 'RTSS-start.ps1') -Raw
Require ($scriptText.IndexOf('WritePrivateProfileString(') -lt $scriptText.IndexOf('Start-Process -FilePath $rtss.Exe')) 'installation and enabling precede first normal RTSS launch'
Require ($scriptText -notmatch 'Stop-Process|taskkill|LoadLibrary|CreateRemoteThread') 'boot script never terminates processes or injects DLLs'
Write-Output 'RTSS_INSTALL_SELFTEST_OK (clean boot, DLL retention, enabled config, templates, repeat boot, deletion repair, offline update, locked update deferral, settings preservation, no restart)'

# Exercise actual Win32 INI writes and an actual sharing violation. The two
# process cmdlets below are local stubs; never touch installed RTSS or launch
# the marker files, even if the fixture runs while a real game is open.
$exclusions = Join-Path $powerControl 'RTSS-InjectionBlacklist.ps1'
$compat = Join-Path $rtss 'Profiles\NieRAutomataCompat.exe.cfg'
Set-Content -LiteralPath $nier -Value "[Hooking]`r`nEnableHooking=1`r`nInjectionDelay=200" -Encoding Unicode
Set-Content -LiteralPath $compat -Value "[Hooking]`r`nEnableHooking=1`r`nInjectionDelay=400" -Encoding Unicode
$beforePartial = Hash $compat
$locked = [IO.File]::Open($compat,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    $failure = $null
    try { $null = & $exclusions -RtssDirectory $rtss } catch { $failure = $_ }
    Require ([bool]($failure -and $failure.Exception.Message -match 'NieRAutomataCompat.exe')) 'partial commit identifies the blocked profile and does not acknowledge success'
} finally { $locked.Dispose() }
Require (((Get-Content -LiteralPath $nier -Raw) -match '(?m)^EnableHooking=0\r?$') -and (Hash $compat) -eq $beforePartial) 'first exclusion is durable; locked second and unrelated profiles remain untouched'
Require ((& $exclusions -RtssDirectory $rtss) -eq 'RTSS_EXCLUSIONS_CHANGED') 'retry completes the missing exclusion'
Require ((& $exclusions -RtssDirectory $rtss) -eq 'RTSS_EXCLUSIONS_VERIFIED') 'idempotent retry explicitly verifies both rules'
Require ((Hash $global) -eq $before[$global] -and (Hash $unrelated) -eq $before[$unrelated]) 'both exclusion directions leave Global and unrelated games byte-identical'

$fixture = [pscustomobject]@{
    Rtss=$rtss; Program=$program; Image=(Join-Path $rtss 'RTSS.exe'); Running=$true
    Launches=0; Dispatches=0; HelperExit=0; Timeout=$false; LastChild=$null; FrameLimitUi=$false
}
Set-Content -LiteralPath (Join-Path $program 'YMCCRtssProfileHelper.exe') -Value 'fixture stub; never executed' -Encoding ascii
Set-Item -Path Function:\Get-Process -Value ({
    [CmdletBinding()] param([string]$Name)
    if ($Name -ne 'RTSS') { throw 'Unexpected process query in RTSS fixture' }
    if ($fixture.Running) { [pscustomobject]@{Path=$fixture.Image} }
}.GetNewClosure())
Set-Item -Path Function:\Start-Process -Value ({
    [CmdletBinding()] param([string]$FilePath, [string]$WorkingDirectory, [string]$WindowStyle,[string[]]$ArgumentList,[switch]$PassThru)
    if ($FilePath -eq (Join-Path $fixture.Rtss 'RTSS.exe') -and $WindowStyle -eq 'Hidden' -and -not $PassThru) {
        $fixture.Launches++; $fixture.Running = $true; return
    }
    $expectedArgs = '"' + (Join-Path $fixture.Rtss 'RTSSHooks64.dll') + '"'
    if ($fixture.FrameLimitUi) { $expectedArgs += ' --require-frame-limit-ui' }
    if ([IO.Path]::GetFullPath($FilePath) -ne (Join-Path $fixture.Program 'YMCCRtssProfileHelper.exe') -or
        $WindowStyle -ne 'Hidden' -or -not $PassThru -or @($ArgumentList).Count -ne 1 -or
        $ArgumentList[0] -cne $expectedArgs) { throw 'Unexpected private RTSS fixture launch' }
    $fixture.Dispatches++
    $child = [pscustomobject]@{ExitCode=$fixture.HelperExit; Timeout=$fixture.Timeout; Killed=$false}
    $child | Add-Member ScriptMethod WaitForExit { param($Ms) if ($Ms -ne 4000) { throw 'Unexpected timeout' }; return -not $this.Timeout }
    $child | Add-Member ScriptMethod Kill { $this.Killed = $true }
    $child | Add-Member ScriptMethod Dispose { }
    $fixture.LastChild = $child
    return $child
}.GetNewClosure())
$startup = Join-Path $powerControl 'RTSS-start.ps1'
$legacy = Join-Path $powerControl 'RTSS-FPS.ps1'
Prepare
Require ($fixture.Dispatches -eq 0 -and $fixture.Launches -eq 0) 'InstallOnly is disk-only even for an existing host'
& $startup -RtssDirectory $rtss
Require ($fixture.Dispatches -eq 1 -and $fixture.Launches -eq 0) 'startup dispatches to already running selected host without ever restarting it'
$fixture.Timeout = $true
$failure = $null
try { & $startup -RtssDirectory $rtss } catch { $failure = $_ }
Require ([bool]($failure -and $failure.Exception.Message -match 'timed out' -and $fixture.LastChild.Killed -and $fixture.Launches -eq 0)) 'startup timeout explicitly fails and only its private SDK child is stopped'
$fixture.Timeout = $false
$fixture.Image = Join-Path $out 'Other RTSS\RTSS.exe'
$failure = $null
try { & $startup -RtssDirectory $rtss } catch { $failure = $_ }
Require ([bool]($failure -and $failure.Exception.Message -match 'different or unconfirmed' -and $fixture.Dispatches -eq 2 -and $fixture.Launches -eq 0)) 'mismatched running directory cannot confirm selected startup'
$fixture.Image = Join-Path $rtss 'RTSS.exe'
# Simulate a failed prior update leaving an old but usable DLL. A live host
# must keep it; the same bytes must never be launched after a refused update.
$oldBridge = 'fixture old bridge after an interrupted upgrade'
Set-Content -LiteralPath $bridge -Value $oldBridge -Encoding ascii
$oldBridgeHash = Hash $bridge
# A pending update cannot fail because a currently running RTSS has a locked
# exclusion. Use a real sharing violation and an exclusion that would change.
Set-Content -LiteralPath $nier -Value "[Hooking]`r`nEnableHooking=1`r`nInjectionDelay=200" -Encoding Unicode
$dirtyRuleHash = Hash $nier
$heldRule = [IO.File]::Open($nier,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    $deferred = @(Prepare 3>&1)
    Require ([bool](@($deferred | Where-Object {$_ -is [System.Management.Automation.WarningRecord] -and
       $_.Message -match 'bridge maintenance is deferred'}).Count)) 'busy bridge reports deferred upgrade instead of testing the locked blacklist'
    Require ((Hash $nier) -eq $dirtyRuleHash) 'busy InstallOnly leaves the locked exclusion byte-for-byte unchanged'
} finally { $heldRule.Dispose() }
Require ((Hash $bridge) -eq $oldBridgeHash -and $fixture.Dispatches -eq 2 -and $fixture.Launches -eq 0) 'InstallOnly also defers replacement while RTSS is running'
& $startup -RtssDirectory $rtss
Require ((Hash $bridge) -eq $oldBridgeHash -and $fixture.Dispatches -eq 3 -and $fixture.Launches -eq 0) 'running RTSS retains its old bridge without a restart'
$fixture.Running = $false
$heldBridge = [IO.File]::Open($bridge,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    $failure = $null
    try { & $startup -RtssDirectory $rtss } catch { $failure = $_ }
    Require ([bool]($failure -and $failure.Exception.Message -match 'bridge update has not completed' -and
        (Hash $bridge) -eq $oldBridgeHash -and $fixture.Launches -eq 0 -and $fixture.Dispatches -eq 3)) 'cold startup refuses to reopen RTSS with an old locked bridge'
} finally { $heldBridge.Dispose() }
& $startup -RtssDirectory $rtss
Require ((Hash $bridge) -eq (Hash $source) -and $fixture.Dispatches -eq 3 -and $fixture.Launches -eq 1) 'cold retry repairs the previous update before launch without dispatching to an old host'

Set-Content -LiteralPath $global -Value "[Framerate]`r`nLimit=144`r`n[OSD]`r`nZoomRatio=3`r`n[Other]`r`nKeep=$([char]0x6d4b)$([char]0x8bd5)" -Encoding Unicode
$hashBeforeLock = Hash $global
$fixture.FrameLimitUi = $true
# Use a deterministic denial in the isolated directory, not host ACLs. The
# compatibility command may still dispatch to the already-running fixture.
Set-Content -LiteralPath (Join-Path $powerControl 'RTSS-InjectionBlacklist.ps1') `
    -Value "throw 'fixture excludes write denied'" -Encoding ascii
$locked = [IO.File]::Open($global,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    $failure = $null
    try { & $legacy -RtssDirectory $rtss -Limit 85 } catch { $failure = $_ }
    Require ([bool]($failure -and $failure.Exception.Message -match 'could not be committed' -and $fixture.Dispatches -eq 3)) 'legacy write failure cannot dispatch or claim success'
} finally { $locked.Dispose() }
Require ((Hash $global) -eq $hashBeforeLock) 'legacy write failure preserves Global bytes'
$fixture.HelperExit = 5
$failure = $null
try { & $legacy -RtssDirectory $rtss -Limit 85 } catch { $failure = $_ }
Require ([bool]($failure -and $failure.Exception.Message -match 'helper exit 5' -and $fixture.Dispatches -eq 4)) 'legacy durable change does not mask SDK failure'
$saveHash = Hash $global
Require (((Get-Content -LiteralPath $global -Raw) -match '(?m)^Limit=85\r?$') -and
    ((Get-Content -LiteralPath $global -Raw).Contains("Keep=$([char]0x6d4b)$([char]0x8bd5)"))) 'legacy limit write preserves RTSS Unicode configuration and unrelated fields'
$fixture.HelperExit = 0
$receipt = & $legacy -RtssDirectory $rtss -Limit 85
Require ($receipt -match 'dispatch acknowledged' -and (Hash $global) -eq $saveHash -and $fixture.Dispatches -eq 5) 'legacy matching value retries only dispatch'
# A denied exclusion write still prevents a cold compatibility launch.
$fixture.Running = $false
$failure = $null
try { & $legacy -RtssDirectory $rtss -Limit 102 } catch { $failure = $_ }
Require ([bool]($failure -and $failure.Exception.Message -match 'fixture excludes write denied' -and
    (Hash $global) -eq $saveHash -and $fixture.Launches -eq 1 -and $fixture.Dispatches -eq 5)) 'legacy cold start keeps exclusion safety and cannot write or dispatch after refusal'
Write-Output 'RTSS_EXCLUSIONS_AND_DISPATCH_SELFTEST_OK'
