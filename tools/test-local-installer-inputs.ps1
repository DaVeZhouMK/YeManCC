#Requires -Version 7.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
# Use the installer's declared defaults; never borrow a prior program ZIP or an installed YMCC.
$tokens = $null
$errors = $null
$builder = Join-Path $PSScriptRoot '../installer/build.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($builder,[ref]$tokens,[ref]$errors)
if ($errors) { throw $errors[0] }
$inputs = @{}
foreach ($field in 'SystemRootSource','WebViewBootstrapper','HwExecutable','DesktopRuntimeVersion') {
    $parameter = @($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -ceq $field })
    if ($parameter.Count -ne 1 -or !$parameter[0].DefaultValue) { throw "Missing installer input: $field" }
    $inputs[$field] = $parameter[0].DefaultValue.SafeGetValue()
}
$runtime = Join-Path $inputs.SystemRootSource '2系统环境包\2..NET+VC'
$web = $inputs.WebViewBootstrapper
$microsoft = @(
    (Join-Path $runtime "windowsdesktop-runtime-$($inputs.DesktopRuntimeVersion)-win-x64.exe"),
    (Join-Path $runtime 'VC_redist.x64.exe'),
    (Join-Path $runtime 'VC_redist.x86.exe'),
    $web
)
$signed = foreach ($path in ($microsoft + $inputs.HwExecutable)) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing installer dependency: $path" }
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($sig.Status -ne 'Valid' -or ($path -in $microsoft -and $sig.SignerCertificate.Subject -notlike '*O=Microsoft Corporation*')) {
        throw "Installer signature failed: $path"
    }
    if ($path -eq $web -and (Get-Item -LiteralPath $path).Length -gt 5MB) { throw 'Expected the small WebView2 bootstrapper.' }
    [pscustomobject]@{file=$path;sha256=(Get-FileHash -LiteralPath $path).Hash;signature=$sig.Status.ToString()}
}
foreach ($name in '1C盘主文件\Program Files\HWiNFO64\HWiNFO64.INI','1C盘主文件\Program Files\HWiNFO64\YeMan\HWiNFO64.INI') {
    if (!(Test-Path -LiteralPath (Join-Path $inputs.SystemRootSource $name) -PathType Leaf)) { throw "Missing installer preset: $name" }
}
if (!(Test-Path -LiteralPath (Join-Path $inputs.SystemRootSource '1C盘主文件\Program Files (x86)\RivaTuner Statistics Server') -PathType Container)) {
    throw 'Missing installer RTSS input.'
}
[pscustomobject]@{status='INSTALLER_INPUTS_VERIFIED';signed=$signed}
