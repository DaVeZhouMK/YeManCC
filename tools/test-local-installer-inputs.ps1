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
    $default = $parameter[0].DefaultValue
    if ($field -eq 'SystemRootSource' -and $default -is [Management.Automation.Language.SubExpressionAst]) {
        # Resolve the builder's two paths without executing arbitrary expressions.
        $expected = @'
$(if ([IO.Directory]::Exists('D:\Win11\TEST\野蛮整合优化系统')) { 'D:\Win11\TEST\野蛮整合优化系统' } else { [IO.Path]::Combine([IO.Path]::GetPathRoot([Environment]::SystemDirectory),'Win11\TEST\野蛮整合优化系统') })
'@
        if ($default.Extent.Text -cne $expected) { throw 'Review changed installer source selection.' }
        $inputs[$field] = if ([IO.Directory]::Exists('D:\Win11\TEST\野蛮整合优化系统')) { 'D:\Win11\TEST\野蛮整合优化系统' }
            else { [IO.Path]::Combine([IO.Path]::GetPathRoot([Environment]::SystemDirectory),'Win11\TEST\野蛮整合优化系统') }
    } else { $inputs[$field] = $default.SafeGetValue() }
}
function Read-InstallerConstant([string]$Name) {
    $assignments = @($ast.EndBlock.Statements | Where-Object {
        $_ -is [Management.Automation.Language.AssignmentStatementAst] -and $_.Left.Extent.Text -ceq ('$'+$Name)
    })
    if ($assignments.Count -ne 1) { throw "Missing or ambiguous installer constant: $Name" }
    $assignments[0].Right.Expression.SafeGetValue()
}
$early = Read-InstallerConstant 'earlyHashes'
$pins = @{
    'EarlyStart\EarlyStart.exe' = $early['EarlyStart.exe']
    'EarlyStart\Cassia.dll' = $early['Cassia.dll']
    'SOFT\CSSLoader Desktop\CssLoader-Standalone-Headless.exe' = Read-InstallerConstant 'cssHash'
}
$components = foreach ($name in $pins.Keys) {
    $path = Join-Path $inputs.SystemRootSource "1C盘主文件\$name"
    if ($pins[$name] -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine $pins[$name]) {
        throw "Installer component hash mismatch: $name"
    }
    [pscustomobject]@{file=$path;sha256=$pins[$name]}
}
$hwHash = Read-InstallerConstant 'hwHash'
if ((Get-FileHash -LiteralPath $inputs.HwExecutable -Algorithm SHA256).Hash -ine $hwHash) {
    throw 'Installer HWiNFO image does not match the qualified release input.'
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
$hwPresetHash = Read-InstallerConstant 'hwPresetHash'
foreach ($name in '1C盘主文件\Program Files\HWiNFO64\HWiNFO64.INI','1C盘主文件\Program Files\HWiNFO64\YeMan\HWiNFO64.INI') {
    $presetPath = Join-Path $inputs.SystemRootSource $name
    if ((Get-FileHash -LiteralPath $presetPath -Algorithm SHA256).Hash -ine $hwPresetHash) { throw "Unexpected installer preset: $name" }
}
if (!(Test-Path -LiteralPath (Join-Path $inputs.SystemRootSource '1C盘主文件\Program Files (x86)\RivaTuner Statistics Server') -PathType Container)) {
    throw 'Missing installer RTSS input.'
}
[pscustomobject]@{status='INSTALLER_INPUTS_VERIFIED';signed=$signed;components=$components}
