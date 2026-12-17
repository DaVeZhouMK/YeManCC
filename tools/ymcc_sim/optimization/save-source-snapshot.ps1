#requires -Version 7.4
# Archive only the current mainline inputs, never run scripts from an old snapshot.
param(
 [Parameter(Mandatory)][string]$RunName,
 [Parameter(Mandatory)][string[]]$RelativePath
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixture-storage.ps1')
$policy=Get-FixtureStoragePolicy
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
if($repo -ine 'G:\YeManCC-Work\Mainline\YeManCC-source\YeManCC'){throw 'SNAPSHOT_MAINLINE_REQUIRED'}
if($RunName -notmatch '^Snapshot-[a-z0-9_-]{1,64}\z'){throw 'SNAPSHOT_RUN_NAME'}
if($RelativePath.Count -gt 2048 -or !$RelativePath.Count){throw 'SNAPSHOT_INPUT_COUNT'}
$names=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach($raw in $RelativePath){
 $name=$raw.Replace('\','/')
 if($name -notmatch '^(native|deps|capabilities)/([a-z0-9_-][a-z0-9_.-]*/)*[a-z0-9_-][a-z0-9_.-]*\.(h|hpp|cpp|inc|c|inl|json|rc|idl)\z' -or
    $name -match '\./|/(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|/)' -or !$names.Add($name)){throw "SNAPSHOT_INPUT_PATH: $name"}
}
$run=Join-Path (Join-Path $policy.root 'Runs') $RunName
Invoke-FixtureStorageRun $run -SourceSnapshot -Action {
 # ZIP timestamps must not make identical source sets look different.
 $stamp=[DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
 $buffer=[IO.MemoryStream]::new()
 try{
  $zip=[IO.Compression.ZipArchive]::new($buffer,'Create',$true)
  $pins=[ordered]@{}
  $total=0L
  try{
   # Use the on-disk spelling for both ZIP members and manifest paths.
   Assert-FixtureDirectory $repo
   $directories=@{''=[IO.DirectoryInfo]::new($repo)}
   $orderedNames=[string[]]@(foreach($requested in $names){
    $parts=$requested.Split('/')
    $parent=''
    foreach($part in $parts[0..($parts.Length-2)]){
     $key=$parent+'/'+$part
     if(!$directories.ContainsKey($key)){
      $matchesOnDisk=$directories[$parent].GetDirectories($part)
      if($matchesOnDisk.Length -ne 1 -or $matchesOnDisk[0].Name -ine $part){throw "SNAPSHOT_INPUT_PATH: $requested"}
      Assert-FixtureDirectory $matchesOnDisk[0].FullName
      $directories[$key]=$matchesOnDisk[0]
     }
     $parent=$key
    }
    $files=$directories[$parent].GetFiles($parts[-1])
    if($files.Length -ne 1 -or $files[0].Name -ine $parts[-1]){throw "SNAPSHOT_INPUT_PATH: $requested"}
    [IO.Path]::GetRelativePath($repo,$files[0].FullName).Replace('\','/')
   })
   [Array]::Sort($orderedNames,[StringComparer]::Ordinal)
   foreach($name in $orderedNames){
    $file=Join-Path $repo $name
    Assert-FixtureDirectory ([IO.Path]::GetDirectoryName($file))
    if([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint){throw "SNAPSHOT_LINK: $name"}
    $inputFile=[IO.File]::OpenRead($file)
    try{
     $total+=$inputFile.Length
     if($inputFile.Length -gt 16MB -or $total -gt 128MB){throw 'SNAPSHOT_INPUT_LIMIT'}
     $pins[$name]=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($inputFile))
     $inputFile.Position=0
     $member=$zip.CreateEntry($name)
     $member.LastWriteTime=$stamp
     $entry=$member.Open()
     try{$inputFile.CopyTo($entry)}finally{$entry.Dispose()}
    }finally{$inputFile.Dispose()}
   }
   $rows=foreach($name in $pins.Keys){[ordered]@{path=$name;sha256=$pins[$name]}}
   $manifest=[Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject @($rows) -Compress))
   $member=$zip.CreateEntry('inputs.json')
   $member.LastWriteTime=$stamp
   $entry=$member.Open()
   try{$entry.Write($manifest)}finally{$entry.Dispose()}
  }finally{$zip.Dispose()}
  if($buffer.Length -gt 16MB){throw 'SNAPSHOT_ARCHIVE_LIMIT'}
  $buffer.Position=0
  $verify=[IO.Compression.ZipArchive]::new($buffer,'Read',$true)
  try{
   if($verify.Entries.Count -ne $pins.Count+1){throw 'SNAPSHOT_COUNT_CHANGED'}
   foreach($name in $pins.Keys){
    $entry=$verify.GetEntry($name).Open()
    try{$digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($entry))}finally{$entry.Dispose()}
    if($digest -ne $pins[$name] -or (Get-FileHash -LiteralPath (Join-Path $repo $name)).Hash -ne $digest){
     throw "SNAPSHOT_INPUT_CHANGED: $name"
    }
   }
  }finally{$verify.Dispose()}
  Assert-FixtureDirectory $run
  $buffer.Position=0
  $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($buffer))
  $summary=[ordered]@{sha256=$hash;files=$pins.Count;sourceBytes=$total;archiveBytes=$buffer.Length}
  $runs=[IO.DirectoryInfo]::new([IO.Path]::GetDirectoryName($run))
  foreach($prior in $runs.EnumerateDirectories('Snapshot-*')){
   if($prior.Attributes -band [IO.FileAttributes]::ReparsePoint){continue}
   $candidate=[IO.FileInfo]::new((Join-Path $prior.FullName 'sources.zip'))
   if(!$candidate.Exists -or $candidate.Length -ne $buffer.Length -or
      ($candidate.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
   Assert-FixtureDirectory $prior.FullName
   if((Get-FileHash -LiteralPath $candidate.FullName).Hash -eq $hash){
    $summary.archive=$candidate.FullName
    $summary.reused=$true
    return [pscustomobject]$summary
   }
  }
  $dest=Join-Path $run 'sources.zip'
  $stage=Join-Path $run 'sources.zip.partial'
  $runBirth=[IO.Directory]::GetCreationTimeUtc($run)
  $stream=[IO.File]::Open($stage,'CreateNew','ReadWrite','None')
  $stageBirth=$null
  $published=$false
  try{
   try{
    $stageBirth=[IO.File]::GetCreationTimeUtc($stream.SafeFileHandle)
    $buffer.Position=0
    $buffer.CopyTo($stream)
    $stream.Flush($true)
    $stream.Position=0
    if($hash -ne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream))){throw 'SNAPSHOT_WRITE_CHANGED'}
   }finally{$stream.Dispose()}
   Assert-FixtureDirectory $run
   $current=[IO.FileInfo]::new($stage)
   if([IO.Directory]::GetCreationTimeUtc($run) -ne $runBirth -or
      ($current.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      $current.CreationTimeUtc -ne $stageBirth -or $current.Length -ne $buffer.Length -or
      (Get-FileHash -LiteralPath $stage).Hash -ne $hash){throw 'SNAPSHOT_STAGE_CHANGED'}
   [IO.File]::Move($stage,$dest,$false)
   $published=$true
  }finally{
   if(!$published -and $null -ne $stageBirth){
    Assert-FixtureDirectory $run
    $left=[IO.FileInfo]::new($stage)
    if($left.Exists -and !($left.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
       [IO.Directory]::GetCreationTimeUtc($run) -eq $runBirth -and $left.CreationTimeUtc -eq $stageBirth -and
       $left.Length -le $buffer.Length){
     # A failed write may have reached only a prefix of this archive.
     $prefix=[IO.MemoryStream]::new($buffer.GetBuffer(),0,[int]$left.Length,$false)
     try{$expected=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($prefix))}
     finally{$prefix.Dispose()}
     if((Get-FileHash -LiteralPath $stage).Hash -eq $expected){[IO.File]::Delete($stage)}
    }
   }
  }
  $summary.archive=$dest
  $summary.reused=$false
  [pscustomobject]$summary
 }finally{$buffer.Dispose()}
}
