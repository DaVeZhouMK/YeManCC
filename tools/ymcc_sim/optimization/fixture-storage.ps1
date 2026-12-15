# Local Run.ps1 only. No discovery of old Evidence, Workspace or Build trees.
function Get-FixtureWriterMutexName { 'Global\YeManCC-Local-Simulator-Storage-v1' }

function Get-FixtureWriterPresence {
 # Observation only. Do not acquire the lock or create a new named object.
 $handle=$null
 try{
  if([Threading.Mutex]::TryOpenExisting((Get-FixtureWriterMutexName),[ref]$handle)){return 'present'}
  return 'absent'
 }catch{return 'unknown'}
 finally{if($handle){$handle.Dispose()}}
}

function Get-FixtureStandalonePresence {
 $root=(Get-FixtureStoragePolicy).root
 Assert-FixtureDirectory $root
 try{
  [void][IO.File]::GetAttributes((Join-Path $root '.monitor-writer.lock'))
  return 'present'
 }catch [IO.FileNotFoundException]{return 'absent'}
 catch [IO.DirectoryNotFoundException]{return 'absent'}
 catch{return 'unknown'}
}

function Get-FixtureStoragePolicy {
 [pscustomobject]@{
  root='G:\YeManCC-Work\Testing\YMCC\Evidence\Build\Sim'
  maxBytes=8GB; maxEntries=40000; runBytes=2GB; runEntries=10000
  minimumFreeBytes=20GB; sampleMs=1500
 }
}

function Assert-FixtureDirectory([string]$Path) {
 for($dir=[IO.Path]::GetFullPath($Path); $dir; $dir=[IO.Path]::GetDirectoryName($dir)){
  try{$attributes=[IO.File]::GetAttributes($dir)}
  catch [IO.FileNotFoundException]{continue}
  catch [IO.DirectoryNotFoundException]{continue}
  if(($attributes -band [IO.FileAttributes]::ReparsePoint) -or -not ($attributes -band [IO.FileAttributes]::Directory)){
   throw "FIXTURE_STORAGE_UNSAFE_DIRECTORY: $dir"
  }
 }
}

function Measure-FixtureTree([string]$Path,[int]$MaxEntries,[switch]$Details) {
 Assert-FixtureDirectory $Path
 $pending=[Collections.Generic.Stack[IO.DirectoryInfo]]::new()
 if([IO.Directory]::Exists($Path)){$pending.Push([IO.DirectoryInfo]::new($Path))}
 $size=0L; $entries=0; $files=0; $links=0
 if($Details){
  $areas=[ordered]@{}
  foreach($name in 'Runs','Cache','Temp','Other'){$areas[$name]=[pscustomobject]@{bytes=0L;entries=0;files=0}}
  # Fixed buckets only: no content reads, per-file list or deletion decisions.
  $types=[ordered]@{}
  $extensions=@{
   Objects='obj o'; Programs='exe dll'; Symbols='pdb ilk idb'
   Sources='c cpp h hpp ts vue'; Scripts='js mjs cjs'
   Reports='json jsonl ndjson'; Logs='log txt'; Media='png jpg jpeg gif webp mp4 webm'
   Archives='zip 7z gz tar'
  }
  $byExtension=@{}
  foreach($name in 'Objects','Programs','Symbols','Sources','Scripts','Reports','Logs','Media','Archives','Other'){
   $types[$name]=[pscustomobject]@{bytes=0L;files=0;tempBytes=0L;runBytes=0L}
   if($extensions[$name]){
    foreach($ext in $extensions[$name].Split(' ')){$byExtension['.'+$ext]=$types[$name]}
   }
  }
  $directories=@{Runs=@{};Temp=@{}}
  $profileOwners=@{}
  $shaderCache=[ordered]@{roots=0;entries=0;files=0;bytes=0L}
  $profiles=[ordered]@{roots=0;entries=0;bytes=0L}
  $tempNames=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::OrdinalIgnoreCase)
  $largest=[Collections.Generic.List[object]]::new(6)
 }
 while($pending.Count){
  $dir=$pending.Pop()
  try{
   # GetAttributes reports FileNotFound for a queued directory removed by its owner.
   try{$attributes=[IO.File]::GetAttributes($dir.FullName)}
   catch [IO.FileNotFoundException]{
    if($dir.FullName -eq $Path){throw}
    continue
   }
   if($attributes -band [IO.FileAttributes]::ReparsePoint){throw 'FIXTURE_STORAGE_DIRECTORY_CHANGED'}
   foreach($item in $dir.EnumerateFileSystemInfos()){
    $entries++
    if($entries -gt $MaxEntries){break}
    $link=($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
    $regular=!$link -and $item -is [IO.FileInfo]
    if($Details){
     $relative=[IO.Path]::GetRelativePath($Path,$item.FullName)
     $parts=$relative -split '[\\/]',3
     if(!$link -and $parts.Count -eq 3 -and $parts[0] -eq 'Temp' -and
        $parts[1] -match '^boot-browser-[a-z0-9]{6}$' -and
        $parts[2] -match '^playwright_chromiumdev_profile-[a-z0-9]{6}[\\/](?:Gr)?ShaderCache(?:[\\/](index|data_[0-3]))?$'){
      if($regular -and $Matches[1]){
       $shaderCache.files++
       $shaderCache.entries++
       $shaderCache.bytes+=$item.Length
      }elseif(!$Matches[1] -and $item -is [IO.DirectoryInfo]){
       $shaderCache.roots++
       $shaderCache.entries++
      }
     }
     $area=$areas[$parts[0]]
     if(!$area){$area=$areas.Other}
     $area.entries++
     if($regular){
      $area.bytes+=$item.Length;$area.files++
      $type=$byExtension[$item.Extension]
      if(!$type){$type=$types.Other}
      $type.bytes+=$item.Length;$type.files++
      if($parts[0] -eq 'Temp'){
       $type.tempBytes+=$item.Length
       if(!$tempNames.ContainsKey($item.Name)){
        $tempNames[$item.Name]=[pscustomobject]@{name=$item.Name;bytes=0L;files=0}
       }
       $group=$tempNames[$item.Name]
       $group.bytes+=$item.Length;$group.files++
      }
      elseif($parts[0] -eq 'Runs'){$type.runBytes+=$item.Length}
      # Keep at most five paths, even if the scan hits the entry cap.
      $index=$largest.Count
      while($index -gt 0){
       $prev=$largest[$index-1]
       if($prev.bytes -gt $item.Length -or ($prev.bytes -eq $item.Length -and $prev.path -le $relative)){break}
       $index--
      }
      if($index -lt 5){
       $largest.Insert($index,[pscustomobject]@{path=$relative;bytes=$item.Length})
       if($largest.Count -gt 5){$largest.RemoveAt(5)}
      }
     }
     if($parts.Count -ge 2 -and $directories.ContainsKey($parts[0])){
      $bucket=$directories[$parts[0]]
      $name=$parts[1]
      if($parts.Count -eq 2 -and !$link -and $item -is [IO.DirectoryInfo]){
       $bucket[$name]=[pscustomobject]@{name=$name;bytes=0L;entries=0;files=0}
      }
      $row=$bucket[$name]
      if($row){
       $row.entries++
       if($regular){$row.bytes+=$item.Length;$row.files++}
       # Count the outermost WebView2 data tree once, never a sibling report.
       if($parts.Count -eq 3 -and $parts[2] -match '(?:^|[\\/])EBWebView([\\/]|$)' -and
          ($Matches[1] -or (!$link -and $item -is [IO.DirectoryInfo]))){
        $owner=$parts[0]+'/'+$name
        if(!$profileOwners.ContainsKey($owner)){
         $profileOwners[$owner]=[pscustomobject]@{path=$owner;roots=0;entries=0;bytes=0L}
        }
        $profile=$profileOwners[$owner]
        $profiles.entries++;$profile.entries++
        if(!$Matches[1]){$profiles.roots++;$profile.roots++}
        if($regular){$profiles.bytes+=$item.Length;$profile.bytes+=$item.Length}
       }
      }
     }
    }
    # A live adapter may own a temporary junction. Never traverse its target.
    if($link){$links++;continue}
    if($item -is [IO.DirectoryInfo]){$pending.Push($item)}
    else{$size+=$item.Length;$files++}
   }
  }catch [IO.DirectoryNotFoundException]{
   # A scratch leaf may have been returned between enumeration and inspection.
   if($dir.FullName -eq $Path){throw}
  }
  if($entries -gt $MaxEntries){break}
 }
 $usage=[ordered]@{bytes=$size;entries=$entries;files=$files;skippedLinks=$links;truncated=($entries -gt $MaxEntries)}
 if($Details){
  $usage.byArea=$areas
  $profiles.topOwners=@($profileOwners.Values | Sort-Object -Property @{Expression='entries';Descending=$true},path -Top 5)
  $usage.webViewProfiles=$profiles
  $usage.browserShaderCache=$shaderCache
  $usage.byType=$types
  $usage.largestFiles=$largest.ToArray()
  $usage.runCount=$directories.Runs.Count
  $usage.largestRuns=@($directories.Runs.Values | Sort-Object -Property @{Expression='bytes';Descending=$true},name -Top 5)
  $usage.mostEntriesRuns=@($directories.Runs.Values | Sort-Object -Property @{Expression='entries';Descending=$true},name -Top 5)
  $usage.tempDirectoryCount=$directories.Temp.Count
  # Name-based hints only. Reuse the bounded scan, never infer cleanup rights.
  $families=@{}
  foreach($zone in 'Runs','Temp'){
   foreach($row in $directories[$zone].Values){
    if($zone -eq 'Runs' -and $row.name -match '^([a-z][a-z0-9_]*-[0-9]{8})-[a-z][a-z0-9_-]*$'){
     $stem=$Matches[1]
    }else{
     $stem=$row.name -replace '-(?:[0-9]{6,8}-[0-9]{6}-[0-9]{3}|[0-9]{6}-[0-9]{3}|[a-z0-9]{6,8})$',''
    }
    $key="$zone/$stem"
    if(!$families.ContainsKey($key)){
     $families[$key]=[pscustomobject]@{prefix=$key;directories=0;entries=0;files=0;bytes=0L}
    }
    $family=$families[$key]
    $family.directories++
    $family.entries+=$row.entries
    $family.files+=$row.files
    $family.bytes+=$row.bytes
   }
  }
  $repeated=@($families.Values | Where-Object directories -gt 1)
  $usage.mostEntriesRepeatedPrefixes=@($repeated | Sort-Object -Property @{Expression='entries';Descending=$true},prefix -Top 5)
  $usage.largestRepeatedPrefixes=@($repeated | Sort-Object -Property @{Expression='bytes';Descending=$true},prefix -Top 5)
  $usage.mostRepeatedPrefixes=@($repeated | Sort-Object -Property @{Expression='directories';Descending=$true},prefix -Top 5)
  $usage.repeatedTempNames=@($tempNames.Values | Where-Object files -gt 1 | Sort-Object -Property @{Expression='bytes';Descending=$true},name -Top 5)
  $usage.largestTemp=@($directories.Temp.Values | Sort-Object -Property @{Expression='bytes';Descending=$true},name -Top 5)
  $usage.mostEntriesTemp=@($directories.Temp.Values | Sort-Object -Property @{Expression='entries';Descending=$true},name -Top 5)
 }
 [pscustomobject]$usage
}

function Get-FixtureNativeToolchain([string]$WorkspaceRoot='G:\YeManCC-Work') {
 $base=[IO.Path]::GetFullPath($WorkspaceRoot)
 if($base -ine 'G:\YeManCC-Work' -and !$base.StartsWith('G:\YeManCC-Work\',[StringComparison]::OrdinalIgnoreCase)){
  throw 'FIXTURE_TOOLCHAIN_OUTSIDE_WORKSPACE'
 }
 $preferred=Join-Path $base 'Environment\Toolchains\SleepSdk6'
 $legacy=Join-Path $base 'Temp\SleepSdk6'
 Assert-FixtureDirectory $preferred
 $old=![IO.Directory]::Exists($preferred)
 $selected=if($old){$legacy}else{$preferred}
 Assert-FixtureDirectory $selected
 $missing=@(foreach($part in 'vc\bin\Hostx64\x64\cl.exe','vc\bin\Hostx64\x64\link.exe','sdk\Include\10.0.26100.0\um\Windows.h','sdk\Lib\10.0.26100.0\um\x64\kernel32.lib'){
  $file=Join-Path $selected $part
  Assert-FixtureDirectory ([IO.Path]::GetDirectoryName($file))
  if(![IO.File]::Exists($file) -or ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint)){$part}
 })
 [pscustomobject]@{preferred=$preferred;selected=$selected;usesLegacyLocation=$old;missingOrRedirected=$missing;probe='path-only';cleanupAllowed=$false}
}

function Get-FixtureScratchParent {
 $root=(Get-FixtureStoragePolicy).root
 if($env:YMCC_SIM_MANAGED_RUN){
  $run=[IO.Path]::GetFullPath($env:YMCC_SIM_MANAGED_RUN)
  if([IO.Path]::GetDirectoryName($run) -ine (Join-Path $root 'Runs') -or ![IO.Directory]::Exists($run)){
   throw 'FIXTURE_STORAGE_INVALID_RUN'
  }
  Assert-FixtureDirectory $run
  return $run
 }
 $temp=Join-Path $root 'Temp'
 Assert-FixtureDirectory $temp
 [void][IO.Directory]::CreateDirectory($temp)
 Assert-FixtureDirectory $temp
 return $temp
}

function Get-FixtureStorageStatus([switch]$Details,[switch]$CheckWriters) {
 $policy=Get-FixtureStoragePolicy
 foreach($part in 'Runs','Temp','Cache'){Assert-FixtureDirectory (Join-Path $policy.root $part)}
 $usage=Measure-FixtureTree $policy.root $policy.maxEntries -Details:$Details
 $free=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($policy.root)).AvailableFreeSpace
 $requiredEntries=$policy.runEntries+3
 $reason=if($usage.entries+$requiredEntries -gt $policy.maxEntries){'TOTAL_ENTRIES'}
  elseif($usage.bytes+$policy.runBytes -gt $policy.maxBytes){'TOTAL_BYTES'}
  elseif($free -lt $policy.minimumFreeBytes+$policy.runBytes){'FREE_SPACE'}
 $status=[ordered]@{policy=$policy;usage=$usage;availableBytes=$free;canReserveRun=(!$reason);blockedBy=$reason}
 if($Details -or $CheckWriters){
  $status.writerMutex=Get-FixtureWriterPresence
  $status.standaloneWriter=Get-FixtureStandalonePresence
  $status.canStartWriter=$status.canReserveRun -and $status.writerMutex -eq 'absent' -and $status.standaloneWriter -eq 'absent'
 }
 if($Details){
  # Standalone launchers create their lock file before checking capacity again.
  $status.canStartStandaloneWriter=$status.canStartWriter -and !$usage.truncated -and ($usage.entries+$requiredEntries+1 -le $policy.maxEntries)
  $status.capacity=[ordered]@{
   usedMiB=[math]::Round($usage.bytes/1MB,2)
   limitMiB=$policy.maxBytes/1MB
   runLimitMiB=$policy.runBytes/1MB
   driveFreeGiB=[math]::Round($free/1GB,2)
   reserveGiB=$policy.minimumFreeBytes/1GB
   # Truncated usage is only a lower bound. Do not report fictitious headroom.
   remainingMiB=if(!$usage.truncated){[math]::Floor([math]::Max(0L,$policy.maxBytes-$usage.bytes)/1MB)}
   remainingEntries=[math]::Max(0,$policy.maxEntries-$usage.entries)
   requiredEntriesForRun=$requiredEntries
   requiredEntriesForStandalone=$requiredEntries+1
   standaloneEntryMargin=if(!$usage.truncated){$policy.maxEntries-$usage.entries-$requiredEntries-1}
   entryMargin=if(!$usage.truncated){$policy.maxEntries-$usage.entries-$requiredEntries}
  }
  # Informational only: a native dependency must not block pure JS fixtures.
  try{$status.nativeToolchain=Get-FixtureNativeToolchain}
  catch{$status.nativeToolchain=[pscustomobject]@{error=$_.Exception.Message;cleanupAllowed=$false}}
 }
 [pscustomobject]$status
}

function Assert-FixtureRunBudget([string]$Run) {
 $policy=Get-FixtureStoragePolicy
 if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Run)) -ine (Join-Path $policy.root 'Runs') -or ![IO.Directory]::Exists($Run)){
  throw 'FIXTURE_STORAGE_INVALID_RUN'
 }
 $usage=Measure-FixtureTree $Run $policy.runEntries
 if($usage.entries+1 -gt $policy.runEntries){throw 'FIXTURE_STORAGE_RUN_ENTRIES'}
 if($usage.bytes -gt $policy.runBytes){throw 'FIXTURE_STORAGE_RUN_BYTES'}
 if([IO.DriveInfo]::new([IO.Path]::GetPathRoot($Run)).AvailableFreeSpace -lt $policy.minimumFreeBytes){throw 'FIXTURE_STORAGE_FREE_SPACE'}
}

function Invoke-FixtureStorageRun([string]$Run,[scriptblock]$Action) {
 $policy=Get-FixtureStoragePolicy
 $runs=Join-Path $policy.root 'Runs'
 if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Run)) -ine $runs){throw 'FIXTURE_STORAGE_INVALID_RUN'}
 # A kernel mutex has no stale on-disk lock after a crash or manual cleanup.
 $mutex=[Threading.Mutex]::new($false,(Get-FixtureWriterMutexName))
 $held=$false
 try{
  try{$held=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true}
  if(!$held){throw 'FIXTURE_STORAGE_BUSY'}
  # Both paths claim their own writer slot before checking the other one.
  if((Get-FixtureStandalonePresence) -ne 'absent'){throw 'FIXTURE_STORAGE_BUSY: standalone monitor writer'}
  $before=Get-FixtureStorageStatus
  if(!$before.canReserveRun){throw ('FIXTURE_STORAGE_RESERVATION_DENIED: '+$before.blockedBy)}
  foreach($part in 'Runs','Temp','Cache'){
   $path=Join-Path $policy.root $part
   [void][IO.Directory]::CreateDirectory($path)
   Assert-FixtureDirectory $path
  }
  Assert-FixtureDirectory $Run
  $null=New-Item -ItemType Directory -Path $Run -ErrorAction Stop
  Assert-FixtureRunBudget $Run
  try{& $Action}
  finally{
   Assert-FixtureRunBudget $Run
   $after=Get-FixtureStorageStatus
   if($after.usage.entries -gt $policy.maxEntries -or $after.usage.bytes -gt $policy.maxBytes){throw 'FIXTURE_STORAGE_TOTAL_EXCEEDED'}
   if(![IO.Directory]::GetFileSystemEntries($Run).Length){[IO.Directory]::Delete($Run,$false)}
  }
 }finally{
  if($held){$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
