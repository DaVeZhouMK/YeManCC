[CmdletBinding()]
param(
    [Parameter(Mandatory,ParameterSetName='Stage')][string]$ProgramDirectory,
    [Parameter(Mandatory,ParameterSetName='Verify')][object]$Archive
)

# Identical frozen inputs for TestExport, FastRelease and FullAcceptance.
# Never fall back to the build user's Steam installation or AppData.
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'key-feedback-assets'
$header = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../native/key_feedback_audio.h'))
$names = @([regex]::Matches($header, 'L"(deck_ui_[a-z0-9_]+\.wav)"') |
    ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
$hashes = @{}
foreach ($line in [IO.File]::ReadAllLines((Join-Path $source 'SHA256SUMS'))) {
    if ($line -cnotmatch '^([a-f0-9]{64})  (deck_ui_[a-z0-9_]+\.wav)$') {
        throw "Malformed key-feedback manifest: $line"
    }
    $name = $Matches[2]
    if ($hashes.ContainsKey($name) -or $names -cnotcontains $name) {
        throw "Unexpected or duplicate key-feedback asset: $name"
    }
    $hashes[$name] = $Matches[1]
}
if ($names.Count -lt 16 -or $names.Count -ne $hashes.Count) {
    throw 'Incomplete key-feedback manifest for native cues'
}

if ($PSCmdlet.ParameterSetName -eq 'Stage') {
    $destination = Join-Path $ProgramDirectory 'sounds/key-feedback'
    [IO.Directory]::CreateDirectory($destination) | Out-Null
    foreach ($name in $names) {
        $path = Join-Path $destination $name
        [IO.File]::Copy((Join-Path $source $name), $path, $true)
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $hashes[$name]) {
            throw "Key-feedback asset hash mismatch: $name"
        }
    }
} else {
    $prefix = 'YeManCC/sounds/key-feedback/'
    $entries = @{}
    foreach ($entry in $Archive.Entries) {
        $path = $entry.FullName.Replace('\','/')
        if (!$path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or $path.EndsWith('/')) { continue }
        $name = $path.Substring($prefix.Length)
        if ($path -cne ($prefix + $name) -or $names -cnotcontains $name -or $entries.ContainsKey($name)) {
            throw "Unexpected or duplicate key-feedback ZIP entry: $path"
        }
        $entries[$name] = $entry
    }
    foreach ($name in $names) {
        $entry = $entries[$name]
        if (!$entry -or $entry.Length -lt 44 -or $entry.Length -gt 384KB) {
            throw "Missing or invalid key-feedback ZIP entry: $name"
        }
        $stream = $entry.Open()
        try { $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
        finally { $stream.Dispose() }
        if ($hash -ne $hashes[$name]) { throw "Key-feedback ZIP hash mismatch: $name" }
    }
}
Write-Output "YMCC_KEY_FEEDBACK_AUDIO: $($PSCmdlet.ParameterSetName) $($names.Count)/$($names.Count)"
