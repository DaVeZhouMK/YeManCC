[CmdletBinding()]
param(
    [ValidatePattern('^[1-9]\d*$')][string]$ExistingIssue,
    [string]$CaddyExecutable,
    [switch]$Reserved
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Install the x64 Visual C++ Build Tools to run this fixture.' }
$vars = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
$dir = [IO.Directory]::CreateTempSubdirectory('ymhttps-').FullName
Write-Output "Fixture artifacts: $dir"
Push-Location -LiteralPath $repo
try {
    $build = 'call "{0}" >nul && cl /nologo /std:c++20 /MT /EHsc /W4 /WX /I "deps\json" /I "deps\webview2\build\native\include" /Fo"{1}\fixture.obj" /Fe"{1}\webview-https.exe" "tools\bug-report\webview-https.fixture.cpp" "deps\webview2\build\native\x64\WebView2LoaderStatic.lib" ole32.lib user32.lib advapi32.lib version.lib shlwapi.lib' -f $vars, $dir
    & cmd.exe /d /c $build
    if ($LASTEXITCODE -ne 0) { throw "Native fixture build exited $LASTEXITCODE" }
    $fixtureArgs = @($dir)
    if ($Reserved) { $fixtureArgs += '--reserved' }
    if ($ExistingIssue) { $fixtureArgs += @('--existing-issue', $ExistingIssue) }
    if ($CaddyExecutable) { $fixtureArgs += @('--caddy', (Resolve-Path -LiteralPath $CaddyExecutable).Path) }
    & node --use-system-ca tools/bug-report/webview-https.test.mjs @fixtureArgs
    if ($LASTEXITCODE -ne 0) { throw "HTTPS fixture exited $LASTEXITCODE" }
} finally { Pop-Location }
