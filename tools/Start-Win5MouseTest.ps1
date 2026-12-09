[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ExtractedRoot,
    [string]$Receipt = (Join-Path (Split-Path $PSScriptRoot) 'PACKAGE-READBACK.json'),
    [switch]$Launch
)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $ExtractedRoot).FullName
$package = Get-Content -LiteralPath $Receipt -Raw -Encoding UTF8 | ConvertFrom-Json
if ($package.status -cne 'LOCAL_TEST_EXPORT_VERIFIED' -or [string]$package.commit -cnotmatch '^[0-9a-f]{40}$' -or
    [string]$package.nativeBuildId -cnotmatch '^[0-9a-f]{64}$') {
    throw 'Expected the verified mouse test package receipt.'
}
$prefix = 'PowerControl/feature-assets/virtual-gamepad/'
$required = [ordered]@{
    'YeManCC.exe' = 'YeManCC/YeManCC.exe'
    'native-build-identity.json' = 'YeManCC/native-build-identity.json'
    'export-identity.json' = 'YeManCC/export-identity.json'
    'YeManInputHost.exe' = $prefix + 'YeManInputHost.exe'
    'YeManInputHost.dll' = $prefix + 'YeManInputHost.dll'
    'YeManInputHost.deps.json' = $prefix + 'YeManInputHost.deps.json'
    'YeManInputHost.runtimeconfig.json' = $prefix + 'YeManInputHost.runtimeconfig.json'
    'Nefarius.Utilities.DeviceManagement.dll' = 'PowerControl/ymcc-shared-runtime/Nefarius.Utilities.DeviceManagement.dll'
}
foreach ($name in $required.Keys) {
    $member = $package.archiveFiles.PSObject.Properties[$name]
    $expected = if ($member) { [string]$member.Value.sha256 }
    $path = Join-Path $root $required[$name]
    if ($expected -notmatch '^[0-9a-f]{64}$' -or !(Test-Path -LiteralPath $path -PathType Leaf) -or
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected) {
        throw "Missing or different test package file: $path. Extract the complete matching YeManCC.zip."
    }
}
$exe = Join-Path $root $required['YeManCC.exe']
$power = Join-Path $root 'PowerControl'
$native = Get-Content -LiteralPath (Join-Path $root $required['native-build-identity.json']) -Raw -Encoding UTF8 | ConvertFrom-Json
if ($native.schema -cne 'ymcc.native-build-identity.v1' -or $native.nativeBuildId -cne $package.nativeBuildId -or
    $native.nativeSha256 -cne $package.archiveFiles.'YeManCC.exe'.sha256 -or $native.nativeBytes -ne (Get-Item -LiteralPath $exe).Length) {
    throw 'The Native build identity does not describe the verified executable and receipt.'
}
$result = [ordered]@{status='MATCHING_TEST_FILES';commit=$package.commit;nativeBuildId=$native.nativeBuildId;
    nativeSha256=$native.nativeSha256;exe=$exe;powerControl=$power;pid=$null}
if ($Launch) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try {
        $principal = [Security.Principal.WindowsPrincipal]::new($identity)
        if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'Open PowerShell as Administrator and run this same command. Do not launch the EXE separately.'
        }
    } finally { $identity.Dispose() }
    $running = @(Get-Process -Name YeManCC -ErrorAction SilentlyContinue)
    try {
        if ($running.Count) { throw 'Exit the running YMCC process before using -Launch.' }
    } finally { foreach ($process in $running) { $process.Dispose() } }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $exe
    $start.WorkingDirectory = Split-Path $exe
    $start.UseShellExecute = $false
    # Native defaults to the installed PowerControl tree even for an extracted EXE.
    $start.EnvironmentVariables['YEMAN_POWER_CONTROL_DIR'] = $power
    $child = [Diagnostics.Process]::Start($start)
    try { $result.pid = $child.Id; $result.status = 'TEST_PROCESS_LAUNCHED' }
    finally { $child.Dispose() }
}
$result | ConvertTo-Json
