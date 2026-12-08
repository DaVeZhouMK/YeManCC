#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EvidenceDir,
    [string]$GitHubEnvFile
)

$ErrorActionPreference = 'Stop'
$EvidenceDir = (Resolve-Path -LiteralPath $EvidenceDir).Path
$locator = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$locations = @(& $locator -latest -version '[17.0,18.0)' -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
$discoveryExit = $LASTEXITCODE
$installation = $locations | Select-Object -First 1
if ($discoveryExit -ne 0 -or !$installation) { throw 'RELEASE_MSVC_REQUIRED: no VS 2022 C++ toolchain was found.' }
$entry = Join-Path $installation 'VC/Auxiliary/Build/vcvars64.bat'
$batch = Join-Path $EvidenceDir 'ymcc-x64-environment.cmd'
[IO.File]::WriteAllText($batch, "@echo off`r`ncall `"$entry`" -vcvars_ver=14.44 >nul`r`nif errorlevel 1 exit /b 1`r`nwhere cl.exe >nul`r`nif errorlevel 1 exit /b 2`r`nset`r`n", [Text.Encoding]::ASCII)
$rows = & $env:ComSpec /d /c $batch
if ($LASTEXITCODE -ne 0) { throw 'RELEASE_MSVC_REQUIRED: could not initialize the VS 2022 MSVC 14.44 x64 environment.' }
$vars = @{}
foreach ($row in $rows) {
    $i = $row.IndexOf('=')
    if ($i -gt 0) { $vars[$row.Substring(0, $i)] = $row.Substring($i + 1) }
}
$toolset = $vars.VCToolsVersion
if ($toolset -notmatch '^14\.44\.[0-9]+$' -or $vars.VSCMD_ARG_TGT_ARCH -cne 'x64' -or !$vars.VCToolsInstallDir) {
    throw "RELEASE_MSVC_REQUIRED: expected MSVC 14.44 x64, found '$toolset' / '$($vars.VSCMD_ARG_TGT_ARCH)'."
}
$compiler = Join-Path $vars.VCToolsInstallDir 'bin/Hostx64/x64/cl.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) { throw "Release compiler missing: $compiler" }
if ($GitHubEnvFile) {
    foreach ($name in 'PATH','INCLUDE','LIB','LIBPATH','VCToolsInstallDir','VCToolsVersion','WindowsSdkDir','WindowsSDKVersion','VSINSTALLDIR','VSCMD_ARG_TGT_ARCH') {
        if ($vars.ContainsKey($name)) { "$name=$($vars[$name])" | Out-File -LiteralPath $GitHubEnvFile -Encoding utf8 -Append }
    }
    'Platform=' | Out-File -LiteralPath $GitHubEnvFile -Encoding utf8 -Append
}
[pscustomobject]@{ status = 'RELEASE_MSVC_OK'; toolset = $toolset; compiler = $compiler; windowsSdk = $vars.WindowsSDKVersion }
