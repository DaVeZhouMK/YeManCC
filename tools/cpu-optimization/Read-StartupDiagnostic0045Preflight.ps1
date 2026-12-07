#requires -Version 7.4
[CmdletBinding()]
param([ValidateSet('RDR2','TaleOfWuxia')][string]$Game = 'RDR2')
$ErrorActionPreference = 'Stop'

$package = 'G:\YeManCC-Work\Deliverables\YMCC-TestPackage-20261206-123626\YeManCC.zip'
$expectedPackage = '123AB9B22898F9F5B3F8AC12AF06C922C7398460D47D8E5DB5C9717E5851EDE0'
$expectedExe = '9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
$installed = 'C:\SOFT\YeMan'
$ymccPath = Join-Path $installed 'YeManCC\YeManCC.exe'
$gamePath = @{
    RDR2 = 'D:\Game\Red Dead Redemption 2\RDR2.exe'
    TaleOfWuxia = 'D:\Game\xkfyz\wuxia.exe'
}[$Game]

function Read-StreamHash([IO.Stream]$stream) {
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))
}

$seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$differences = [Collections.Generic.List[object]]::new()
$exactFiles = 0
$observedExe = $null
$zipStream = [IO.File]::OpenRead($package)
try {
    $zipHash = Read-StreamHash $zipStream
    if ($zipHash -cne $expectedPackage) { throw 'Frozen 0.0.45 export ZIP differs.' }
    $zipStream.Position = 0
    $zip = [IO.Compression.ZipArchive]::new($zipStream, [IO.Compression.ZipArchiveMode]::Read, $true)
    try {
        if ($zip.Entries.Count -ne 683) { throw 'Unexpected export inventory size.' }
        foreach ($entry in $zip.Entries) {
            $relative = $entry.FullName.Replace('/', '\')
            $directory = $relative.EndsWith('\')
            $parts = $relative.TrimEnd('\').Split('\')
            if ($parts.Count -lt 2 -or $parts[0] -cnotin @('YeManCC','PowerControl') -or
                @($parts | Where-Object { !$_ -or $_ -match '[\x00-\x1f:<>"|?*]|[. ]$' }).Count -or
                !$seen.Add($relative.TrimEnd('\'))) { throw "Unexpected export path: $relative" }
            if ($directory) {
                if ($entry.Length -ne 0) { throw "Directory entry has payload: $relative" }
                continue
            }
            $stream = $entry.Open()
            try { $archiveHash = Read-StreamHash $stream } finally { $stream.Dispose() }
            $file = Get-Item -LiteralPath (Join-Path $installed $relative) -Force -ErrorAction SilentlyContinue
            $diskHash = if ($file -is [IO.FileInfo]) { (Get-FileHash -LiteralPath $file.FullName).Hash }
            if ($relative -ceq 'YeManCC\YeManCC.exe') {
                if ($archiveHash -cne $expectedExe) { throw 'Unexpected export executable.' }
                $observedExe = $diskHash
            }
            if ($file -is [IO.FileInfo] -and $file.Length -eq $entry.Length -and $diskHash -ceq $archiveHash) { ++$exactFiles }
            else {
                $differences.Add([ordered]@{path=$relative; exportBytes=$entry.Length; exportSha256=$archiveHash;
                    installedBytes=if($file -is [IO.FileInfo]){$file.Length}; installedSha256=$diskHash})
            }
        }
    } finally { $zip.Dispose() }
} finally { $zipStream.Dispose() }

$session = (Get-Process -Id $PID).SessionId
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
function Observe-Process([string]$name, [string]$expectedPath) {
    $processes = @(Get-Process -Name $name -ErrorAction SilentlyContinue)
    try {
        if ($processes.Count -ne 1) { return @{count=$processes.Count; pathVerified=$false} }
        $p = $processes[0]
        $processPath = try { $p.Path } catch { $null }
        @{count=1; sameSession=($p.SessionId -eq $session); pathVerified=($processPath -ieq $expectedPath)}
    } finally { foreach ($p in $processes) { $p.Dispose() } }
}
$gameObservation = Observe-Process ([IO.Path]::GetFileNameWithoutExtension($gamePath)) $gamePath
$ymcc = Observe-Process 'YeManCC' $ymccPath
$freeBytes = [IO.DriveInfo]::new('G:\').AvailableFreeSpace
$issues = @(
    if ($observedExe -cne $expectedExe) { 'INSTALLED_EXE_MISMATCH' }
    if ($differences.Count) { 'INSTALLED_EXPORT_FILES_DIFFER' }
    if (!$elevated) { 'NOT_ELEVATED' }
    if (!$gameObservation.pathVerified -or !$gameObservation.sameSession) { '{0}_SCENE_NOT_VERIFIED' -f $Game }
    if (!$ymcc.pathVerified -or !$ymcc.sameSession) { 'INSTALLED_PROCESS_NOT_VERIFIED' }
    if ($freeBytes -lt 55GB) { 'INSUFFICIENT_G_FREE_SPACE' }
)
[ordered]@{status='READ_ONLY_PREFLIGHT'; runtimeQualified=$false; canUseExportUnchanged=(!$differences.Count);
    exportSha256=$zipHash; installedExeSha256=$observedExe; exactFiles=$exactFiles; differences=@($differences.ToArray());
    elevated=$elevated; game=$gameObservation; gameImage=$gamePath; rdr2=if($Game -eq 'RDR2'){$gameObservation};
    ymcc=$ymcc; gFreeBytes=$freeBytes; issues=$issues;
    scope='Export file entries only; extra files, live settings, process birth, and restore are not admitted by this check.'} |
    ConvertTo-Json -Depth 5
