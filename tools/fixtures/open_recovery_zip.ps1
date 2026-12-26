#requires -Version 7.4
using namespace System.IO
using namespace System.IO.Compression
using namespace System.Security.Cryptography
# Read-only legacy or solid-v1 reader. Callers verify their own fixed member hashes.
param([Parameter(Mandatory)][string]$ArchivePath)
$ErrorActionPreference='Stop'
function Open-RecoveryZip([string]$path) {
    if (([FileInfo]$path).Length -gt 16MB) {throw 'Recovery size limit'}
    return Read-RecoveryEnvelope ([ZipFile]::OpenRead($path))
}
function Test-RecoveryMembers([ZipArchive]$zip) {
    $names=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $remaining=96MB
    foreach ($member in $zip.Entries) {
        $name=$member.FullName.Replace('\','/')
        if ($name.StartsWith('YMCC-solid-',[StringComparison]::OrdinalIgnoreCase) -or !$names.Add($name)) {
            throw 'Ambiguous recovery archive'
        }
        if ($member.Length -lt 0 -or $member.Length -gt $remaining) {throw 'Recovery expansion limit'}
        $remaining-=$member.Length
    }
}
function Read-RecoveryEnvelope([ZipArchive]$outer) {
    $legacy=$false
    try {
        if ($outer.Entries.Count -ne 1 -or !$outer.Entries[0].FullName.StartsWith('YMCC-solid-',[StringComparison]::OrdinalIgnoreCase)) {
            Test-RecoveryMembers $outer
            $legacy=$true
            return $outer
        }
        $e=$outer.Entries[0]
        if ($e.FullName -cnotmatch '^YMCC-solid-v1-([A-F0-9]{64})-([A-F0-9]{64})\.zip\.br$' -or
            $e.Length -gt 16MB -or $e.Length -ne $e.CompressedLength) {throw 'Invalid solid envelope'}
        $expected=$Matches[1];$packedHash=$Matches[2]
        $stream=$e.Open()
        try {$actual=[Convert]::ToHexString([SHA256]::HashData($stream))} finally {$stream.Dispose()}
        if ($actual -cne $packedHash) {throw 'Solid payload changed'}
        $inner=[MemoryStream]::new()
        $br=[BrotliStream]::new($e.Open(),[CompressionMode]::Decompress)
        try {
            $buf=[byte[]]::new(65536)
            while (($read=$br.Read($buf,0,$buf.Length)) -gt 0) {
                if ($inner.Length+$read -gt 104MB) {throw 'Solid expansion limit'}
                $inner.Write($buf,0,$read)
            }
        } finally {$br.Dispose()}
        $inner.Position=0
        if ([Convert]::ToHexString([SHA256]::HashData($inner)) -cne $expected) {throw 'Solid inner ZIP mismatch'}
        $inner.Position=0
        $zip=[ZipArchive]::new($inner,'Read')
        try {Test-RecoveryMembers $zip; return $zip} catch {$zip.Dispose(); throw}
    } finally {if (!$legacy) {$outer.Dispose()}}
}


Open-RecoveryZip $ArchivePath
