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
  $bootRetention=[ordered]@{roots=0;entries=0;bytes=0L;limit=16;entryLimit=2048;byteLimit=112MB;blockedBy=$null}
  $browserRetention=[ordered]@{legacyRoots=0;archives=0;entries=0;bytes=0L;limit=64;entryLimit=2048;byteLimit=112MB;blockedBy=$null}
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
     if(!$link -and $parts.Count -eq 3 -and $parts[0] -eq 'Temp' -and $parts[2] -eq 'failure.zip' -and
        $parts[1] -match '^(hwinfo-boot|boot-file-ui)-[a-z0-9]{6}$'){
      if($Matches[1] -eq 'hwinfo-boot'){$bucket=$bootRetention;$familyLabel='BOOT'}
      else{$bucket=$browserRetention;$familyLabel='BROWSER'}
      if(!$regular -or $item.Length -eq 0){$bucket.blockedBy=$familyLabel+'_FAILURE_INVALID_FILE'}
      elseif($item.Length -gt 16MB){$bucket.blockedBy=$familyLabel+'_FAILURE_BYTE_LIMIT'}
     }
     if($parts[0] -eq 'Temp' -and $parts.Count -ge 2 -and $parts[1] -match '^hwinfo-boot-[a-z0-9]{6}$'){
      if($link){$bootRetention.blockedBy='BOOT_FAILURE_LINK'}
      if($parts.Count -eq 2){$bootRetention.roots++}
      else{$bootRetention.entries++}
      if($regular){$bootRetention.bytes+=$item.Length}
     }
     # Mirror checkScratchBudget in the detailed scan without opening archive contents.
     if($parts[0] -eq 'Temp' -and $parts.Count -ge 2 -and
        ($parts[1] -eq 'browser-failures' -or $parts[1] -match '^boot-file-ui-[a-z0-9]{6}$')){
      $shared=$parts[1] -eq 'browser-failures'
      if($link){$browserRetention.blockedBy='BROWSER_FAILURE_LINK'}
      if($parts.Count -eq 2){
       if(!$shared){$browserRetention.legacyRoots++}
       elseif($regular){$browserRetention.blockedBy='BROWSER_FAILURE_INVALID_FILE'}
      }else{
       $browserRetention.entries++
       if($regular){$browserRetention.bytes+=$item.Length}
       if($shared){
        if($regular -and $parts[2] -cmatch '^[A-F0-9]{64}\.zip$'){
         $browserRetention.archives++
         if($item.Length -eq 0){$browserRetention.blockedBy='BROWSER_FAILURE_INVALID_FILE'}
         elseif($item.Length -gt 16MB){$browserRetention.blockedBy='BROWSER_FAILURE_BYTE_LIMIT'}
        }
        elseif(!$link){$browserRetention.blockedBy='BROWSER_FAILURE_INVALID_FILE'}
       }
      }
     }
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
  if(!$usage.truncated){
   $bootRetention.remaining=[Math]::Max(0,$bootRetention.limit-$bootRetention.roots)
   if(!$bootRetention.blockedBy){
    if(!$bootRetention.remaining){$bootRetention.blockedBy='BOOT_FAILURE_RUN_LIMIT'}
    elseif($bootRetention.entries -gt $bootRetention.entryLimit){$bootRetention.blockedBy='BOOT_FAILURE_ENTRY_LIMIT'}
    elseif($bootRetention.bytes -gt $bootRetention.byteLimit){$bootRetention.blockedBy='BOOT_FAILURE_BYTE_LIMIT'}
   }
   $usage.bootRetention=$bootRetention
   $used=$browserRetention.legacyRoots+$browserRetention.archives
   $browserRetention.remaining=[Math]::Max(0,$browserRetention.limit-$used)
   if(!$browserRetention.blockedBy){
    if(!$browserRetention.remaining){$browserRetention.blockedBy='BROWSER_FAILURE_RUN_LIMIT'}
    elseif($browserRetention.entries -gt $browserRetention.entryLimit){$browserRetention.blockedBy='BROWSER_FAILURE_ENTRY_LIMIT'}
    elseif($browserRetention.bytes -gt $browserRetention.byteLimit){$browserRetention.blockedBy='BROWSER_FAILURE_BYTE_LIMIT'}
   }
   $usage.browserRetention=$browserRetention
  }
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
    }elseif($row.name -match '^(.+)-[0-9]{1,2}$'){
     $stem=$Matches[1]
    }elseif($row.name -match '^(.+)-[a-z]+[0-9]{1,3}$'){
     # Group numbered variants (file1, browser12) before opaque suffixes.
     $stem=$Matches[1]
    }elseif($row.name -match '^([a-z_]+)[0-9]{1,3}$'){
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

function Get-FixtureScratchProfiles {
 [ordered]@{
  'committed-delivery'=@{entries=256}
  boot=@{entries=512}
  browser=@{entries=2048}
  'monitor-report'=@{entries=2;bytes=1MB}
  'monitor-native'=@{entries=128;bytes=128MB}
  'hud-module'=@{entries=8;bytes=24MB}
  'native-scratch'=@{entries=2048;bytes=512MB}
  'standalone-output'=@{entries=4096}
  snapshot=@{entries=2;bytes=16MB}
  plan=@{entries=128;bytes=64MB}
 }
}

function Get-FixtureScratchPolicy($Policy,$Profile) {
 $result=$Policy.PSObject.Copy()
 $result.runEntries=[Math]::Min([int]$Policy.runEntries,[int]$Profile.entries)
 if($Profile.ContainsKey('bytes')){$result.runBytes=[Math]::Min([long]$Policy.runBytes,[long]$Profile.bytes)}
 $result
}

function Get-FixtureStorageStatus([switch]$Details,[switch]$CheckWriters,
 [ValidateSet('default','committed-delivery','boot','browser','monitor-native','monitor-report','hud-module','standalone-output','native-scratch','snapshot','plan')][string]$ScratchProfile='default') {
 $policy=Get-FixtureStoragePolicy
 $basePolicy=$policy
 $defaultEntries=$policy.runEntries
 $profiles=Get-FixtureScratchProfiles
 if($ScratchProfile -ne 'default'){$policy=Get-FixtureScratchPolicy $policy $profiles[$ScratchProfile]}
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
   remainingMiB=$(if(!$usage.truncated){[math]::Floor([math]::Max(0L,$policy.maxBytes-$usage.bytes)/1MB)})
   remainingEntries=[math]::Max(0,$policy.maxEntries-$usage.entries)
   requiredEntriesForRun=$requiredEntries
   requiredEntriesForStandalone=$requiredEntries+1
   smallRuns=$(if(!$usage.truncated){
    $summary=[ordered]@{}
    foreach($key in $profiles.Keys){
     $small=Get-FixtureScratchPolicy $basePolicy $profiles[$key]
     $overhead=if($key -in 'snapshot','plan'){3}else{4}
     $needed=$small.runEntries+$overhead
     $reasonSmall=if($usage.entries+$needed -gt $small.maxEntries){'TOTAL_ENTRIES'}
       elseif($usage.bytes+$small.runBytes -gt $small.maxBytes){'TOTAL_BYTES'}
       elseif($free -lt $small.minimumFreeBytes+$small.runBytes){'FREE_SPACE'}
       elseif($status.writerMutex -ne 'absent' -or $status.standaloneWriter -ne 'absent'){'BUSY'}
     if($key -eq 'boot' -and !$reasonSmall){$reasonSmall=$usage.bootRetention.blockedBy}
     if($key -eq 'browser' -and !$reasonSmall){$reasonSmall=$usage.browserRetention.blockedBy}
     $summary[$key]=[ordered]@{entryLimit=$small.runEntries;limitMiB=$small.runBytes/1MB;entryMargin=$small.maxEntries-$usage.entries-$needed;blockedBy=$reasonSmall}
    }
    $summary.boot.remainingFailureSlots=$usage.bootRetention.remaining
    $summary.browser.remainingFailureSlots=$usage.browserRetention.remaining
    $summary
   })
   standaloneScratchMargins=$(if(!$usage.truncated){
    $margins=[ordered]@{}
    foreach($key in $profiles.Keys){
     if($key -in 'snapshot','plan'){continue}
     $margins[$key]=$policy.maxEntries-$usage.entries-[Math]::Min([int]$profiles[$key].entries,[int]$defaultEntries)-4
    }
    $margins
   })
   standaloneEntryMargin=$(if(!$usage.truncated){$policy.maxEntries-$usage.entries-$requiredEntries-1})
   entryMargin=$(if(!$usage.truncated){$policy.maxEntries-$usage.entries-$requiredEntries})
  }
  # Informational only: a native dependency must not block pure JS fixtures.
  try{$status.nativeToolchain=Get-FixtureNativeToolchain}
  catch{$status.nativeToolchain=[pscustomobject]@{error=$_.Exception.Message;cleanupAllowed=$false}}
 }
 [pscustomobject]$status
}

function Assert-FixtureRunBudget([string]$Run,[switch]$SourceSnapshot,[switch]$PlanOnly) {
 $policy=Get-FixtureStoragePolicy
 if($SourceSnapshot -and $PlanOnly){throw 'FIXTURE_STORAGE_PROFILE_CONFLICT'}
 if($PlanOnly){$policy=Get-FixtureScratchPolicy $policy (Get-FixtureScratchProfiles).plan}
 if($SourceSnapshot){$policy=Get-FixtureScratchPolicy $policy (Get-FixtureScratchProfiles).snapshot}
 if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Run)) -ine (Join-Path $policy.root 'Runs') -or ![IO.Directory]::Exists($Run)){
  throw 'FIXTURE_STORAGE_INVALID_RUN'
 }
 $usage=Measure-FixtureTree $Run $policy.runEntries
 if($usage.entries+1 -gt $policy.runEntries){throw 'FIXTURE_STORAGE_RUN_ENTRIES'}
 if($usage.bytes -gt $policy.runBytes){throw 'FIXTURE_STORAGE_RUN_BYTES'}
 if([IO.DriveInfo]::new([IO.Path]::GetPathRoot($Run)).AvailableFreeSpace -lt $policy.minimumFreeBytes){throw 'FIXTURE_STORAGE_FREE_SPACE'}
}

function Invoke-FixtureStorageRun([string]$Run,[scriptblock]$Action,[switch]$SourceSnapshot,[switch]$PlanOnly) {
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
  if($SourceSnapshot -and [IO.Path]::GetFileName($Run) -notmatch '^Snapshot-[a-z0-9_-]{1,64}\z'){throw 'SNAPSHOT_RUN_NAME'}
  if($SourceSnapshot -and $PlanOnly){throw 'FIXTURE_STORAGE_PROFILE_CONFLICT'}
  $before=if($SourceSnapshot){Get-FixtureStorageStatus -ScratchProfile snapshot}
    elseif($PlanOnly){Get-FixtureStorageStatus -ScratchProfile plan}
    else{Get-FixtureStorageStatus}
  if(!$before.canReserveRun){throw ('FIXTURE_STORAGE_RESERVATION_DENIED: '+$before.blockedBy)}
  foreach($part in 'Runs','Temp','Cache'){
   $path=Join-Path $policy.root $part
   [void][IO.Directory]::CreateDirectory($path)
   Assert-FixtureDirectory $path
  }
  Assert-FixtureDirectory $Run
  $null=New-Item -ItemType Directory -Path $Run -ErrorAction Stop
  Assert-FixtureRunBudget $Run -SourceSnapshot:$SourceSnapshot -PlanOnly:$PlanOnly
  try{& $Action}
  finally{
   Assert-FixtureRunBudget $Run -SourceSnapshot:$SourceSnapshot -PlanOnly:$PlanOnly
   $after=Get-FixtureStorageStatus
   if($after.usage.entries -gt $policy.maxEntries -or $after.usage.bytes -gt $policy.maxBytes){throw 'FIXTURE_STORAGE_TOTAL_EXCEEDED'}
   if(![IO.Directory]::GetFileSystemEntries($Run).Length){[IO.Directory]::Delete($Run,$false)}
  }
 }finally{
  if($held){$mutex.ReleaseMutex()}
  $mutex.Dispose()
 }
}
