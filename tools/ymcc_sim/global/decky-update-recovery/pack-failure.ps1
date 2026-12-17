#requires -Version 7.4
using namespace System.IO
using namespace System.IO.Compression
using namespace System.Security.Cryptography
param([Parameter(Mandatory)][string]$Run,[switch]$Preview,[switch]$Boot,[ValidatePattern('^[a-f0-9]{64}$')][string]$FailureKey)
$ErrorActionPreference='Stop'
$root=[Path]::GetFullPath($Run)
$sim='G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim'
if (!$root.StartsWith("$sim\Temp\",[StringComparison]::OrdinalIgnoreCase) -and
    !$root.StartsWith("$sim\Runs\",[StringComparison]::OrdinalIgnoreCase)) {throw 'Outside simulator'}
for ($dir=[DirectoryInfo]$root;$dir;$dir=$dir.Parent) {
    if ($dir.Attributes -band [FileAttributes]::ReparsePoint) {throw 'Redirected path'}
}
$files=[Collections.Generic.List[FileInfo]]::new()
$pending=[Collections.Generic.Stack[DirectoryInfo]]::new()
$pending.Push([DirectoryInfo]$root)
$count=0
while ($pending.Count) {
    $folder=$pending.Pop()
    if ($folder.Attributes -band [FileAttributes]::ReparsePoint) {throw 'Redirected folder'}
    foreach ($item in $folder.EnumerateFileSystemInfos()) {
        if (++$count -gt 128 -or $item.Attributes -band [FileAttributes]::ReparsePoint -or
            $item.Name -notmatch '^[a-z0-9_][a-z0-9_.-]*$') {throw 'Unexpected member'}
        if ($Boot -and $item -is [DirectoryInfo]) {$pending.Push($item)}
        elseif ($item -is [FileInfo]) {$files.Add($item)}
        else {throw 'Unexpected directory'}
    }
}
if (!$files.Count) {throw 'Empty input'}
$bytes=0
$hashes=@{}
$memory=[MemoryStream]::new()
$zip=[ZipArchive]::new($memory,'Create',$true)
try {
    foreach($file in $files) {
        if ($file -isnot [FileInfo] -or $file.Attributes -band [FileAttributes]::ReparsePoint -or
            $file.Name -notmatch '^[a-z0-9_][a-z0-9_.-]*$') {throw 'Unexpected member'}
        $bytes+=$file.Length
        if ($bytes -gt 64MB) {throw 'Input limit'}
        $data=[File]::ReadAllBytes($file.FullName)
        if ($data.Length -ne $file.Length) {throw 'Input changed'}
        $relative=[Path]::GetRelativePath($root,$file.FullName).Replace('\','/')
        $hashes.Add($relative,[Convert]::ToHexString([SHA256]::HashData($data)))
        $entry=$zip.CreateEntry($relative)
        if($Boot -and $FailureKey){
            $entry.LastWriteTime=[DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
            $entry.Comment=$FailureKey
        }
        $s=$entry.Open()
        try {$s.Write($data)} finally {$s.Dispose()}
    }
} finally {$zip.Dispose()}
if ($memory.Length -gt 16MB) {throw 'Archive limit'}
$memory.Position=0
$zip=[ZipArchive]::new($memory,'Read',$true)
try {
    if ($zip.Entries.Count -ne $hashes.Count) {throw 'Count mismatch'}
    foreach($name in $hashes.Keys){
        $s=$zip.GetEntry($name).Open()
        try {
            if ([Convert]::ToHexString([SHA256]::HashData($s)) -ne $hashes[$name]) {throw 'Hash mismatch'}
        } finally {$s.Dispose()}
    }
} finally {$zip.Dispose()}
if ($Preview) {
    [pscustomobject]@{files=$files.Count;bytes=$bytes;zipBytes=$memory.Length}
} else {
    $buffer=$memory.ToArray()
    @{files=$hashes;sha256=[Convert]::ToHexString([SHA256]::HashData($buffer))
      archive=[Convert]::ToBase64String($buffer)} | ConvertTo-Json -Compress
}
