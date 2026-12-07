[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][string]$ReadOnlyShortcuts,
    [Parameter(Mandatory)][uint32]$AppId,
    [Parameter(Mandatory)][uint64]$GameId,
    [Parameter(Mandatory)][string]$Target,
    [Parameter(Mandatory)][string]$Wrapper
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$product = Join-Path $root 'native/custom-steam-library/steam_artwork_lab.cpp'
$wrapperSource = Join-Path $root 'native/custom-steam-library/steam_shortcut_process_tree.h'
$cpp = Join-Path $PSScriptRoot 'fixtures/steam_shortcut_lifetime_vdf_probe.cpp'
$out = (New-Item -ItemType Directory -Path $OutputDirectory).FullName

function Get-Definition([string]$Source, [string]$Start, [string]$End = '}') {
    $pattern = '(?ms)^' + [regex]::Escape($Start) + '.*?^' + [regex]::Escape($End) + '[\t ]*\r?$'
    $matches = [regex]::Matches($Source, $pattern)
    if ($matches.Count -ne 1) { throw "Expected one projection definition: $Start" }
    $matches[0].Value
}

$psrc = Get-Content -Raw -LiteralPath $product
$wsrc = Get-Content -Raw -LiteralPath $wrapperSource
@(
    (Get-Definition $psrc 'static std::string toUtf8('),
    (Get-Definition $psrc 'static std::wstring toWide('),
    (Get-Definition $psrc 'static std::string asciiLower('),
    (Get-Definition $psrc 'struct BinaryVdfNode {' '};'),
    (Get-Definition $psrc 'class BinaryVdfDocument {' '};'),
    (Get-Definition $psrc 'static BinaryVdfNode vdfString('),
    (Get-Definition $psrc 'static BinaryVdfNode vdfInt32('),
    (Get-Definition $psrc 'static BinaryVdfNode vdfObject('),
    (Get-Definition $psrc 'static std::optional<uint32_t> storedSteamShortcutId('),
    (Get-Definition $psrc 'struct PreparedShortcutLaunch {' '};'),
    (Get-Definition $psrc 'static void setShortcutLaunchFields('),
    (Get-Definition $psrc 'struct ScopedStagedFiles {' '};'),
    (Get-Definition $psrc 'static void writeBytesWin32('),
    (Get-Definition $psrc 'static void activateStagedFile('),
    (Get-Definition $wsrc 'inline std::wstring quote(')
) | Set-Content -LiteralPath (Join-Path $out 'production-vdf-projection.inc') -Encoding utf8NoBOM

$vc = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$command = 'call "{0}" >nul && cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /O2 /I"{1}" "{2}" /Fo"{1}\vdf-probe.obj" /Fe"{1}\vdf-probe.exe" /link shell32.lib' -f $vc,$out,$cpp
& cmd.exe /d /c $command | Tee-Object -FilePath (Join-Path $out 'build.log')
if ($LASTEXITCODE -ne 0) { throw "VDF fixture compile failed: $LASTEXITCODE" }

$before = Get-FileHash -LiteralPath $ReadOnlyShortcuts
& (Join-Path $out 'vdf-probe.exe') $ReadOnlyShortcuts $AppId $GameId $Target $Wrapper | Tee-Object -FilePath (Join-Path $out 'test.log')
$exitCode = $LASTEXITCODE
$after = Get-FileHash -LiteralPath $ReadOnlyShortcuts
if ($before.Hash -ne $after.Hash) { throw 'Shortcuts changed during read-only verification' }
[pscustomobject]@{
    at = Get-Date -Format o
    appId = $AppId
    gameId = $GameId.ToString()
    exitCode = $exitCode
    sourceBeforeSha256 = $before.Hash
    sourceAfterSha256 = $after.Hash
    productSha256 = (Get-FileHash -LiteralPath $product).Hash
    projectionSha256 = (Get-FileHash -LiteralPath (Join-Path $out 'production-vdf-projection.inc')).Hash
    wrapperSha256 = (Get-FileHash -LiteralPath $Wrapper).Hash
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'receipt.json') -Encoding utf8NoBOM
if ($exitCode -ne 0) { throw "Read-only VDF verification failed: $exitCode" }
