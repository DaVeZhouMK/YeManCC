#requires -Version 7.4
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

$scratch = 'G:\YeManCC-Work\Scratch'
$live = 'C:\SOFT\YeMan\PowerControl'
$required = @('yeman-settings.json', 'yeman-settings.json.bak')
$optional = @('window-state.json', 'summon.json', 'autoclose.json', 'music_player.json')
$limit = 8MB

function Assert-OrdinaryDirectory([string]$path) {
    if ((Resolve-Path -LiteralPath $path).ProviderPath -ine $path) { throw "Unexpected directory: $path" }
    for ($entry = Get-Item -LiteralPath $path -Force; $entry; $entry = $entry.Parent) {
        if ($entry -isnot [IO.DirectoryInfo] -or $entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw "Linked or invalid directory: $path"
        }
    }
}
function Read-SettingsSet {
    Assert-OrdinaryDirectory $live
    $result = [ordered]@{}
    foreach ($name in $required + $optional) {
        $path = Join-Path $live $name
        $entry = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        if (!$entry) {
            if ($name -in $required) { throw "Missing installed settings input: $name" }
            $result[$name] = $null
            continue
        }
        if ($entry -isnot [IO.FileInfo] -or $entry.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw "Unexpected settings input: $name" }
        $stream = [IO.File]::OpenRead($path)
        try {
            if ($stream.Length -le 0 -or $stream.Length -gt $limit) { throw "Settings input outside size bound: $name" }
            $bytes = [byte[]]::new($stream.Length)
            $stream.ReadExactly($bytes)
        } finally { $stream.Dispose() }
        $json = [Text.UTF8Encoding]::new($false, $true).GetString($bytes).TrimStart([char]0xfeff)
        $document = [Text.Json.JsonDocument]::Parse($json, [Text.Json.JsonDocumentOptions]::new())
        try {
            if ($document.RootElement.ValueKind -ne [Text.Json.JsonValueKind]::Object) { throw "Settings root is not an object: $name" }
        } finally { $document.Dispose() }
        $result[$name] = @{bytes=$bytes; sha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))}
    }
    $result
}

if ([IO.DriveInfo]::new('G:\').AvailableFreeSpace -lt 55GB) { throw 'Insufficient G: headroom.' }
Assert-OrdinaryDirectory $scratch
$before = Read-SettingsSet
$run = Join-Path $scratch ('cpu-0045-settings-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $run
try {
    foreach ($name in $before.Keys) {
        if ($null -eq $before[$name]) { continue }
        $dest = Join-Path $run $name
        $stream = [IO.File]::Open($dest, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try { $stream.Write($before[$name].bytes) } finally { $stream.Dispose() }
        if ((Get-FileHash -LiteralPath $dest).Hash -cne $before[$name].sha256) { throw "Private settings copy differs: $name" }
    }
    $after = Read-SettingsSet
    foreach ($name in $before.Keys) {
        if ($before[$name]?.sha256 -cne $after[$name]?.sha256) { throw "Installed settings changed during admission: $name" }
    }
    $copied = @($before.Keys | Where-Object { $null -ne $before[$_] })
    $missing = @($before.Keys | Where-Object { $null -eq $before[$_] })
} finally {
    Assert-OrdinaryDirectory $run
    if ((Split-Path -Parent $run) -ine $scratch) { throw 'Unexpected private settings directory.' }
    foreach ($name in $before.Keys) {
        $path = Join-Path $run $name
        if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
    }
    [IO.Directory]::Delete($run, $false)
    if (Test-Path -LiteralPath $run) { throw 'Private settings cache was not removed.' }
}
[ordered]@{status='SETTINGS_COPY_TEST_ONLY'; copied=$copied; absentOptional=$missing;
    liveReadbackMatched=$true; scratchRemoved=$true; runtimeQualified=$false} | ConvertTo-Json
