#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WorkspaceRoot,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+\z')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}\z')][string]$ExpectedCommit,
    [string]$SourceRepo = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $WorkspaceRoot 'Release/Packages'
$sourceName = "YeManCC-source-v$Version.zip"
$names = @('YeManCC.zip',$sourceName,'version.json')
$files = @(Get-ChildItem -LiteralPath $dir -Force)
if (@(Compare-Object ($names + 'SHA256SUMS.txt') @($files.Name) -CaseSensitive).Count -or
    @($files | Where-Object { $_.PSIsContainer -or $_.Length -le 0 -or $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) {
    throw 'Expected exactly four non-empty release files.'
}
$expected = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
foreach ($row in Get-Content -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')) {
    if ($row -cnotmatch '^([a-fA-F0-9]{64})  ([a-zA-Z0-9.\-]+)$') { throw 'Invalid release checksum row.' }
    $expected.Add($Matches[2],$Matches[1])
}
if ($expected.Count -ne $names.Count) { throw 'Wrong release checksum coverage.' }
foreach ($name in $names) {
    if (!$expected.ContainsKey($name) -or (Get-FileHash -LiteralPath (Join-Path $dir $name)).Hash -ine $expected[$name]) {
        throw "Release attachment digest mismatch: $name"
    }
}
$manifest = Get-Content -LiteralPath (Join-Path $dir 'version.json') -Raw | ConvertFrom-Json
$zipBytes = (Get-Item -LiteralPath (Join-Path $dir 'YeManCC.zip')).Length
if (($manifest.packageBytes -isnot [int] -and $manifest.packageBytes -isnot [long]) -or
    $manifest.packageBytes -ne $zipBytes -or $zipBytes -gt 2GB) { throw 'Invalid program ZIP byte count in release manifest.' }
if ($manifest.version -cne $Version -or $manifest.sha256 -ine $expected['YeManCC.zip'] -or
    $expected['version.json'] -ine (Get-FileHash -LiteralPath (Join-Path $WorkspaceRoot 'Release/version.json')).Hash) {
    throw 'Published manifest differs from the build or describes another ZIP.'
}
$archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $dir $sourceName))
try {
    if ($archive.Comment -cne $ExpectedCommit) { throw 'Source archive is not bound to this Git commit.' }
    foreach ($name in 'package.json','version.json') {
        $entry = $archive.GetEntry("YeManCC/$name")
        if (!$entry -or $entry.Length -gt 1MB) { throw "Missing or oversized source entry: $name" }
        $reader = [IO.StreamReader]::new($entry.Open())
        try { $versionFile = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($versionFile.version -cne $Version) { throw "Source version drift: $name" }
    }
    $members = $archive.Entries.Count
    # A ZIP comment and a regenerated checksum can both survive changed content.
    # Reproduce Git's export rules without checkout EOL conversion or recompression.
    $referencePath = Join-Path ([IO.Path]::GetTempPath()) ('ymcc-tree-' + [guid]::NewGuid().ToString('N') + '.zip')
    try {
        & git -C $SourceRepo archive --format=zip -0 --prefix=YeManCC/ "--output=$referencePath" $ExpectedCommit
        if ($LASTEXITCODE) { throw 'Cannot export the frozen Git tree for readback.' }
        $reference = [IO.Compression.ZipFile]::OpenRead($referencePath)
        try {
            $expectedEntries = [Collections.Generic.Dictionary[string,IO.Compression.ZipArchiveEntry]]::new([StringComparer]::Ordinal)
            foreach ($item in $reference.Entries) { $expectedEntries.Add($item.FullName,$item) }
            if ($members -ne $expectedEntries.Count) { throw 'Source archive member count mismatch.' }
            foreach ($item in $archive.Entries) {
                $key = $item.FullName
                $original = $expectedEntries[$key]
                if (!$original -or !$expectedEntries.Remove($key) -or $original.Length -ne $item.Length) {
                    throw "Missing, resized or duplicate source entry: $key"
                }
                if (!$item.Length) { continue }
                $stream = $original.Open()
                try { $left = [Security.Cryptography.SHA256]::HashData($stream) } finally { $stream.Dispose() }
                $stream = $item.Open()
                try { $right = [Security.Cryptography.SHA256]::HashData($stream) } finally { $stream.Dispose() }
                if (![Linq.Enumerable]::SequenceEqual[byte]($left,$right)) { throw "Source archive member hash mismatch: $key" }
            }
        } finally { $reference.Dispose() }
    } finally { [IO.File]::Delete($referencePath) }
} finally { $archive.Dispose() }
[pscustomobject]@{status='ATTACHMENTS_VERIFIED';version=$Version;commit=$ExpectedCommit;sourceMembers=$members;sha256=$expected}
