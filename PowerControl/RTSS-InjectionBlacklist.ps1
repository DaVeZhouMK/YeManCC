[CmdletBinding()]
param([Parameter(Mandatory)][string]$RtssDirectory)

$ErrorActionPreference = 'Stop'
# RTSS executable profiles only; independent of YMCC game detection and policy.
$blockedExecutables = @('NieRAutomata.exe', 'NieRAutomataCompat.exe','YeManCC.exe','msedgewebview2.exe')
if (-not [IO.Path]::IsPathRooted($RtssDirectory)) { throw 'RTSS directory must be absolute' }
$root = (Resolve-Path -LiteralPath $RtssDirectory).ProviderPath
if (-not (Test-Path -LiteralPath (Join-Path $root 'RTSS.exe') -PathType Leaf)) { throw 'RTSS.exe not found' }
$profiles = Join-Path $root 'Profiles'
[void][IO.Directory]::CreateDirectory($profiles)
if (-not ('YMCC.RtssExclusionIni' -as [type])) {
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
using System.Text;
namespace YMCC { public static class RtssExclusionIni {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool WritePrivateProfileString(string section, string key, string value, string path);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern uint GetPrivateProfileString(string section, string key, string fallback, StringBuilder value, uint size, string path);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool MoveFileEx(string source, string destination, uint flags);
    public static bool InjectionDisabled(string path) {
        var value = new StringBuilder(16);
        return GetPrivateProfileString("Hooking", "EnableHooking", "", value, 16, path) == 1 && value[0] == '0';
    }
}}
"@
}
$changed = $false
foreach ($name in $blockedExecutables) {
    $path = Join-Path $profiles ($name + '.cfg')
    if ([YMCC.RtssExclusionIni]::InjectionDisabled($path)) { continue }
    $tmp = $path + '.ymcc-' + [guid]::NewGuid().ToString('N') + '.tmp'
    $hadProfile = [IO.File]::Exists($path)
    try {
        if ($hadProfile) { [IO.File]::Copy($path,$tmp,$false) }
        if (-not [YMCC.RtssExclusionIni]::WritePrivateProfileString('Hooking','EnableHooking','0',$tmp) -or
            -not [YMCC.RtssExclusionIni]::InjectionDisabled($tmp)) {
            throw "RTSS exclusion could not be prepared: $name"
        }
        $flags = if ($hadProfile) { 9 } else { 8 } # WRITE_THROUGH, plus REPLACE_EXISTING only for an existing profile
        if (-not [YMCC.RtssExclusionIni]::MoveFileEx($tmp,$path,$flags)) {
            throw "RTSS exclusion could not be committed: $name"
        }
        if (-not [YMCC.RtssExclusionIni]::InjectionDisabled($path)) {
            throw "RTSS exclusion could not be verified: $name"
        }
        $changed = $true
    } finally {
        if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    }
}
if ($changed) { Write-Output 'RTSS_EXCLUSIONS_CHANGED' }
else { Write-Output 'RTSS_EXCLUSIONS_VERIFIED' }
