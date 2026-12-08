[CmdletBinding()]
param(
 [ValidateSet('Preflight','Capture')][string]$Mode='Preflight',
 [ValidateRange(0,2147483647)][int]$TargetProcessId=0,
 [ValidateSet('YeManCC.exe','YeManInputHost.exe')][string]$TargetImageName='YeManCC.exe',
 [switch]$FullDuration,
 [switch]$PeakSweep,
 [object]$MouseSampleReader,
 [ValidateRange(0.01,100)][double]$TriggerPercent=0.30,
 [ValidateRange(10,600)][int]$MaximumSeconds=360,
 [ValidateRange(1,10)][int]$TailSeconds=1,
 [switch]$FileMode,
 [ValidateSet('Samples','Scheduling','Rog','FileIO')][string]$ProfileMode='Samples',
 [ValidateRange(0,600)][int]$WarmupSeconds=0,
 [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$ExpectedIdentityPath,
 [string]$ExpectedBirthFileTime='',
 [string]$ExpectedImagePath='',
 [ValidateRange(0,2147483647)][int]$ExpectedForegroundProcessId=0,
 [string]$ExpectedForegroundBirthFileTime='',
 [string]$AlternatingForegroundPlan='',
 [Parameter(Mandatory=$true)][ValidateNotNullOrEmpty()][string]$EvidenceRoot,
 [string]$OutputRoot='',
 [ValidateRange(1,65536)][int]$MinimumFreeGiB=3
)
$ErrorActionPreference='Stop'
if($MouseSampleReader){
 if(!$PeakSweep -or $Mode -ne 'Capture' -or $ProfileMode -eq 'FileIO' -or
   $MouseSampleReader.GetType().FullName -cne 'StockMouseSampleProbe+HeldReader' -or
   $MouseSampleReader.Pid -ne $TargetProcessId -or [string]$MouseSampleReader.Birth -cne $ExpectedBirthFileTime){
   throw 'Mouse sample exposure requires a held reader for this scheduling target'
 }
 . (Join-Path $PSScriptRoot 'MouseSampleExposure.ps1')
}
if($ExpectedForegroundProcessId -and ((!$PeakSweep -and (-not $FullDuration -or $FileMode -or $ProfileMode -ne 'Samples')) -or $MaximumSeconds -gt 30 -or $ExpectedForegroundBirthFileTime -notmatch '^[1-9][0-9]{0,18}$')){
 throw 'Foreground qualification requires a birth FILETIME and either PeakSweep or FullDuration Samples memory, at most 30 seconds.'
}
if(!$ExpectedForegroundProcessId -and $ExpectedForegroundBirthFileTime){throw 'Foreground birth requires a foreground PID.'}
if($PeakSweep){
 if(!$PSBoundParameters.ContainsKey('MaximumSeconds')){$MaximumSeconds=20}
 if($MaximumSeconds -gt 60){throw 'PeakSweep recording is limited to 60 seconds.'}
 if($ProfileMode -ne 'FileIO'){$ProfileMode='Scheduling'}
 $FileMode=$true
}
$focusPlan=$null;$focusSchedule=@()
if($AlternatingForegroundPlan){
 if(!$PeakSweep -or $ProfileMode -ne 'Scheduling' -or $Mode -ne 'Capture' -or $ExpectedForegroundProcessId -or $MouseSampleReader){throw 'Alternating foreground requires a separate Scheduling PeakSweep capture.'}
 $planFile=Get-Item -LiteralPath $AlternatingForegroundPlan
 if($planFile -isnot [IO.FileInfo] -or $planFile.Length -gt 65536){throw 'Invalid alternating foreground plan file.'}
 $focusPlan=Get-Content -LiteralPath $planFile.FullName -Raw | ConvertFrom-Json
 foreach($role in 'game','desktop'){
  $target=$focusPlan.$role
  if(($target.pid -isnot [long] -and $target.pid -isnot [int]) -or $target.pid -le 0 -or $target.pid -gt [int]::MaxValue -or
     $target.birth -isnot [string] -or $target.birth -cnotmatch '^[1-9][0-9]{0,18}$' -or
     $target.hwnd -isnot [string] -or $target.hwnd -cnotmatch '^[1-9][0-9]{0,18}$'){throw "Invalid alternating $role identity."}
 }
 if($focusPlan.game.pid -eq $focusPlan.desktop.pid -or $focusPlan.game.hwnd -ceq $focusPlan.desktop.hwnd){throw 'Alternating foreground targets must be distinct.'}
 . (Join-Path $PSScriptRoot 'AlternatingFocusSchedule.ps1')
 $focusSchedule=@(Get-AlternatingFocusSchedule $focusPlan ($MaximumSeconds * 1000))
}
if($ProfileMode -eq 'FileIO' -and -not $FileMode){throw 'FileIO diagnosis requires explicit -FileMode; memory history is not used for this high-volume profile.'}
function Get-NormalizedDirectoryPath([string]$path) {
 $full=[IO.Path]::GetFullPath($path)
 if($full.Length -gt [IO.Path]::GetPathRoot($full).Length){return $full.TrimEnd([char[]]'\/')}
 return $full
}
$taskEvidenceRoot=Get-NormalizedDirectoryPath $EvidenceRoot
if(-not [IO.Directory]::Exists($taskEvidenceRoot)){throw 'EvidenceRoot must be an existing development evidence directory.'}
$taskOutputRoot=if($OutputRoot){Get-NormalizedDirectoryPath $OutputRoot}else{Join-Path $taskEvidenceRoot 'StackCapture'}
$taskEvidencePrefix=$taskEvidenceRoot.TrimEnd([char[]]'\/')+[IO.Path]::DirectorySeparatorChar
if($taskOutputRoot -ine $taskEvidenceRoot -and -not $taskOutputRoot.StartsWith($taskEvidencePrefix,[StringComparison]::OrdinalIgnoreCase)){throw 'OutputRoot must stay within the explicit EvidenceRoot.'}
$taskVolume=$null
function Assert-OutputFreeSpace {
 $existing=Get-Item -LiteralPath $taskEvidenceRoot -Force
 for($item=$existing;$item;$item=$item.Parent){
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Capture evidence ancestor is a reparse point: $($item.FullName)"}
 }
 $path=$taskOutputRoot
 while($path -ine $taskEvidenceRoot){
  $item=Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if($item -and ($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))){throw "Unsafe capture output path: $path"}
  $path=[IO.Path]::GetDirectoryName($path)
 }
 if(-not $taskVolume.IsReady -or $taskVolume.AvailableFreeSpace -lt ([long]$MinimumFreeGiB * 1GB)){
  throw "Capture output needs $MinimumFreeGiB GiB free on $($taskVolume.Name); no recording started."
 }
}
if($Mode -eq 'Capture'){
 $taskVolume=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($taskOutputRoot))
 Assert-OutputFreeSpace
}
function Test-CaptureDiskPressure($volume,[long]$minimumBytes){
 try { return (-not $volume.IsReady -or $volume.AvailableFreeSpace -lt $minimumBytes) }
 catch { return $true }
}
function Assert-CaptureDiskSpace {
 $now=$taskClock.ElapsedMilliseconds
 if($now -lt $taskDisk.nextCheckMs){return}
 $taskDisk.nextCheckMs=$now+1000
 if(Test-CaptureDiskPressure $taskVolume ([long]$MinimumFreeGiB * 1GB)){
  $taskDisk.cancel=$true
  throw "Capture output dropped below $MinimumFreeGiB GiB free or became unavailable; cancelling only $taskInstance."
 }
}
function Wait-CaptureMilliseconds([long]$duration,[Collections.Generic.List[object]]$foregroundSamples){
 $deadline=$taskClock.ElapsedMilliseconds+$duration
 do {
  Assert-CaptureDiskSpace
  if($null -ne $foregroundSamples){$foregroundSamples.Add((Assert-SweepForeground))}
  $remaining=$deadline-$taskClock.ElapsedMilliseconds
  if($null -ne $taskTrajectorySamples){
   if($null -ne $taskFocusControl){Update-ControlledFocus}
   else{$taskTrajectorySamples.Add((Read-TrajectorySample))}
  }
  $step=if($null -ne $taskTrajectorySamples){100}else{250}
  if($remaining -gt 0){Start-Sleep -Milliseconds ([int][Math]::Min($remaining,$step))}
 }while($remaining -gt 0)
}
function Get-CaptureFinishArguments([string]$instance,[string]$trace,[bool]$cancel){
 if($cancel){return '-cancel','-instancename',$instance}
 return '-stop',$trace,'YMCC native idle CPU peak; inspect PID birth and TRIGGER.json','-instancename',$instance
}
function Clear-CaptureScratch([string]$runPath){
 $run=Get-Item -LiteralPath $runPath -Force
 $scratch=Get-Item -LiteralPath (Join-Path $run.FullName 'WprScratch') -Force -ErrorAction SilentlyContinue
 if(!$scratch){return}
 for($item=$scratch;$item;$item=$item.Parent){
  if($item -isnot [IO.DirectoryInfo] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Unsafe capture scratch path: $($item.FullName)"}
 }
 $files=@(Get-ChildItem -LiteralPath $scratch.FullName -Force)
 foreach($file in $files){
  if($file -isnot [IO.FileInfo] -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.DirectoryName -ine $scratch.FullName){throw "Unexpected capture scratch entry: $($file.FullName)"}
 }
 foreach($file in $files){Remove-Item -LiteralPath $file.FullName -ErrorAction Stop}
 [IO.Directory]::Delete($scratch.FullName,$false)
}
if($TargetProcessId -eq 0){
 $taskNativeRows=@(Get-CimInstance Win32_Process -Filter "Name='$TargetImageName'" -ErrorAction Stop)
 $taskNativeIds=@($taskNativeRows|ForEach-Object{[int]$_.ProcessId})
 $taskNativeRoots=@($taskNativeRows|Where-Object{$taskNativeIds -notcontains [int]$_.ParentProcessId})
 if($taskNativeRoots.Count -ne 1){throw 'Cannot select exactly one target root; pass -TargetProcessId explicitly'}
 $TargetProcessId=[int]$taskNativeRoots[0].ProcessId
}
$taskIsAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$taskWpr=(Get-Command wpr.exe -ErrorAction Stop).Source
$taskProfileName=if($ProfileMode -eq 'Rog'){'RogCpu'}elseif($ProfileMode -eq 'Scheduling'){'YmccCpuScheduling'}elseif($ProfileMode -eq 'FileIO'){'YmccCpuFileIo'}else{'YmccCpu'}
$taskProfilePath=if($ProfileMode -eq 'Rog'){Join-Path $PSScriptRoot 'rog-field/RogCpu.wprp'}else{Join-Path $PSScriptRoot ($taskProfileName+'.wprp')}
$taskProfileSelector=$taskProfilePath+'!'+$taskProfileName+'.Verbose'
if(!(Test-Path -LiteralPath $taskProfilePath)){throw 'Missing bounded WPR profile'}
Add-Type -TypeDefinition @"
using System;using System.Text;using System.Runtime.InteropServices;
public static class YmccStackCaptureReadOnly {
 [DllImport("kernel32.dll",SetLastError=true)]public static extern IntPtr OpenProcess(uint access,bool inherit,uint id);
 [DllImport("kernel32.dll",SetLastError=true)]public static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
 [DllImport("kernel32.dll",SetLastError=true)]public static extern bool QueryProcessCycleTime(IntPtr handle,out ulong cycles);
 [DllImport("kernel32.dll",SetLastError=true)]public static extern bool GetProcessTimes(IntPtr h,out long birth,out long exit,out long kernel,out long user);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]public static extern bool QueryFullProcessImageName(IntPtr h,uint flags,StringBuilder image,ref uint size);
 [DllImport("kernel32.dll")]public static extern bool CloseHandle(IntPtr h);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
 public static bool ForegroundTargetIsReady(long hwnd,uint expectedPid){
  var h=new IntPtr(hwnd);
  return GetWindowThreadProcessId(h,out uint pid)!=0 && pid==expectedPid && IsWindowVisible(h) && !IsIconic(h);
 }
 public static void RequestForeground(long hwnd){SetForegroundWindow(new IntPtr(hwnd));}
 public static long ForegroundWindow(out uint pid){
  var h=GetForegroundWindow();pid=0;
  return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out pid)!=0 && h==GetForegroundWindow()?h.ToInt64():0;
 }
 public static uint ForegroundPid(){
  var h=GetForegroundWindow();uint pid;
  return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out pid)!=0 && h==GetForegroundWindow()?pid:0;
 }
}
"@
$taskProcessHandle=[YmccStackCaptureReadOnly]::OpenProcess(0x101000,$false,[uint32]$TargetProcessId)
if($taskProcessHandle -eq [IntPtr]::Zero){throw "Cannot query target PID $TargetProcessId; Win32=$([Runtime.InteropServices.Marshal]::GetLastWin32Error())"}
function Read-TargetTimes {
 $taskCounterBeginQpc=[Diagnostics.Stopwatch]::GetTimestamp().ToString()
 [long]$taskBirth=0;[long]$taskExit=0;[long]$taskKernel=0;[long]$taskUser=0
 if(![YmccStackCaptureReadOnly]::GetProcessTimes($taskProcessHandle,[ref]$taskBirth,[ref]$taskExit,[ref]$taskKernel,[ref]$taskUser)){throw "GetProcessTimes failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"}
 [uint64]$taskCycles=0;$taskCyclesKnown=$false;$taskCycleError=$null
 try{$taskCyclesKnown=[YmccStackCaptureReadOnly]::QueryProcessCycleTime($taskProcessHandle,[ref]$taskCycles);if(-not $taskCyclesKnown){$taskCycleError=[Runtime.InteropServices.Marshal]::GetLastWin32Error()}}catch{$taskCycleError='QueryProcessCycleTime-call-failed'}
 $taskWait=[YmccStackCaptureReadOnly]::WaitForSingleObject($taskProcessHandle,0)
 if($taskWait -ne 0 -and $taskWait -ne 258){throw "Process wait-state query failed: status=$taskWait; Win32=$([Runtime.InteropServices.Marshal]::GetLastWin32Error())"}
 if($taskWait -eq 0 -and -not [YmccStackCaptureReadOnly]::GetProcessTimes($taskProcessHandle,[ref]$taskBirth,[ref]$taskExit,[ref]$taskKernel,[ref]$taskUser)){throw 'Exited process diagnostic re-read failed'}
 [ordered]@{birthFileTime=$taskBirth.ToString();exitFileTime=$taskExit.ToString();cpu100ns=$taskKernel+$taskUser;kernelCpu100ns=$taskKernel.ToString();userCpu100ns=$taskUser.ToString();alive=($taskWait -eq 258);waitStatus=$taskWait;exitFileTimeDefined=($taskWait -eq 0);livenessSource='HELD_SYNCHRONIZABLE_HANDLE_WAIT';cpuCyclesKnown=$taskCyclesKnown;cpuCycles=$(if($taskCyclesKnown){$taskCycles.ToString()}else{$null});cpuCyclesError=$taskCycleError;counterReadBeginQpc=$taskCounterBeginQpc;counterReadEndQpc=[Diagnostics.Stopwatch]::GetTimestamp().ToString()}
}
function Write-Json($taskValue,[string]$taskPath){$taskValue|ConvertTo-Json -Depth 10|Set-Content -LiteralPath $taskPath -Encoding utf8}
$taskOwnStarted=$false;$taskRunPath=$null;$taskWriter=$null;$taskFailure=$null;$taskTraceSaved=$false;$taskStopExitCode=$null
$taskDisk=@{nextCheckMs=0;cancel=$false}
$taskForegroundHandle=[IntPtr]::Zero;$taskForegroundRejected=$false
$taskTrajectoryHandles=@{};$taskTrajectorySamples=$null
function Read-TrajectorySample {
 [uint32]$fgPid=0
 $fgWindow=[YmccStackCaptureReadOnly]::ForegroundWindow([ref]$fgPid)
 [ordered]@{qpc=[Diagnostics.Stopwatch]::GetTimestamp();pid=$fgPid;hwnd=$fgWindow.ToString();
  gameAlive=([YmccStackCaptureReadOnly]::WaitForSingleObject($taskTrajectoryHandles.game,0) -eq 258);
  desktopAlive=([YmccStackCaptureReadOnly]::WaitForSingleObject($taskTrajectoryHandles.desktop,0) -eq 258)}
}
function Test-TrajectoryRole($sample,[string]$role) {
 $target=$focusPlan.$role
 $sample.pid -eq $target.pid -and $sample.hwnd -ceq $target.hwnd
}
$taskFocusControl=$null
function Update-ControlledFocus {
 $c=$taskFocusControl
 $elapsed=$watch.ElapsedMilliseconds
 if(!$c.awaiting -and $c.next -lt $focusSchedule.Count -and $elapsed -ge $focusSchedule[$c.next].offsetMs){
  $phase=$focusSchedule[$c.next];$target=$focusPlan.($phase.role)
  if($elapsed - $phase.offsetMs -gt 175 -or
     [YmccStackCaptureReadOnly]::WaitForSingleObject($taskTrajectoryHandles[$phase.role],0) -ne 258 -or
     ![YmccStackCaptureReadOnly]::ForegroundTargetIsReady([long]$target.hwnd,[uint32]$target.pid)){
   throw 'Controlled focus target changed, is minimized, or missed its scheduled start.'
  }
  [YmccStackCaptureReadOnly]::RequestForeground([long]$target.hwnd)
  $c.awaiting=$true
 }
 $focus=Read-TrajectorySample
 if(!$focus.gameAlive -or !$focus.desktopAlive){throw 'Controlled foreground process exited.'}
 if($c.awaiting){
  $phase=$focusSchedule[$c.next]
  if(Test-TrajectoryRole $focus $phase.role){
   if($watch.ElapsedMilliseconds - $phase.offsetMs -gt 300){throw 'Controlled focus was not observed by its deadline.'}
   $c.next++;$c.awaiting=$false
  }else{
   $prior=if($c.next -eq 0){'desktop'}else{$focusSchedule[$c.next-1].role}
   if($watch.ElapsedMilliseconds - $phase.offsetMs -gt 300 -or !(Test-TrajectoryRole $focus $prior)){
    throw 'Controlled focus was rejected or another window intervened.'
   }
  }
 }elseif($c.next -gt 0 -and !(Test-TrajectoryRole $focus $focusSchedule[$c.next-1].role)){
  throw 'Unexpected foreground between controlled transitions.'
 }
 # Initial desktop is only a transition source, not part of the game-first trajectory.
 if($c.next -gt 0){$taskTrajectorySamples.Add($focus)}
}
function Read-QualifiedForeground {
 $at=[Diagnostics.Stopwatch]::GetTimestamp().ToString()
 $observed=[YmccStackCaptureReadOnly]::ForegroundPid()
 $live=[YmccStackCaptureReadOnly]::WaitForSingleObject($taskForegroundHandle,0) -eq 258
 [ordered]@{pid=$observed;expectedPid=$ExpectedForegroundProcessId;capturedAtQpc=$at;heldAlive=$live;matched=($live -and $observed -eq $ExpectedForegroundProcessId)}
}
function Assert-SweepForeground {
 $focus=Read-QualifiedForeground
 if(!$focus.matched){
  $script:taskForegroundRejected=$true
  Write-Json $focus (Join-Path $taskRunPath 'FOREGROUND-REJECTED.json')
  throw 'Foreground no longer matches; canceling the owned capture.'
 }
 $focus
}
try{
 $taskInitial=Read-TargetTimes
 $taskImageText=[Text.StringBuilder]::new(32768);[uint32]$taskImageSize=32768
 if(![YmccStackCaptureReadOnly]::QueryFullProcessImageName($taskProcessHandle,0,$taskImageText,[ref]$taskImageSize)){throw 'Cannot bind target image'}
 $taskImage=$taskImageText.ToString()
 if([IO.Path]::GetFileName($taskImage) -ine $TargetImageName){throw "Target image must be $TargetImageName"}
 if(-not $taskInitial.alive){throw 'Target already exited before profiling'}
 if($ExpectedBirthFileTime -and $taskInitial.birthFileTime -cne $ExpectedBirthFileTime){throw 'Expected native root birth differs; no recording started'}
 if($ExpectedImagePath -and [IO.Path]::GetFullPath($taskImage) -ine [IO.Path]::GetFullPath($ExpectedImagePath)){throw 'Expected installed image path differs; no recording started'}
 $taskExpectedIdentity=$null
 if($ExpectedIdentityPath){
  $taskExpectedIdentity=Get-Content -LiteralPath $ExpectedIdentityPath -Raw|ConvertFrom-Json
  if(([string]$taskExpectedIdentity.exeSha256) -notmatch '^[0-9a-fA-F]{64}$'){throw 'Expected full EXE hash absent'}
  if((Get-FileHash -LiteralPath $taskImage -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskExpectedIdentity.exeSha256.ToLowerInvariant()){throw 'Expected EXE differs; no recording started'}
 }
 if($ExpectedForegroundProcessId){
  $taskForegroundHandle=[YmccStackCaptureReadOnly]::OpenProcess(0x101000,$false,[uint32]$ExpectedForegroundProcessId)
  [long]$foregroundBorn=0;[long]$fgExit=0;[long]$fgKernel=0;[long]$fgUser=0
  if($taskForegroundHandle -eq [IntPtr]::Zero -or
     -not [YmccStackCaptureReadOnly]::GetProcessTimes($taskForegroundHandle,[ref]$foregroundBorn,[ref]$fgExit,[ref]$fgKernel,[ref]$fgUser) -or
     $foregroundBorn.ToString() -cne $ExpectedForegroundBirthFileTime -or
     [YmccStackCaptureReadOnly]::WaitForSingleObject($taskForegroundHandle,0) -ne 258){throw 'Foreground process identity did not qualify.'}
 }

 if($focusPlan){
  if($focusPlan.game.pid -eq $TargetProcessId -or $focusPlan.desktop.pid -eq $TargetProcessId -or
     $focusPlan.exeSha256 -ine $taskExpectedIdentity.exeSha256){throw 'Alternating plan is not bound to the target image and distinct foreground processes.'}
  foreach($role in 'game','desktop'){
   $target=$focusPlan.$role
   $handle=[YmccStackCaptureReadOnly]::OpenProcess(0x101000,$false,[uint32]$target.pid)
   if($handle -eq [IntPtr]::Zero){throw "Cannot hold alternating $role process."}
   $taskTrajectoryHandles[$role]=$handle
   [long]$born=0;[long]$exited=0;[long]$kernel=0;[long]$user=0
   if(![YmccStackCaptureReadOnly]::GetProcessTimes($handle,[ref]$born,[ref]$exited,[ref]$kernel,[ref]$user) -or
      $born.ToString() -cne $target.birth -or [YmccStackCaptureReadOnly]::WaitForSingleObject($handle,0) -ne 258){throw "Alternating $role birth or liveness mismatch."}
  }
 }
 if($Mode -eq 'Capture' -and !$taskIsAdmin){throw 'Windows CPU stack profiling requires an elevated Administrator PowerShell here; no elevation or recording was attempted. Run this same script with -Mode Capture from an Administrator PowerShell.'}
 $taskRunId=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
 $taskRunPath=Join-Path $taskOutputRoot $taskRunId
 [IO.Directory]::CreateDirectory($taskOutputRoot)|Out-Null
 $null=New-Item -ItemType Directory -Path $taskRunPath
 $taskProfileDetailArgs=@('-profiledetails',$taskProfileSelector)
 if($FileMode){$taskProfileDetailArgs+='-filemode'}
 $taskProbe=[ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');mode=$Mode;elevatedAdministrator=$taskIsAdmin;wpr=$taskWpr;pid=$TargetProcessId;startUtc=[DateTime]::FromFileTimeUtc([long]$taskInitial.birthFileTime).ToString('o');birthFileTime=$taskInitial.birthFileTime;imagePath=$taskImage;diskImageSha256=(Get-FileHash -LiteralPath $taskImage -Algorithm SHA256).Hash.ToLowerInvariant();logicalProcessors=[Environment]::ProcessorCount;profile=($taskProfileName+'.Verbose.'+$(if($FileMode){'File'}else{'Memory'}));profileMode=$ProfileMode;schedulingEvents=($ProfileMode -in @('Scheduling','Rog','FileIO'));fileIoEvents=($ProfileMode -eq 'FileIO');interruptEvents=($ProfileMode -in @('Scheduling','Rog','FileIO'));contextSwitchStackWalk=$false;profilePath=$taskProfilePath;profileSha256=(Get-FileHash -LiteralPath $taskProfilePath -Algorithm SHA256).Hash.ToLowerInvariant();requestedRingBufferBytes=$(if($ProfileMode -eq 'Rog'){83886080}elseif($ProfileMode -eq 'FileIO'){134217728}elseif($ProfileMode -eq 'Scheduling'){268435456}else{67108864});clrJitGcEvents=($ProfileMode -eq 'Rog');wprStatus=@(& $taskWpr -status 2>&1|ForEach-Object{[string]$_});profileDetails=@(& $taskWpr @taskProfileDetailArgs 2>&1|ForEach-Object{[string]$_});privileges=@(& whoami.exe /priv 2>&1|ForEach-Object{[string]$_});requiresSourceMatchedPrivateSymbols=$true;appOrDeviceControlled=$false;traceStarted=$false}
 if($Mode -eq 'Preflight'){
  Write-Json $taskProbe (Join-Path $taskRunPath 'WPR-PREFLIGHT.json')
  [ordered]@{status='READ_ONLY_PREFLIGHT';elevatedAdministrator=$taskIsAdmin;pid=$TargetProcessId;profile=$taskProbe.profile;captureReady=$taskIsAdmin;output=(Join-Path $taskRunPath 'WPR-PREFLIGHT.json')}|ConvertTo-Json
  return
 }
 if(($PeakSweep -or $ExpectedForegroundProcessId) -and !($taskProbe.wprStatus -match '^WPR is not recording\s*$')){throw 'WPR is not confirmed idle; no recording started.'}
 if($ExpectedForegroundProcessId){
  Write-Host "Switch to foreground PID $ExpectedForegroundProcessId and keep it active (15 seconds to switch)."
  $focusWait=[Diagnostics.Stopwatch]::StartNew()
  do {
   $focus=Read-QualifiedForeground
   if($focus.matched -or !$focus.heldAlive){break}
   Start-Sleep -Milliseconds 100
  }while($focusWait.Elapsed.TotalSeconds -lt 15)
  if(!$focus.matched){throw 'Expected foreground was not observed; no recording started.'}
  $taskProbe['foregroundAdmission']=$focus
  $taskProbe['expectedForegroundBirthFileTime']=$ExpectedForegroundBirthFileTime
 }
 $taskInstance='YMCC-CPU-'+$taskRunId
 $taskProbe['instanceName']=$taskInstance;$taskProbe['triggerPercent']=$TriggerPercent;$taskProbe['maximumSeconds']=$MaximumSeconds;$taskProbe['tailSeconds']=$TailSeconds
 Write-Json $taskProbe (Join-Path $taskRunPath 'IDENTITY.json')
 $taskProbe['loggingMode']=if($FileMode){'File'}else{'Memory'}
 $taskProbe['warmupSeconds']=$WarmupSeconds
 $taskProbe['targetImageName']=$TargetImageName
 $taskProbe['fullDuration']=[bool]$FullDuration
 $taskProbe['peakSweep']=[bool]$PeakSweep
 $taskProbe['expectedIdentityPath']=$ExpectedIdentityPath
 $taskProbe['expectedBirthFileTime']=$ExpectedBirthFileTime
 Write-Json $taskProbe (Join-Path $taskRunPath 'IDENTITY.json')
 $taskStartArgs=@('-start',$taskProfileSelector,'-instancename',$taskInstance)
 if($FileMode){
  $taskScratch=Join-Path $taskRunPath 'WprScratch'
  $null=New-Item -ItemType Directory -Path $taskScratch
  $taskStartArgs+=@('-filemode','-recordtempto',$taskScratch)
 }
 Assert-OutputFreeSpace
 $taskStartOutput=@(& $taskWpr @taskStartArgs 2>&1|ForEach-Object{[string]$_});$taskStartExitCode=$LASTEXITCODE
 $taskOwnStarted=$taskStartExitCode -eq 0
 Write-Json ([ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');exitCode=$taskStartExitCode;output=$taskStartOutput;command=($taskStartArgs -join ' ');memoryMode=(-not $FileMode);fileMode=[bool]$FileMode}) (Join-Path $taskRunPath 'WPR-START.json')
 if($taskStartExitCode -ne 0){throw "WPR start failed: $taskStartExitCode; no stop/cancel will be sent"}
 $taskClock=[Diagnostics.Stopwatch]::StartNew();$taskObserver=[Diagnostics.Process]::GetCurrentProcess();$taskObserverCpuStart=$taskObserver.TotalProcessorTime.TotalMilliseconds
 if($PeakSweep){
  Wait-CaptureMilliseconds 750
   $foregroundSamples=if($ExpectedForegroundProcessId){,[Collections.Generic.List[object]]::new()}
   if($ExpectedForegroundProcessId){$foregroundSamples.Add((Assert-SweepForeground))}
  if($focusSchedule.Count){
   $initialFocus=Read-TrajectorySample
   if(!$initialFocus.gameAlive -or !$initialFocus.desktopAlive -or !(Test-TrajectoryRole $initialFocus 'desktop')){
    throw 'Controlled focus requires the exact planned desktop window before the first in-window game transition.'
   }
   $taskFocusControl=@{next=0;awaiting=$false}
  }
  $begin=[DateTime]::UtcNow
  $beginQpc=[Diagnostics.Stopwatch]::GetTimestamp()
  $watch=[Diagnostics.Stopwatch]::StartNew()
  if($MouseSampleReader){$mouseStart=$MouseSampleReader.ReadSample()}
  if($focusPlan){$taskTrajectorySamples=[Collections.Generic.List[object]]::new()}
   Wait-CaptureMilliseconds ($MaximumSeconds * 1000) $foregroundSamples
  if($null -ne $taskFocusControl -and ($taskFocusControl.awaiting -or $taskFocusControl.next -ne $focusSchedule.Count)){
   throw 'Controlled foreground schedule did not finish.'
  }
  $focusSamples=$taskTrajectorySamples;$taskTrajectorySamples=$null
  if($MouseSampleReader){$mouseEnd=$MouseSampleReader.ReadSample()}
  $endQpc=[Diagnostics.Stopwatch]::GetTimestamp()
  $end=[DateTime]::UtcNow
   if($ExpectedForegroundProcessId){$foregroundSamples.Add((Assert-SweepForeground))}
  if([Math]::Abs(($end-$begin).TotalMilliseconds-$watch.Elapsed.TotalMilliseconds) -gt 50){throw 'PeakSweep UTC clock changed during the recording.'}
  Wait-CaptureMilliseconds 750
   if($ExpectedForegroundProcessId){Write-Json (Assert-SweepForeground) (Join-Path $taskRunPath 'FOREGROUND-END.json')}
  $final=Read-TargetTimes
  $hash=(Get-FileHash -LiteralPath $taskImage -Algorithm SHA256).Hash.ToLowerInvariant()
  if(!$final.alive -or $final.birthFileTime -cne $taskInitial.birthFileTime -or $hash -cne $taskProbe.diskImageSha256){throw 'PeakSweep target identity changed.'}
   $sweep=[ordered]@{beginUtc=$begin.ToString('o');endUtc=$end.ToString('o');beginQpc=$beginQpc;endQpc=$endQpc;qpcFrequency=[Diagnostics.Stopwatch]::Frequency;
       pid=$TargetProcessId;birthFileTime=$final.birthFileTime;diskImageSha256=$hash;heldAlive=$true;profileMode=$ProfileMode;formatVersion=1}
  if($focusPlan){$sweep['foregroundTrajectory']=[ordered]@{version=1;gameBirth=$focusPlan.game.birth;desktopBirth=$focusPlan.desktop.birth;samples=$focusSamples.ToArray();controlledSchedule=$focusSchedule}}
   if($ExpectedForegroundProcessId){$sweep['foreground']=[ordered]@{pid=$ExpectedForegroundProcessId;birthFileTime=$ExpectedForegroundBirthFileTime;frequency=[Diagnostics.Stopwatch]::Frequency;samples=$foregroundSamples.ToArray()}}
   if($MouseSampleReader){
    $before=Convert-MouseSampleRead $mouseStart $TargetProcessId $MouseSampleReader.Birth
    $after=Convert-MouseSampleRead $mouseEnd $TargetProcessId $MouseSampleReader.Birth
    $sweep['mouseSampleExposure']=[ordered]@{before=$before;after=$after;result=(Read-MouseSampleExposure $sweep $before $after)}
   }
   Write-Json $sweep (Join-Path $taskRunPath 'PEAK-SWEEP-WINDOW.json')
 }else{
 $taskWriter=[IO.StreamWriter]::new((Join-Path $taskRunPath 'CPU.jsonl'),$false,[Text.UTF8Encoding]::new($false))
 $taskSamples=[Collections.Generic.Queue[object]]::new();$taskTrigger=$null;$taskReason=if($FullDuration){'FIXED_DURATION'}else{'DEADLINE_WITHOUT_THRESHOLD'};$taskSequence=0
 while($taskClock.Elapsed.TotalSeconds -lt $MaximumSeconds){
  Assert-CaptureDiskSpace
  if($ExpectedForegroundProcessId){
   $focus=Read-QualifiedForeground
   if(!$focus.matched){
    $taskForegroundRejected=$true
    Write-Json $focus (Join-Path $taskRunPath 'FOREGROUND-REJECTED.json')
    throw 'Foreground no longer matches; canceling the owned capture.'
   }
  }
  $taskTimes=Read-TargetTimes;$taskNow=$taskClock.Elapsed.TotalMilliseconds
  if($taskTimes.birthFileTime -ne $taskInitial.birthFileTime){throw 'Target birth changed'}
  if(-not $taskTimes.alive){$taskReason='TARGET_EXITED';break}
  $taskRow=[ordered]@{sample=$taskSequence;atUtc=[DateTime]::UtcNow.ToString('o');qpc=[Diagnostics.Stopwatch]::GetTimestamp().ToString();qpcFrequency=[Diagnostics.Stopwatch]::Frequency;wallMs=$taskNow;pid=$TargetProcessId;birthFileTime=$taskTimes.birthFileTime;cpu100ns=$taskTimes.cpu100ns;kernelCpu100ns=$taskTimes.kernelCpu100ns;userCpu100ns=$taskTimes.userCpu100ns;cpuCyclesKnown=$taskTimes.cpuCyclesKnown;cpuCycles=$taskTimes.cpuCycles;cpuCyclesError=$taskTimes.cpuCyclesError;counterReadBeginQpc=$taskTimes.counterReadBeginQpc;counterReadEndQpc=$taskTimes.counterReadEndQpc;cpuPercentMachine1s=$null;windowMs=$null}
  $taskSamples.Enqueue($taskRow)
  if($ExpectedForegroundProcessId){$taskRow['foreground']=$focus}
  while($taskSamples.Count -gt 5){$null=$taskSamples.Dequeue()}
  if($taskSamples.Count -eq 5){$taskOld=$taskSamples.Peek();$taskWall=$taskNow-$taskOld.wallMs;$taskDelta=[long]$taskTimes.cpu100ns-[long]$taskOld.cpu100ns;if($taskWall -gt 0 -and $taskDelta -ge 0){$taskRow.cpuPercentMachine1s=$taskDelta/10000.0/$taskWall/[Environment]::ProcessorCount*100;$taskRow.windowMs=$taskWall}}
  $taskWriter.WriteLine(($taskRow|ConvertTo-Json -Compress));$taskWriter.Flush()
  if(-not $FullDuration -and $null -eq $taskTrigger -and $taskNow -ge $WarmupSeconds*1000.0 -and $null -ne $taskRow.cpuPercentMachine1s -and $taskRow.cpuPercentMachine1s -ge $TriggerPercent){$taskTrigger=[ordered]@{atUtc=$taskRow.atUtc;sample=$taskSequence;wallMs=$taskNow;windowMs=$taskRow.windowMs;cpuPercentMachine=$taskRow.cpuPercentMachine1s};$taskReason='CPU_THRESHOLD_CAPTURED';Write-Json $taskTrigger (Join-Path $taskRunPath 'TRIGGER.json')}
  if($null -ne $taskTrigger -and $taskNow-$taskTrigger.wallMs -ge $TailSeconds*1000){break}
  ++$taskSequence;Start-Sleep -Milliseconds 250
 }
 if($ExpectedForegroundProcessId){
  $focus=Read-QualifiedForeground
  if(!$focus.matched -or $taskReason -ne 'FIXED_DURATION'){
   $taskForegroundRejected=$true
   Write-Json $focus (Join-Path $taskRunPath 'FOREGROUND-REJECTED.json')
   throw 'Foreground or target did not qualify at the end; canceling the owned capture.'
  }
  Write-Json $focus (Join-Path $taskRunPath 'FOREGROUND-END.json')
 }
 $taskFinalIdentity=Read-TargetTimes
 $taskFinalImageSha256=(Get-FileHash -LiteralPath $taskImage -Algorithm SHA256).Hash.ToLowerInvariant()
 if($ExpectedForegroundProcessId -and (!$taskFinalIdentity.alive -or $taskFinalIdentity.birthFileTime -cne $taskInitial.birthFileTime -or $taskFinalImageSha256 -cne $taskProbe.diskImageSha256)){
  throw 'Target process identity changed before the qualified capture could finish.'
 }
 $taskObserver.Refresh();$taskCollectorMs=$taskObserver.TotalProcessorTime.TotalMilliseconds-$taskObserverCpuStart
 Write-Json ([ordered]@{finishedUtc=[DateTime]::UtcNow.ToString('o');reason=$taskReason;finalTargetIdentity=$taskFinalIdentity;finalDiskImageSha256=$taskFinalImageSha256;finalHeldBirthVerified=($taskFinalIdentity.birthFileTime -ceq $taskInitial.birthFileTime);finalHeldAliveVerified=$taskFinalIdentity.alive;profileMode=$ProfileMode;sampleCount=$taskSequence+1;elapsedMs=$taskClock.Elapsed.TotalMilliseconds;trigger=$taskTrigger;collectorPid=$taskObserver.Id;collectorCpuMs=$taskCollectorMs;collectorMachineCpuPercent=$taskCollectorMs/$taskClock.Elapsed.TotalMilliseconds/[Environment]::ProcessorCount*100;limitations=@('Own collector CPU excludes ETW kernel/stack-walking and WPR start/stop costs.','Whole-system ETW has observation overhead. Sampled stacks locate running work; context-switch stacks locate scheduling edges.','Memory-mode retention depends on event rate; inspect ETL lost events and peak-window retention before accepting.','A saved ETL is not evidence of source-line resolution until module/PDB identities and sampled frames are checked.');candidateCpuAcceptance=$false}) (Join-Path $taskRunPath 'CAPTURE.json')
 }
}catch{$taskFailure=$_.Exception.Message;throw}
finally{
 try {
  try { if($taskWriter){$taskWriter.Dispose()} } finally {
  if($taskOwnStarted){
  if(Test-CaptureDiskPressure $taskVolume ([long]$MinimumFreeGiB * 1GB)){$taskDisk.cancel=$true}
  $taskTrace=Join-Path $taskRunPath 'YMCC-CPU.etl'
  $cancelTrace=$taskDisk.cancel -or (($ExpectedForegroundProcessId -or $MouseSampleReader -or $focusPlan) -and $taskFailure)
  $finishArgs=Get-CaptureFinishArguments $taskInstance $taskTrace $cancelTrace
  $taskStopOutput=@(& $taskWpr @finishArgs 2>&1|ForEach-Object{[string]$_});$taskStopExitCode=$LASTEXITCODE
  $taskTraceSaved=!$cancelTrace -and $taskStopExitCode -eq 0 -and (Test-Path -LiteralPath $taskTrace)
  $taskScratchCleanupError=$null
  if($FileMode -and ($taskTraceSaved -or ($cancelTrace -and $taskStopExitCode -eq 0))){
   try { Clear-CaptureScratch $taskRunPath } catch { $taskScratchCleanupError=$_.Exception.Message }
  }
  $taskRecovery=if($cancelTrace){"wpr -cancel -instancename $taskInstance"}else{"wpr -stop <new-output.etl> -instancename $taskInstance"}
  Write-Json ([ordered]@{atUtc=[DateTime]::UtcNow.ToString('o');exitCode=$taskStopExitCode;output=$taskStopOutput;traceSaved=$taskTraceSaved;path=if(!$cancelTrace){$taskTrace}else{$null};sha256=if($taskTraceSaved){(Get-FileHash -LiteralPath $taskTrace -Algorithm SHA256).Hash.ToLowerInvariant()}else{$null};onlyOwnInstanceStopped=$taskInstance;cancelledForDiskPressure=$taskDisk.cancel;cancelledForForegroundMismatch=$taskForegroundRejected;scratchCleanupError=$taskScratchCleanupError;failure=$taskFailure;recoveryIfStopFailed=$taskRecovery}) (Join-Path $taskRunPath 'WPR-STOP.json')
  }
  }
 } finally {
  if($taskForegroundHandle -ne [IntPtr]::Zero){$null=[YmccStackCaptureReadOnly]::CloseHandle($taskForegroundHandle)}
  foreach($handle in $taskTrajectoryHandles.Values){$null=[YmccStackCaptureReadOnly]::CloseHandle($handle)}
  $null=[YmccStackCaptureReadOnly]::CloseHandle($taskProcessHandle)
 }
}
if($Mode -eq 'Capture'){
 if($taskDisk.cancel){throw "Own WPR cancellation for disk pressure returned exit $taskStopExitCode; see WPR-STOP.json. No ETL save was attempted."}
 if(!$taskTraceSaved){throw "Own WPR stop/save failed ($taskStopExitCode); see WPR-STOP.json. No foreign session was stopped."}
 if($taskScratchCleanupError){throw "ETL saved, but owned scratch cleanup failed: $taskScratchCleanupError"}
 [ordered]@{status='ETL_SAVED_SOURCE_ANALYSIS_REQUIRED';path=$taskRunPath;trigger=$taskTrigger;appsChanged=$false;candidateCpuAcceptance=$false}|ConvertTo-Json -Depth 5
}
