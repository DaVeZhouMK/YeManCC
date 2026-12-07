@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "YEMAN_STARTUP_SOURCE=%~f0"
set "YEMAN_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if exist "C:\SOFT\NirCmd\nircmd.exe" (
    "C:\SOFT\NirCmd\nircmd.exe" exec hide "%YEMAN_PS%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$s=[IO.File]::ReadAllText($env:YEMAN_STARTUP_SOURCE,[Text.Encoding]::UTF8);$m='### YEMAN_SINGLE_BAT_POWERSHELL ###';& ([scriptblock]::Create($s.Substring($s.LastIndexOf($m)+$m.Length)))" >nul 2>&1
    if not errorlevel 1 exit /b 0
)
"%YEMAN_PS%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$s=[IO.File]::ReadAllText($env:YEMAN_STARTUP_SOURCE,[Text.Encoding]::UTF8);$m='### YEMAN_SINGLE_BAT_POWERSHELL ###';& ([scriptblock]::Create($s.Substring($s.LastIndexOf($m)+$m.Length)))" >nul 2>&1
exit /b %errorlevel%
### YEMAN_SINGLE_BAT_POWERSHELL ###
$ErrorActionPreference='Stop'
$env:PSModulePath=(Join-Path $PSHOME 'Modules')+';'+$env:PSModulePath

# Effects are injectable so this exact startup controller can be tested without
# starting Steam/CSS/YMCC or ending any real process.
function Invoke-BootFocusMilestones($P,$Snapshot) {
    if(-not $Snapshot.SteamWindow -or -not $P.ContainsKey('FocusSteam')){return}
    $state=$P.FocusState;$now=& $P.Now
    if($null -eq $state -or ($now-$state.StartedAt) -ge 120000){return}
    $input=$null
    try{if($P.ContainsKey('FocusContext')){$input=& $P.FocusContext}}catch{}
    $off=$input -and $input.state -eq 'not-requested'
    $ready=$input -and $input.ready -and -not $off
    if(-not $state.WindowDone){
        $state.WindowDone=$true
        if($off -or $ready){$state.VirtualDone=$true}
        $stage=if($ready){'steam-window+virtual-ready'}else{'steam-window'}
        & $P.FocusSteam 1 $stage|Out-Null
        & $P.Log 'steam-focus-milestone' ('stage='+$stage+' maximum=2 virtualReady='+[bool]$ready+' virtualOff='+[bool]$off)
        return
    }
    if($state.VirtualDone){return}
    if($off){$state.VirtualDone=$true;return}
    if($ready){
        $state.VirtualDone=$true
        if($P.ContainsKey('FocusAllowed') -and -not (& $P.FocusAllowed)){
            & $P.Log 'steam-focus-milestone' 'stage=virtual-ready skipped=user-window-active maximum=2'
            return
        }
        & $P.FocusSteam 2 'virtual-ready'|Out-Null
        & $P.Log 'steam-focus-milestone' ('stage=virtual-ready maximum=2 ownerPid='+$input.ownerPid+' runId='+$input.runId)
    }
}
function Test-BootStartupFocusForeground {
    $front=Get-BootForeground
    if($front.Hwnd -eq $script:steamWindow -and $front.Pid -eq $script:steamWindowPid){return $true}
    if($front.Name -in @('steam','steamwebhelper','hwinfo','hwinfo32','hwinfo64','XboxPcApp','XboxPcAppCE','XboxPcAppFT','ApplicationFrameHost')){return $true}
    return $front.Name -eq 'explorer' -and $front.Class -in @('Progman','WorkerW','Shell_TrayWnd')
}
function Invoke-BootFlow($P) {
    if($P.ContainsKey('StartupAdmission')) {
        $admission=& $P.StartupAdmission
        & $P.Log 'boot-mode-admission' ('mode='+$admission.Mode+' allowed='+$admission.Allowed+' reason='+$admission.Reason)
        if(-not $admission.Allowed){return 0}
    }
    $begin=& $P.Now
    $P.FocusState=@{StartedAt=$begin;WindowDone=$false;VirtualDone=$false}
    $quietSince=-1L;$steamSeen=-1L;$requestAt=-1L
    $shown=$false;$affinityDone=$false
    & $P.Log 'boot-start' 'limitMs=60000 minWatchMs=60000 pollMs=500 quietMs=8000 focusPolicy=steam-window+virtual-ready maximumFocusRequests=2 ymccLaunch=disabled'
    # These two probes only consume Xbox targets. Refresh Steam just before dispatch.
    $s=& $P.Snapshot -XboxOnly
    if(@($s.Xbox).Count){& $P.CloseXbox $s.Xbox}
    $s=& $P.Snapshot -XboxOnly
    if(@($s.Xbox).Count){& $P.CloseXbox $s.Xbox}
    & $P.Log 'ymcc-launch-skipped' 'owner=standard-startup batLaunch=False'
    if($P.ContainsKey('NetworkAcceleration')){& $P.NetworkAcceleration}
    $s=& $P.Snapshot
    if(@($s.Xbox).Count){& $P.CloseXbox $s.Xbox}
    $coldSteamLaunch=-not $s.SteamRunning
    if($s.SteamRunning){& $P.ShowSteam;$shown=$true;$steamSeen=& $P.Now}else{& $P.StartSteam}
    $requestAt=& $P.Now
    & $P.Log 'steam-launch-admission' 'policy=BAT-STEAM-EARLY-LAUNCH-20261024-R1 inputWaitMs=0 inputReadinessGatesLaunch=False'
    if($coldSteamLaunch -and $P.ContainsKey('InputWarmup')){& $P.InputWarmup}
    while(((& $P.Now)-$begin) -lt 60000) {
        $s=& $P.Snapshot;$now=& $P.Now
        Invoke-BootFocusMilestones $P $s
        if($P.ContainsKey('Checkpoint')){& $P.Checkpoint 'poll' $s}
        if(@($s.Xbox).Count){$quietSince=-1L;& $P.CloseXbox $s.Xbox}
        elseif($s.SteamWindow){if($quietSince -lt 0){$quietSince=$now}}
        else{$quietSince=-1L}
        if($s.SteamRunning -and $steamSeen -lt 0){$steamSeen=$now}
        if($s.SteamRunning -and -not $s.SteamWindow -and -not $shown -and ($now-$requestAt) -ge 3000){& $P.ShowSteam;$shown=$true}
        if(-not $affinityDone -and $steamSeen -ge 0 -and ($now-$steamSeen) -ge 10000){& $P.Affinity;$affinityDone=$true}
        & $P.Wait
    }
    $s=& $P.Snapshot;$now=& $P.Now
    $complete=$s.SteamWindow -and $s.SteamRunning -and -not @($s.Xbox).Count -and $quietSince -ge 0 -and ($now-$quietSince) -ge 8000 -and $affinityDone
    $stage=if($complete){'complete'}else{'deadline'}
    if($P.ContainsKey('Complete')){& $P.Complete $stage $s}
    & $P.Log ('boot-'+$stage) ('elapsedMs='+((& $P.Now)-$begin)+' focusPolicy=steam-window+virtual-ready maximumFocusRequests=2 steamRunning='+$s.SteamRunning+' steamWindow='+$s.SteamWindow)
    if($complete){return 0};return 1
}
function Write-BootLog([string]$Event,[string]$Detail) {
    try {
        $dir=Join-Path $env:LOCALAPPDATA 'YeManCC'
        [IO.Directory]::CreateDirectory($dir)|Out-Null
        $file=Join-Path $dir 'steam-launch.log'
        if([IO.File]::Exists($file) -and ([IO.FileInfo]$file).Length -gt 4194304){[IO.File]::Copy($file,$file+'.1',$true);[IO.File]::WriteAllText($file,'',[Text.UTF8Encoding]::new($false))}
        $line='[{0}] [SingleBat pid={1}] {2} {3}' -f ([DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss.fff')),$PID,$Event,($Detail -replace '[\r\n]+',' ')
        [IO.File]::AppendAllText($file,$line+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
    }catch{}
}
function Start-Quiet([string]$Exe,[string]$Arguments='', [switch]$Capture, $BootRequest=$null) {
    $si=[Diagnostics.ProcessStartInfo]::new()
    $si.FileName=$Exe;$si.Arguments=$Arguments;$si.WorkingDirectory=[IO.Path]::GetDirectoryName($Exe)
    $si.UseShellExecute=$false;$si.CreateNoWindow=$true
    if($Capture){$si.RedirectStandardOutput=$true;$si.RedirectStandardError=$true}
    $p=[Diagnostics.Process]::new();$p.StartInfo=$si
    try {
        if($PSBoundParameters.ContainsKey('BootRequest')) {
            if($Capture){throw 'startup-dispatch-capture-invalid'}
            return Invoke-BootSteamDispatch $BootRequest $p
        }
        if(-not $p.Start()){throw 'Process start returned false'}
        if(-not $Capture){return}
        $a=$p.StandardOutput.ReadToEndAsync();$b=$p.StandardError.ReadToEndAsync()
        if(-not $p.WaitForExit(3000)) {
            # Only this owned command helper is retired, never a target app.
            $helperPid=$p.Id;$retired=$false;$failure=''
            try{$p.Kill();$retired=$p.WaitForExit(500)}catch{$failure=$_.Exception.Message}
            return [pscustomobject]@{Code=-2;Text=('helper-timeout pid='+$helperPid+' retired='+$retired+' error='+$failure)}
        }
        [pscustomobject]@{Code=$p.ExitCode;Text=($a.Result+' '+$b.Result).Trim()}
    }finally{$p.Dispose()}
}
function Find-SteamExe {
    $paths=@();$user=Get-ItemProperty -LiteralPath 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue
    if($user.SteamExe){$paths+=[string]$user.SteamExe}
    if($user.SteamPath){$paths+=Join-Path ([string]$user.SteamPath) 'Steam.exe'}
    foreach($key in @('HKLM:\SOFTWARE\WOW6432Node\Valve\Steam','HKLM:\SOFTWARE\Valve\Steam')){
        $x=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
        if($x.InstallPath){$paths+=Join-Path ([string]$x.InstallPath) 'Steam.exe'}
    }
    foreach($path in $paths){if([IO.File]::Exists($path)){return [IO.Path]::GetFullPath($path)}}
    return ''
}
function Get-BootNetworkTask {
    $service=New-Object -ComObject Schedule.Service
    $service.Connect()
    Select-BootNetworkTask ($service.GetFolder('\'))
}
function Select-BootNetworkTask($Folder) {
    # Prefer V15; read failures must not be mistaken for absence.
    foreach($candidate in @(@{Name='\Steamcommunity302 V15';Arguments='--start-service'},@{Name='\Steamcommunity_302';Arguments=''})){
        $task=Read-BootNetworkTask $Folder $candidate.Name $candidate.Arguments
        if($task.ready){return $task}
        if($task.state -notin @('task-missing','startup-disabled')){return $task}
    }
    return [pscustomobject]@{state='startup-disabled-or-unavailable';ready=$false}
}
function Read-BootNetworkTask($Folder,[string]$Name,[string]$ExpectedArguments) {
    try{$registered=$Folder.GetTask($Name.Substring(1))}
    catch{
        for($errorValue=$_.Exception;$errorValue;$errorValue=$errorValue.InnerException){
            if($errorValue.HResult -in @(-2147024894,-2147024893)){return [pscustomobject]@{state='task-missing';ready=$false}}
        }
        throw
    }
    $xml=$registered.Xml
    if($xml.Length -gt 131072){return [pscustomobject]@{state='task-xml-too-large';ready=$false}}
    $document=[Xml.XmlDocument]::new();$document.XmlResolver=$null;$document.LoadXml($xml)
    if($document.DocumentType){return [pscustomobject]@{state='task-xml-doctype-rejected';ready=$false}}
    $ns=[Xml.XmlNamespaceManager]::new($document.NameTable);$ns.AddNamespace('t','http://schemas.microsoft.com/windows/2004/02/mit/task')
    $enabled=$document.SelectSingleNode('/t:Task/t:Settings/t:Enabled',$ns)
    if($enabled -and $enabled.InnerText -ne 'true'){return [pscustomobject]@{state='startup-disabled';ready=$false}}
    $triggers=$document.SelectNodes('/t:Task/t:Triggers/*',$ns)
    if($triggers.Count -ne 1 -or $triggers[0].LocalName -ne 'LogonTrigger'){return [pscustomobject]@{state='logon-trigger-unverified';ready=$false}}
    $logonEnabled=$triggers[0].SelectSingleNode('t:Enabled',$ns)
    if($logonEnabled -and $logonEnabled.InnerText -ne 'true'){return [pscustomobject]@{state='logon-trigger-disabled';ready=$false}}
    $instances=$document.SelectSingleNode('/t:Task/t:Settings/t:MultipleInstancesPolicy',$ns)
    if($instances -and $instances.InnerText -ne 'IgnoreNew'){return [pscustomobject]@{state='duplicate-policy-unverified';ready=$false}}
    $demand=$document.SelectSingleNode('/t:Task/t:Settings/t:AllowStartOnDemand',$ns)
    if($demand -and $demand.InnerText -ne 'true'){return [pscustomobject]@{state='task-demand-disabled';ready=$false}}
    $actions=$document.SelectNodes('/t:Task/t:Actions/*',$ns)
    if($actions.Count -ne 1 -or $actions[0].LocalName -ne 'Exec'){return [pscustomobject]@{state='task-action-unverified';ready=$false}}
    $command=$actions[0].SelectSingleNode('t:Command',$ns);$arguments=$actions[0].SelectSingleNode('t:Arguments',$ns)
    $directory=$actions[0].SelectSingleNode('t:WorkingDirectory',$ns)
    $argumentText=if($arguments){$arguments.InnerText.Trim()}else{''}
    $image=if($command){$command.InnerText.Trim() -replace '^"([^"]+)"$','$1'}else{''}
    if($image -ine 'C:\SOFT\steamcommunity\steamcommunity_302.cli.exe' -or $argumentText -cne $ExpectedArguments -or -not $directory -or $directory.InnerText.Trim() -ine 'C:\SOFT\steamcommunity'){return [pscustomobject]@{state='task-action-unverified';ready=$false}}
    [pscustomobject]@{state='startup-enabled';ready=$true;task=$Name;singleInstance=$true}
}
function Get-BootNetworkProcess {
    $found=[pscustomobject]@{state='absent';pid=0;birth=0L}
    $processes=@([Diagnostics.Process]::GetProcessesByName('steamcommunity_302.cli'))
    try{
        foreach($process in $processes){
            try{
                if($process.Path -ieq 'C:\SOFT\steamcommunity\steamcommunity_302.cli.exe'){
                    return [pscustomobject]@{state='running';pid=$process.Id;birth=$process.StartTime.ToUniversalTime().ToFileTimeUtc()}
                }
                # Unknown or another image with this name never authorizes another launch.
                $found=[pscustomobject]@{state='process-identity-unverified';pid=$process.Id;birth=0L}
            }catch{$found=[pscustomobject]@{state='process-identity-unverified';pid=$process.Id;birth=0L}}
        }
        return $found
    }finally{foreach($process in $processes){$process.Dispose()}}
}
function Invoke-BootNetworkAcceleration($P) {
    try{
        $task=& $P.Task
        if(-not $task.ready){& $P.Log 'network-startup-skip' ('reason='+$task.state);return}
        $running=& $P.Process
        if($running.state -ne 'absent'){& $P.Log 'network-startup-skip' ('reason='+$running.state+' pid='+$running.pid+' birth='+$running.birth);return}
        # Recheck the external launch race. Task Scheduler's verified IgnoreNew
        # policy arbitrates a concurrent logon trigger of the same registered task.
        $running=& $P.Process
        if($running.state -ne 'absent'){& $P.Log 'network-startup-skip' ('reason='+$running.state+' pid='+$running.pid+' birth='+$running.birth);return}
        $result=& $P.Request $task.task
        & $P.Log 'network-startup-request' ('task='+$task.task+' stage=ymcc-companion requested=True submitted='+($result.Code -eq 0)+' code='+$result.Code+' waitForAcceleratorReady=False startupConfirmed=False detail='+([string]$result.Text).Substring(0,[Math]::Min(400,([string]$result.Text).Length)))
    }catch{& $P.Log 'network-startup-failed' $_.Exception.Message}
}
function Start-BootNetworkAcceleration {
    $ports=@{
        Task={Get-BootNetworkTask};Process={Get-BootNetworkProcess}
        Request={param($Name)Start-Quiet (Join-Path $env:SystemRoot 'System32\schtasks.exe') ('/Run /TN "'+$Name+'"') -Capture}
        Log={param($Event,$Detail)Write-BootLog $Event $Detail}
    }
    Invoke-BootNetworkAcceleration $ports
}
function Request-Steam([bool]$Existing) {
    if(-not $script:steamExe){Write-BootLog 'steam-missing' 'install-path-not-found';return}
    $arguments=if($Existing){'steam://open/gamepadui'}else{'-bigpicture -noverifyfiles -nobootstrapupdate -skipinitialbootstrap'}
    try {
        $result=Start-Quiet $script:steamExe $arguments -BootRequest $script:bootSteamRequest
        if($null -eq $result -or $result.Current -ne $true){throw 'BOOT_STEAM_REQUEST_EXPIRED'}
        if($result.Submitted){Write-BootLog 'steam-request' $arguments}else{Write-BootLog 'steam-start-failed' $result.Reason}
    }catch{
        Write-BootLog 'steam-start-failed' $_.Exception.Message
        if($_.Exception.Message -eq 'BOOT_STEAM_REQUEST_EXPIRED'){throw}
    }
}
function Initialize-WindowApi {
    Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class YmBootWindow {
 public delegate bool Callback(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback c,IntPtr p);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] private static extern IntPtr GetLong64(IntPtr h,int n);
 [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int GetLong32(IntPtr h,int n);
 public static IntPtr GetWindowLongPtr(IntPtr h,int n){return IntPtr.Size==8?GetLong64(h,n):new IntPtr(GetLong32(h,n));}
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] public struct GuiInfo {public uint Size,Flags;public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret;public Rect CaretRect;}
 public sealed class FocusInfo {public bool Known,Matches;public long Hwnd;public uint Pid;public int Error;}
 [DllImport("user32.dll",SetLastError=true)] private static extern bool GetGUIThreadInfo(uint thread,ref GuiInfo info);
 [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent,IntPtr child);
 public static FocusInfo ReadKeyboardFocus(IntPtr target) {
  var result=new FocusInfo();uint owner;uint thread=GetWindowThreadProcessId(target,out owner);
  if(thread==0)return result;
  var info=new GuiInfo();info.Size=(uint)Marshal.SizeOf(typeof(GuiInfo));
  if(!GetGUIThreadInfo(thread,ref info)){result.Error=Marshal.GetLastWin32Error();return result;}
  result.Known=true;result.Hwnd=info.Focus.ToInt64();
  if(info.Focus!=IntPtr.Zero)GetWindowThreadProcessId(info.Focus,out result.Pid);
  result.Matches=info.Active==target&&info.Focus!=IntPtr.Zero&&result.Pid==owner&&(info.Focus==target||IsChild(target,info.Focus));
  return result;
 }

 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern IntPtr LoadLibraryEx(string name,IntPtr file,uint flags);
 [DllImport("kernel32.dll",CharSet=CharSet.Ansi,ExactSpelling=true)] private static extern IntPtr GetProcAddress(IntPtr module,string name);
 [DllImport("kernel32.dll")] private static extern bool FreeLibrary(IntPtr module);
 [UnmanagedFunctionPointer(CallingConvention.Winapi)] private delegate int GamingFlag();
 public static string GamingContext() {
  IntPtr module=IntPtr.Zero;
  try {
   module=LoadLibraryEx("api-ms-win-gaming-experience-l1-1-0.dll",IntPtr.Zero,0x800);
   if(module==IntPtr.Zero)return "fseApi=False";
   IntPtr supported=GetProcAddress(module,"IsGamingFullScreenExperienceSupported"),active=GetProcAddress(module,"IsGamingFullScreenExperienceActive");
   if(supported==IntPtr.Zero||active==IntPtr.Zero)return "fseApi=False";
   GamingFlag readSupported=(GamingFlag)Marshal.GetDelegateForFunctionPointer(supported,typeof(GamingFlag));
   GamingFlag readActive=(GamingFlag)Marshal.GetDelegateForFunctionPointer(active,typeof(GamingFlag));
   bool available=readSupported()!=0;
   return "fseApi=True supported="+available+" active="+(available&&readActive()!=0);
  } catch {return "fseApi=unknown";}
  finally {if(module!=IntPtr.Zero)FreeLibrary(module);}
 }
}
"@
}
function Get-BootSnapshot([switch]$XboxOnly) {
    $xbox=@(Get-BootXboxTargets)
    if($XboxOnly){return [pscustomobject]@{Xbox=$xbox}}
    $steamRunning=$false
    $owners=@{}
    foreach($process in @(Get-Process -Name 'Steam','steamwebhelper' -ErrorAction SilentlyContinue|Where-Object {$_.SessionId -eq $script:session})){
        if($process.ProcessName -ieq 'Steam'){$steamRunning=$true;continue}
        if($process.ProcessName -ine 'steamwebhelper'){continue}
        try{if($script:steamRoot -and $process.Path.StartsWith(($script:steamRoot+'\bin\cef\'),[StringComparison]::OrdinalIgnoreCase)){$owners[[uint32]$process.Id]=$process.StartTime.ToUniversalTime().ToFileTimeUtc()}}catch{}
    }
    $found=[pscustomobject]@{Hwnd=[IntPtr]::Zero;Pid=0;Birth=0L}
    $callback=[YmBootWindow+Callback]{param($handle,$unused)
        if(-not [YmBootWindow]::IsWindowVisible($handle)){return $true}
        $owner=[uint32]0;[YmBootWindow]::GetWindowThreadProcessId($handle,[ref]$owner)|Out-Null
        if(-not $owners.ContainsKey($owner)){return $true}
        $name=[Text.StringBuilder]::new(128);[YmBootWindow]::GetClassName($handle,$name,128)|Out-Null
        $style=[YmBootWindow]::GetWindowLongPtr($handle,-16).ToInt64();$ex=[YmBootWindow]::GetWindowLongPtr($handle,-20).ToInt64()
        if($name.ToString() -eq 'SDL_app' -and ($ex -band 0x40000) -and -not ($style -band 0x40000)){$found.Hwnd=$handle;$found.Pid=$owner;$found.Birth=$owners[$owner];return $false}
        return $true
    }
    [YmBootWindow]::EnumWindows($callback,[IntPtr]::Zero)|Out-Null
    $script:steamWindow=$found.Hwnd;$script:steamWindowPid=$found.Pid;$script:steamWindowBirth=$found.Birth
    [pscustomobject]@{Xbox=$xbox;SteamRunning=$steamRunning;SteamWindow=($found.Hwnd -ne [IntPtr]::Zero)}
}
function Get-SteamFocusTarget {
    $handle=$script:steamWindow
    if($handle -eq [IntPtr]::Zero -or -not [YmBootWindow]::IsWindow($handle) -or -not [YmBootWindow]::IsWindowVisible($handle)){return $null}
    $owner=[uint32]0;[YmBootWindow]::GetWindowThreadProcessId($handle,[ref]$owner)|Out-Null
    if(-not $owner -or $owner -ne $script:steamWindowPid){return $null}
    $process=$null
    try {
        $process=Get-Process -Id $owner -ErrorAction Stop
        if($process.SessionId -ne $script:session -or $process.ProcessName -ine 'steamwebhelper' -or -not $script:steamRoot){return $null}
        if(-not $process.Path.StartsWith(($script:steamRoot+'\bin\cef\'),[StringComparison]::OrdinalIgnoreCase)){return $null}
        if($process.StartTime.ToUniversalTime().ToFileTimeUtc() -ne $script:steamWindowBirth){return $null}
        $name=[Text.StringBuilder]::new(128);[YmBootWindow]::GetClassName($handle,$name,128)|Out-Null
        $style=[YmBootWindow]::GetWindowLongPtr($handle,-16).ToInt64();$ex=[YmBootWindow]::GetWindowLongPtr($handle,-20).ToInt64()
        if($name.ToString() -ne 'SDL_app' -or -not ($ex -band 0x40000) -or ($style -band 0x40000)){return $null}
        [pscustomobject]@{Hwnd=$handle;Pid=$owner;Birth=$script:steamWindowBirth}
    }catch{return $null}finally{if($process){$process.Dispose()}}
}
function Get-BootForeground {
    $handle=[YmBootWindow]::GetForegroundWindow();$owner=[uint32]0;$name='unknown';$class=''
    if($handle -ne [IntPtr]::Zero){
        [YmBootWindow]::GetWindowThreadProcessId($handle,[ref]$owner)|Out-Null
        $buffer=[Text.StringBuilder]::new(128);[YmBootWindow]::GetClassName($handle,$buffer,128)|Out-Null;$class=$buffer.ToString()
    }
    $process=$null
    try{if($owner){$process=Get-Process -Id $owner -ErrorAction Stop;$name=$process.ProcessName}}catch{}finally{if($process){$process.Dispose()}}
    [pscustomobject]@{Hwnd=$handle;Pid=$owner;Name=$name;Class=$class}
}
function New-BootFocusState([long]$StartedAt) {
    @{StartedAt=$StartedAt;LastRequestAt=-3000L;LastLogAt=-5000L;LastSignature='';Requests=0;Losses=0;WasConfirmed=$false}
}
function Request-SteamActivation($Target) {
    # Windows window commands only: target the existing, verified Steam HWND.
    # Activate and focus are separate operations, even when Steam is already in front.
    $tool='C:\SOFT\NirCmd\nircmd.exe'
    if(-not [IO.File]::Exists($tool)){Write-BootLog 'steam-focus-command-failed' 'reason=nircmd-missing';return $false}
    foreach($action in @('activate','focus')){
        $current=Get-SteamFocusTarget
        if($null -eq $current -or $current.Hwnd -ne $Target.Hwnd -or $current.Pid -ne $Target.Pid -or $current.Birth -ne $Target.Birth){return $false}
        try{
            $reply=Start-Quiet $tool ('win '+$action+' handle 0x'+$Target.Hwnd.ToInt64().ToString('X')) -Capture
            if($reply.Code -ne 0){Write-BootLog 'steam-focus-command-failed' ('action='+$action+' code='+$reply.Code+' detail='+$reply.Text);return $false}
        }catch{Write-BootLog 'steam-focus-command-failed' ('action='+$action+' error='+$_.Exception.Message);return $false}
    }
    return $true
}
function Invoke-SteamFocus($P,[int]$Check,[string]$Stage) {
    $state=$P.State;$now=& $P.Now
    $target=$null;$before=$null;$after=$null;$requested=$false;$submitted=$false;$confirmed=$false
    $reason='target-unavailable';$context='fseApi=unknown';$keyboardKnown=$false;$keyboardMatches=$false;$keyboardHwnd=0L;$keyboardPid=0
    try {
        $target=& $P.Target;$before=& $P.Foreground;$after=$before
        if($null -ne $target){
            if(($now-$state.StartedAt) -ge 60000){$reason='startup-ended'}
            elseif($state.Requests -ge 1){$reason='handoff-already-submitted'}
            else {
                # Revalidate immediately before dispatch. Submission is not a focus receipt.
                $current=& $P.Target
                if($null -ne $current -and $current.Hwnd -eq $target.Hwnd -and $current.Pid -eq $target.Pid -and $current.Birth -eq $target.Birth){
                    $requested=$true;$state.LastRequestAt=$now;$state.Requests++
                    $submitted=[bool](& $P.Request $target);& $P.Wait
                    $reason='foreground-not-confirmed'
                }else{$reason='target-retired'}
            }
            $current=& $P.Target;$after=& $P.Foreground
            if($null -ne $current -and $current.Hwnd -eq $target.Hwnd -and $current.Pid -eq $target.Pid -and $current.Birth -eq $target.Birth){
                $keyboard=& $P.KeyboardFocus $target.Hwnd
                $keyboardKnown=[bool]$keyboard.Known;$keyboardMatches=[bool]$keyboard.Matches;$keyboardHwnd=$keyboard.Hwnd;$keyboardPid=$keyboard.Pid
                if($after.Hwnd -eq $target.Hwnd -and $after.Pid -eq $target.Pid){
                    if($keyboardKnown -and $keyboardMatches){$confirmed=$true;if($reason -notin @('startup-ended','handoff-already-submitted')){$reason='windows-focus-confirmed'}}
                    elseif($reason -notin @('startup-ended','handoff-already-submitted')){$reason='keyboard-focus-not-confirmed'}
                }
            }
        }
    }catch{$reason='focus-check-failed'}
    if($state.WasConfirmed -and -not $confirmed){$state.Losses++}
    $state.WasConfirmed=$confirmed
    $targetText=if($target){'0x'+$target.Hwnd.ToInt64().ToString('X')+'/'+$target.Pid}else{'none'}
    $beforeText=if($before){'0x'+$before.Hwnd.ToInt64().ToString('X')+'/'+$before.Pid}else{'unknown'}
    $afterText=if($after){'0x'+$after.Hwnd.ToInt64().ToString('X')+'/'+$after.Pid}else{'unknown'}
    $signature=$targetText+'|'+$afterText+'|'+$reason
    if($requested -or $signature -ne $state.LastSignature -or ($now-$state.LastLogAt) -ge 5000){
        try{$context=& $P.Context}catch{}
        $frontName=if($after -and $after.Name){$after.Name}else{'unknown'}
        $frontClass=if($after){$after.Class}else{''}
        & $P.Log 'steam-focus' ('check='+$Check+' stage='+$Stage+' route=windows-nircmd-activate-focus target='+$targetText+' before='+$beforeText+' after='+$afterText+' foregroundName='+$frontName+' foregroundClass='+$frontClass+' requested='+$requested+' submitted='+$submitted+' foregroundConfirmed='+[bool]($target -and $after -and $after.Hwnd -eq $target.Hwnd -and $after.Pid -eq $target.Pid)+' keyboardFocusKnown='+$keyboardKnown+' keyboardFocusMatches='+$keyboardMatches+' keyboardFocusHwnd='+$keyboardHwnd+' keyboardFocusPid='+$keyboardPid+' confirmed='+$confirmed+' reason='+$reason+' requests='+$state.Requests+' losses='+$state.Losses+' '+$context)
        $state.LastLogAt=$now;$state.LastSignature=$signature
    }
    return $confirmed
}
function Focus-Steam([int]$Check,[string]$Stage) {
    if(-not $script:bootFocusStates.ContainsKey($Stage)){$script:bootFocusStates[$Stage]=New-BootFocusState $script:bootClock.ElapsedMilliseconds}
    $ports=@{
        State=$script:bootFocusStates[$Stage];Now={$script:bootClock.ElapsedMilliseconds}
        Target={Get-SteamFocusTarget};Foreground={Get-BootForeground}
        Request={param($Target)Request-SteamActivation $Target}
        KeyboardFocus={param($H)[YmBootWindow]::ReadKeyboardFocus($H)}
        Wait={Start-Sleep -Milliseconds 120};Context={[YmBootWindow]::GamingContext()}
        Log={param($E,$D)Write-BootLog $E $D}
    }
    Invoke-SteamFocus $ports $Check $Stage
}
function Set-BootAffinity {
    foreach($name in @('Steam++','Steam++.Accelerator')){
        foreach($p in @(Get-Process -Name $name -ErrorAction SilentlyContinue|Where-Object {$_.SessionId -eq $script:session})){
            try{$p.ProcessorAffinity=[IntPtr]0xA0}catch{Write-BootLog 'affinity-skipped' ($name+' '+$_.Exception.Message)}
        }
    }
}
function Initialize-BootProcessApi {
    Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.IO;
public static class YmBootProcess {
 public class Row { public int Id,ParentId,Session=-1,Error; public long Birth; public string Name="",Path="",Package="",Family="",AppId="",User=""; public bool Readable; }
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] private struct Entry { public uint Size,Usage,Id; public IntPtr Heap; public uint Module,Threads,Parent; public int Priority; public uint Flags; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)] public string Name; }
 [DllImport("kernel32.dll",SetLastError=true)] private static extern IntPtr CreateToolhelp32Snapshot(uint flags,uint id);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern bool Process32FirstW(IntPtr h,ref Entry e);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern bool Process32NextW(IntPtr h,ref Entry e);
 [DllImport("kernel32.dll",SetLastError=true)] private static extern IntPtr OpenProcess(uint access,bool inherit,int id);
 [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll",SetLastError=true)] private static extern bool GetProcessTimes(IntPtr h,out long birth,out long exit,out long kernel,out long user);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern bool QueryFullProcessImageName(IntPtr h,uint flags,StringBuilder text,ref int size);
 [DllImport("kernel32.dll",SetLastError=true)] private static extern bool ProcessIdToSessionId(int id,out int session);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] private static extern int GetPackageFullName(IntPtr h,ref uint size,StringBuilder text);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] private static extern int GetPackageFamilyName(IntPtr h,ref uint size,StringBuilder text);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] private static extern int GetApplicationUserModelId(IntPtr h,ref uint size,StringBuilder text);
 [DllImport("advapi32.dll",SetLastError=true)] private static extern bool OpenProcessToken(IntPtr h,uint access,out IntPtr token);
 [DllImport("kernel32.dll",SetLastError=true)] private static extern bool TerminateProcess(IntPtr h,uint code);
 [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr h,uint ms);
 [ComImport,Guid("F27C3930-8029-4AD1-94E3-3DBA417810C1"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] private interface PackageDebug {
  [PreserveSig]int EnableDebugging([MarshalAs(UnmanagedType.LPWStr)]string p,[MarshalAs(UnmanagedType.LPWStr)]string d,IntPtr e);
  [PreserveSig]int DisableDebugging([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int Suspend([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int Resume([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int TerminateAllProcesses([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int SetTargetSessionId(uint session);
  [PreserveSig]int EnumerateBackgroundTasks([MarshalAs(UnmanagedType.LPWStr)]string p,out uint count,out IntPtr ids,out IntPtr names);
  [PreserveSig]int ActivateBackgroundTask(IntPtr task);
  [PreserveSig]int StartServicing([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int StopServicing([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int StartSessionRedirection([MarshalAs(UnmanagedType.LPWStr)]string p,uint session);
  [PreserveSig]int StopSessionRedirection([MarshalAs(UnmanagedType.LPWStr)]string p);
  [PreserveSig]int GetPackageExecutionState([MarshalAs(UnmanagedType.LPWStr)]string p,out int state);
  [PreserveSig]int RegisterForPackageStateChanges([MarshalAs(UnmanagedType.LPWStr)]string p,IntPtr notification,out uint cookie);
  [PreserveSig]int UnregisterForPackageStateChanges(uint cookie);
 }
 public static Row[] Inventory() {
  IntPtr h=CreateToolhelp32Snapshot(2,0); if(h==new IntPtr(-1))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  try {var rows=new List<Row>();var e=new Entry();e.Size=(uint)Marshal.SizeOf(typeof(Entry));if(Process32FirstW(h,ref e))do{rows.Add(new Row{Id=(int)e.Id,ParentId=(int)e.Parent,Name=e.Name});e.Size=(uint)Marshal.SizeOf(typeof(Entry));}while(Process32NextW(h,ref e));return rows.ToArray();}finally{CloseHandle(h);}
 }
 private static Row ReadHandle(IntPtr h,int id){
  var r=new Row{Id=id};long exit,kernel,user;int session;GetProcessTimes(h,out r.Birth,out exit,out kernel,out user);if(ProcessIdToSessionId(id,out session))r.Session=session;
  var text=new StringBuilder(32768);int length=text.Capacity;if(!QueryFullProcessImageName(h,0,text,ref length)){r.Error=Marshal.GetLastWin32Error();return r;}r.Path=text.ToString();r.Name=Path.GetFileName(r.Path);r.Readable=r.Birth>0&&r.Session>=0;
  uint n=2048;var package=new StringBuilder((int)n);if(GetPackageFullName(h,ref n,package)==0)r.Package=package.ToString();n=2048;package=new StringBuilder((int)n);if(GetPackageFamilyName(h,ref n,package)==0)r.Family=package.ToString();n=2048;package=new StringBuilder((int)n);if(GetApplicationUserModelId(h,ref n,package)==0)r.AppId=package.ToString();
  IntPtr token;if(OpenProcessToken(h,8,out token)){try{using(var identity=new WindowsIdentity(token)){if(identity.User!=null)r.User=identity.User.Value;}}catch{}finally{CloseHandle(token);}}return r;
 }
 public static Row Read(int id){IntPtr h=OpenProcess(0x1000,false,id);if(h==IntPtr.Zero)return new Row{Id=id,Error=Marshal.GetLastWin32Error()};try{return ReadHandle(h,id);}finally{CloseHandle(h);}}
 public static bool ExactXbox(Row r,int session){return r!=null&&r.Readable&&r.Session==session&&(String.Equals(r.Name,"XboxPcApp.exe",StringComparison.OrdinalIgnoreCase)||String.Equals(r.Name,"XboxPcAppCE.exe",StringComparison.OrdinalIgnoreCase)||String.Equals(r.Name,"XboxPcAppFT.exe",StringComparison.OrdinalIgnoreCase));}
 public static bool TrustedPackage(Row r,int session,string sid){return ExactXbox(r,session)&&!String.IsNullOrEmpty(sid)&&r.User==sid&&String.Equals(r.Family,"Microsoft.GamingApp_8wekyb3d8bbwe",StringComparison.OrdinalIgnoreCase)&&r.Package.StartsWith("Microsoft.GamingApp_",StringComparison.OrdinalIgnoreCase)&&r.Package.EndsWith("__8wekyb3d8bbwe",StringComparison.OrdinalIgnoreCase);}
 public static string StopExact(int id,long birth,int session){IntPtr h=OpenProcess(0x101001,false,id);if(h==IntPtr.Zero)return "open-failed win32="+Marshal.GetLastWin32Error();try{var r=ReadHandle(h,id);if(!ExactXbox(r,session)||r.Birth!=birth)return "identity-changed;not-terminated";if(!TerminateProcess(h,1))return "terminate-failed win32="+Marshal.GetLastWin32Error();return "terminate-requested exited="+(WaitForSingleObject(h,100)==0);}finally{CloseHandle(h);}}
 public static string StopPackage(int id,long birth,int session,string package,string sid){var r=Read(id);if(!TrustedPackage(r,session,sid)||r.Birth!=birth||r.Package!=package)return "package-identity-rejected";if(!YmBootSessions.SingleSession(session))return "package-other-or-unknown-session-rejected";object instance=null;try{instance=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("B1AEC16F-2383-4852-B0E9-8F0B1DC66B4D")));var api=(PackageDebug)instance;int selected=api.SetTargetSessionId((uint)session);if(selected<0)return "package-session-hr=0x"+selected.ToString("X8");r=Read(id);if(!TrustedPackage(r,session,sid)||r.Birth!=birth||r.Package!=package)return "package-identity-retired";int hr=api.TerminateAllProcesses(package);return "package-stop-hr=0x"+hr.ToString("X8")+";absence-requires-followup";}catch(Exception e){return "package-stop-exception hr=0x"+e.HResult.ToString("X8");}finally{if(instance!=null)Marshal.FinalReleaseComObject(instance);}}
}
public static class YmBootSessions {
 [StructLayout(LayoutKind.Sequential)] private struct Session { public int Id; public IntPtr Name; public int State; }
 [DllImport("wtsapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern bool WTSEnumerateSessions(IntPtr server,int reserved,int version,out IntPtr sessions,out int count);
 [DllImport("wtsapi32.dll")] private static extern void WTSFreeMemory(IntPtr memory);
 public static bool SingleSession(int session){IntPtr rows;int count;if(!WTSEnumerateSessions(IntPtr.Zero,0,1,out rows,out count))return false;try{int size=Marshal.SizeOf(typeof(Session));bool found=false;for(int i=0;i<count;i++){var row=(Session)Marshal.PtrToStructure(IntPtr.Add(rows,size*i),typeof(Session));if(row.Id==session)found=true;if(row.Id>0&&row.Id!=session)return false;}return found;}finally{WTSFreeMemory(rows);}}
}

"@
}
function Read-BootProcess([int]$Id) { [YmBootProcess]::Read($Id) }
function Get-BootXboxTargets {
    $script:xboxInventory=@([YmBootProcess]::Inventory())
    $script:xboxParents=@{}
    foreach($entry in $script:xboxInventory){$script:xboxParents[$entry.Id]=$entry}
    foreach($entry in $script:xboxInventory){
        if($entry.Name -notin @('XboxPcApp.exe','XboxPcAppCE.exe','XboxPcAppFT.exe')){continue}
        $row=Read-BootProcess $entry.Id
        if($row.Session -eq $script:session -or (-not $row.Readable -and $row.Session -lt 0)){
            $row.ParentId=$entry.ParentId
            if(-not $row.Name){$row.Name=$entry.Name}
            $row
        }
    }
}
function Get-BootProcessLineage($Target) {
    $chain=@();$seen=@{};$parentId=[int]$Target.ParentId;$childBirth=[long]$Target.Birth
    for($depth=0;$depth -lt 4 -and $parentId -gt 0;$depth++){
        if($seen.ContainsKey($parentId)){break};$seen[$parentId]=$true
        $parent=Read-BootProcess $parentId
        # A reused parent PID cannot become a source attribution or a kill target.
        $relation=if(-not $parent.Readable){'unreadable'}elseif($childBirth -gt 0 -and $parent.Birth -gt $childBirth){'parent-pid-reused'}else{'snapshot-parent;not-restart-owner-proof'}
        $chain+=[pscustomobject]@{pid=$parentId;birth=$parent.Birth;name=$parent.Name;path=$parent.Path;package=$parent.Package;session=$parent.Session;relation=$relation;error=$parent.Error}
        if($relation -ne 'snapshot-parent;not-restart-owner-proof' -or -not $script:xboxParents.ContainsKey($parentId)){break}
        $childBirth=$parent.Birth;$parentId=$script:xboxParents[$parentId].ParentId
    }
    return $chain
}
function Invoke-BootPackageStop($Target) {
    # Run COM in an owned hidden helper; Start-Quiet bounds and retires that helper.
    $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((@{id=$Target.Id;birth=$Target.Birth;session=$script:session;package=$Target.Package;sid=$script:bootUserSid}|ConvertTo-Json -Compress)))
    $command='function Initialize-BootProcessApi {'+${function:Initialize-BootProcessApi}.ToString()+"}`r`nInitialize-BootProcessApi`r`n"+
        '$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('''+$payload+'''))|ConvertFrom-Json;[YmBootProcess]::StopPackage([int]$t.id,[long]$t.birth,[int]$t.session,[string]$t.package,[string]$t.sid)'
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
    Start-Quiet (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand '+$encoded) -Capture
}
function Close-BootXbox($Processes) {
    $now=$script:bootClock.ElapsedMilliseconds
    foreach($target in @($Processes)){
        if($script:bootClock.ElapsedMilliseconds -ge 60000){break}
        $key=[string]$target.Id+':'+$target.Birth
        if(-not $script:xboxSeen.ContainsKey($key)){
            $script:xboxSeen[$key]=1;$script:xboxObserved++
            $detail=[ordered]@{pid=$target.Id;birth=$target.Birth;session=$target.Session;name=$target.Name;path=$target.Path;package=$target.Package;family=$target.Family;appId=$target.AppId;user=$target.User;readable=$target.Readable;error=$target.Error;observed=$script:xboxObserved;parents=@(Get-BootProcessLineage $target)}
            Write-BootLog 'xbox-observed' ($detail|ConvertTo-Json -Compress -Depth 6)
        }
        if(-not [YmBootProcess]::ExactXbox($target,$script:session)){
            if(-not $script:xboxDenied.ContainsKey($key)){$script:xboxDenied[$key]=$true;Write-BootLog 'xbox-cleanup-refused' ('pid='+$target.Id+' reason=identity-or-session-unverified error='+$target.Error)}
            continue
        }
        $state=$script:xboxAttempts[$key]
        if(-not $state){$state=@{at=-100000L;tries=0};$script:xboxAttempts[$key]=$state}
        if($state.tries -ge 3 -or ($state.tries -gt 0 -and ($now-$state.at) -lt 1000)){continue}
        # Stop the verified GamingApp package at most twice, ten seconds apart.
        # Ordinary per-PID cleanup continues for newly observed known Xbox images.
        $packageState=if($target.Package){$script:xboxPackages[$target.Package]}else{$null}
        if(-not $packageState){$packageState=@{tries=0;at=-100000};if($target.Package){$script:xboxPackages[$target.Package]=$packageState}}
        if([YmBootProcess]::TrustedPackage($target,$script:session,$script:bootUserSid) -and $packageState.tries -lt 2 -and ($now-$packageState.at) -ge 10000){
            $packageState.tries++;$packageState.at=$now
            $result=Invoke-BootPackageStop $target
            Write-BootLog 'xbox-package-stop' ('package='+$target.Package+' sourcePid='+$target.Id+' attempt='+$packageState.tries+' helperExit='+$result.Code+' result='+$result.Text)
        }
        $state.tries++;$state.at=$now
        $result=[YmBootProcess]::StopExact($target.Id,$target.Birth,$script:session)
        Write-BootLog 'xbox-pid-stop' ('pid='+$target.Id+' birth='+$target.Birth+' name='+$target.Name+' attempt='+$state.tries+' result='+$result)
    }
}
function Read-BootTail([string]$Path,[int]$Maximum=131072) {
    if(-not [IO.File]::Exists($Path)){return ''}
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    try{
        $offset=[Math]::Max(0,$stream.Length-$Maximum);$stream.Position=$offset
        $reader=[IO.StreamReader]::new($stream,[Text.UTF8Encoding]::new($false),$true,4096,$true)
        try{if($offset -gt 0){$reader.ReadLine()|Out-Null};return $reader.ReadToEnd()}finally{$reader.Dispose()}
    }finally{$stream.Dispose()}
}
function Get-BootInputEvidence($Rows,[int]$OwnerPid,[long]$Birth,[string]$Persona,[switch]$RequireCurrentFrame) {
    $started=$null;$ready=$null;$stopped=$null;$source=$null
    foreach($row in $Rows){
        if($row.pid -ne $OwnerPid){continue}
        $at=[DateTime]::MinValue
        if(-not [DateTime]::TryParse([string]$row.time,[ref]$at) -or $at.ToUniversalTime().ToFileTimeUtc() -lt $Birth){continue}
        switch([string]$row.event){
            'input-host-started' {$started=$row;$ready=$null;$stopped=$null}
            'input-host-fresh-neutral-admission' {if($started -and $row.powerGeneration -eq $started.powerGeneration -and $row.status -eq 'admitted'){$ready=$row}}
            'input-host-stop-request' {$stopped=$row}
            'input-host-stop-result' {$stopped=$row}
            'input-host-persona-transition-requested' {$stopped=$row}
            'input-host-fault-cooldown' {$stopped=$row}
            'input-host-frame-evidence' {$source=$row}
        }
    }
    $accepted=$started -and $ready -and -not $stopped -and $started.persona -eq $Persona -and $started.transportUsable -eq $true
    # A long-running YMCC may have rotated its startup rows. A recent actual ACK
    # from the current owner/run can satisfy local readiness without replaying start.
    $receipt=if($source){$source.frameProof.hostReceipt}else{$null};$recentFrame=$false
    if($receipt -and -not $stopped -and $source.hostSubmission -eq 'frame-accepted' -and $source.powerLifecycle -eq 'ready' -and $receipt.hostAckAccepted -eq $true -and $receipt.persona -eq $Persona -and $receipt.runId -and $receipt.epoch -gt 0){
        $frameTime=[DateTime]::MinValue
        if([DateTime]::TryParse([string]$source.time,[ref]$frameTime)){$age=([DateTime]::Now-$frameTime).TotalMilliseconds;$recentFrame=$age -ge 0 -and $age -le 5000}
    }
    if($RequireCurrentFrame){
        $tupleCurrent=$recentFrame -and $receipt.hostInstanceId -and $receipt.tupleCapturedBeforeRequest -eq $true -and $source.source.live -eq $true -and $source.source.powerGeneration -eq $source.powerGeneration
        if($started){
            $startTime=[DateTime]::MinValue
            $afterStart=[DateTime]::TryParse([string]$started.time,[ref]$startTime) -and $frameTime -ge $startTime
            $tupleCurrent=$tupleCurrent -and $afterStart -and $started.runId -eq $receipt.runId -and $started.epoch -eq $receipt.epoch -and $started.powerGeneration -eq $source.powerGeneration -and $started.boundPersona -eq $receipt.persona -and $started.personaDrift -ne $true
        }
        $accepted=[bool]$tupleCurrent
    }else{$accepted=$accepted -or $recentFrame}

    [pscustomobject]@{state=$(if($accepted){'local-target-admitted'}else{'waiting-current-target'});ready=[bool]$accepted;ownerPid=$OwnerPid;persona=$Persona;runId=$(if($recentFrame){$receipt.runId}elseif($started){$started.runId}else{''});powerGeneration=$(if($recentFrame){$source.powerGeneration}elseif($started){$started.powerGeneration}else{0});lastHostEvent=$(if($stopped){$stopped.event}elseif($ready){$ready.event}elseif($started){$started.event}else{''});source=$(if($source){$source.source}else{$null});steamConsumptionProven=$false}
}
function Get-BootFocusOwnerContext($Rows,$Owners,[string]$Persona) {
    # Launcher/helper processes can share the YeManCC name. Only one live candidate
    # with a current PID/birth-bound accepted-frame receipt may own this handoff.
    $matches=@()
    foreach($owner in @($Owners)){
        try{
            $birth=$owner.StartTime.ToUniversalTime().ToFileTimeUtc()
            $candidate=Get-BootInputEvidence $Rows $owner.Id $birth $Persona -RequireCurrentFrame
            if($candidate.ready){$matches+=,$candidate}
        }catch{}
    }
    if($matches.Count -eq 1){return $matches[0]}
    [pscustomobject]@{state='waiting-current-target';ready=$false;persona=$Persona;owners=@($Owners).Count;receiptOwners=$matches.Count;steamConsumptionProven=$false}
}
function Get-BootInputContext([switch]$RequireCurrentFrame) {
    $now=$script:bootClock.ElapsedMilliseconds
    if($RequireCurrentFrame){if($script:focusInputContext -and ($now-$script:focusInputContextAt) -lt 500){return $script:focusInputContext}}
    elseif($script:inputContext -and ($now-$script:inputContextAt) -lt 1000){return $script:inputContext}
    $context=[pscustomobject]@{state='unavailable';ready=$false;persona='unknown';steamConsumptionProven=$false};$owners=@()
    try{
        $dir=Join-Path $env:LOCALAPPDATA 'YeManCC'
        $settings=[IO.File]::ReadAllText((Get-BootSettingsPath),[Text.Encoding]::UTF8)|ConvertFrom-Json
        $target=$settings.input.outputTarget;$persona=[string]$target.persona
        if($persona -in @('disabled','off','none') -or ($target.buttonMappingEnabled -eq $false -and $target.gyroEnabled -eq $false)){
            $context=[pscustomobject]@{state='not-requested';ready=$true;persona=$persona;steamConsumptionProven=$false}
        }else{
            $owners=@(Get-Process -Name 'YeManCC' -ErrorAction SilentlyContinue|Where-Object {$_.SessionId -eq $script:session})
            if($owners.Count -gt 0 -and ($RequireCurrentFrame -or $owners.Count -eq 1)){
                $rows=@();$files=if($RequireCurrentFrame){@('native-lifecycle.log','virtual-gamepad.log')}else{@('native-lifecycle.log')}
                foreach($file in $files){foreach($line in ((Read-BootTail (Join-Path $dir $file)) -split '\r?\n')){if($line -match '"event"\s*:\s*"input-host-(started|fresh-neutral-admission|stop-request|stop-result|persona-transition-requested|fault-cooldown|frame-evidence)"'){try{$rows+=($line|ConvertFrom-Json)}catch{}}}}
                if($RequireCurrentFrame){$rows=@($rows|Sort-Object {$at=[DateTime]::MinValue;if([DateTime]::TryParse([string]$_.time,[ref]$at)){$at.ToUniversalTime().Ticks}else{0L}})}
                if($RequireCurrentFrame){$context=Get-BootFocusOwnerContext $rows $owners $persona}
                else{$owner=$owners[0];$birth=$owner.StartTime.ToUniversalTime().ToFileTimeUtc();$context=Get-BootInputEvidence $rows $owner.Id $birth $persona}
            }else{$context=[pscustomobject]@{state='ymcc-not-unique-or-starting';ready=$false;persona=$persona;owners=$owners.Count;steamConsumptionProven=$false}}
        }
    }catch{$context=[pscustomobject]@{state='unavailable';ready=$false;persona='unknown';error=$_.Exception.Message;steamConsumptionProven=$false}}finally{foreach($ownerProcess in @($owners)){if($ownerProcess -is [Diagnostics.Process]){$ownerProcess.Dispose()}}}
    if($RequireCurrentFrame){$script:focusInputContext=$context;$script:focusInputContextAt=$now}else{$script:inputContext=$context;$script:inputContextAt=$now};return $context
}
function Write-BootCheckpoint([string]$Stage,$Snapshot) {
    $now=$script:bootClock.ElapsedMilliseconds
    $input=Get-BootInputContext
    $signature=$input.state+':'+$input.persona+':'+$input.ownerPid+':'+$input.lastHostEvent
    if($Stage -in @('poll','prewarm') -and $signature -eq $script:lastInputSignature -and ($now-$script:lastInputLogAt) -lt 5000){return}
    $script:lastInputSignature=$signature;$script:lastInputLogAt=$now
    $front=Get-BootForeground
    $detail=[ordered]@{stage=$Stage;input=$input;foreground=@{hwnd=$front.Hwnd.ToInt64();pid=$front.Pid;name=$front.Name;class=$front.Class};fse=[YmBootWindow]::GamingContext();xboxRemaining=@($Snapshot.Xbox|ForEach-Object {@{pid=$_.Id;birth=$_.Birth;name=$_.Name;path=$_.Path;package=$_.Package;parentId=$_.ParentId}});xboxObserved=$script:xboxObserved;steamRunning=$Snapshot.SteamRunning;steamWindow=$Snapshot.SteamWindow;pipeline=(Get-BootPipelineEvidence);scope='read-only sampled state; not physical identity, key delivery or Steam readiness proof'}
    Write-BootLog 'boot-input-context' ($detail|ConvertTo-Json -Compress -Depth 7)
}
function Complete-BootObservation([string]$Stage,$Snapshot) {
    Write-BootCheckpoint $Stage $Snapshot
    Write-BootLog 'xbox-cleanup-result' (([ordered]@{stage=$Stage;remaining=@($Snapshot.Xbox|ForEach-Object {@{pid=$_.Id;name=$_.Name;birth=$_.Birth}});observed=$script:xboxObserved;noKnownImagesObserved=(@($Snapshot.Xbox).Count -eq 0);packageAttempts=@($script:xboxPackages.GetEnumerator()|ForEach-Object {@{package=$_.Key;attempts=$_.Value.tries}});fse=[YmBootWindow]::GamingContext();scope='snapshot-only; not persistent Xbox/FSE removal'}|ConvertTo-Json -Compress -Depth 5))
}
function Invoke-BootInputWarmup($P) {
    # Compatibility entry name; one read-only observation, never a launch gate.
    # A false/unknown local receipt remains diagnostic and cannot delay Steam.
    $start=& $P.Now;$context=& $P.InputContext
    & $P.Log 'input-prewarm' ('stage=observe-only policy=BAT-STEAM-EARLY-LAUNCH-20261024-R1 elapsedMs='+((& $P.Now)-$start)+' state='+$context.state+' localReady='+$context.ready+' limitMs=0 launchBlocked=False steamConsumptionProven=False')
}
function Get-BootXInputEvidence($Row) {
    $physical=[ordered]@{time=$Row.time;pid=$Row.pid;source=$Row.source;connected=$Row.connected;slot=$Row.primarySlot;admittedMask=$Row.admittedMask;buttons=$Row.buttonMask;lx=$Row.leftX;ly=$Row.leftY;rx=$Row.rightX;ry=$Row.rightY;lt=$Row.leftTrigger;rt=$Row.rightTrigger}
    $v1=$Row.PSObject.Properties['xinputDefaultSlotContextV1']
    $v2=$Row.PSObject.Properties['xinputDefaultSlotContextV2']
    $v3=$Row.PSObject.Properties['xinputDefaultSlotContextV3']
    if($v3){
        $marker=$v3.Value
        $valid=($marker -is [int] -or $marker -is [long]) -and $marker -eq 1 -and -not ($v1 -or $v2) -and $Row.connected -is [bool]
        foreach($name in @('connectedMask','primarySlot','multipleActive','specialXbox','rogRawInputSubstitution','inputSlotPolicy','admittedMask','source')){
            if($null -ne $Row.PSObject.Properties[$name]){$valid=$false}
        }
        if($valid){
            $physical.slot=0
            $physical.admittedMask=[int]$Row.connected
            $physical.source=if($Row.connected){'xinput'}else{'none'}
        }
        $physical.slotEncoding=if($valid){'restored'}else{'invalid-or-conflicting'}
    }elseif($v1 -or $v2){
        $marker=if($v1){$v1.Value}else{$v2.Value}
        $valid=($marker -is [int] -or $marker -is [long]) -and $marker -eq 1 -and -not ($v1 -and $v2) -and
            $Row.connected -is [bool] -and ($Row.admittedMask -is [int] -or $Row.admittedMask -is [long]) -and
            $Row.admittedMask -eq [int]$Row.connected -and $Row.source -is [string] -and
            $Row.source -ceq $(if($Row.connected){'xinput'}else{'none'})
        foreach($name in @('connectedMask','primarySlot','multipleActive','specialXbox','rogRawInputSubstitution')){
            if($null -ne $Row.PSObject.Properties[$name]){$valid=$false}
        }
        if($v1 -and ($Row.inputSlotPolicy -isnot [string] -or $Row.inputSlotPolicy -cne 'single-lowest-connected-slot')){$valid=$false}
        if($v2 -and $null -ne $Row.PSObject.Properties['inputSlotPolicy']){$valid=$false}
        if($valid){$physical.slot=0}
        $physical.slotEncoding=if($valid){'restored'}else{'invalid-or-conflicting'}
    }
    if($null -ne $Row.PSObject.Properties['xinputAnalogZeroMaskV1']){
        $mask=$Row.xinputAnalogZeroMaskV1
        $valid=($mask -is [int] -or $mask -is [long]) -and $mask -ge 1 -and $mask -le 63
        $names=@('leftTrigger','rightTrigger','leftX','leftY','rightX','rightY')
        $output=@('lt','rt','lx','ly','rx','ry')
        if($valid){
            for($i=0;$i -lt $names.Count;$i++){
                $field=$Row.PSObject.Properties[$names[$i]]
                if($mask -band (1 -shl $i)){
                    if($null -ne $field){$valid=$false;break}
                }elseif($null -eq $field -or -not ($field.Value -is [int] -or $field.Value -is [long])){$valid=$false;break}
            }
        }
        if($valid){for($i=0;$i -lt $names.Count;$i++){if($mask -band (1 -shl $i)){$physical[$output[$i]]=0}}}
        $physical.analogEncoding=if($valid){'restored'}else{'invalid-or-conflicting'}
    }
    return $physical
}
function Get-BootPipelineEvidence {
    $result=[ordered]@{physical=$null;publication=$null;sdk=$null;errors=@()}
    $dir=Join-Path $env:LOCALAPPDATA 'YeManCC'
    foreach($file in @('native-detail.log','focus-trace.log','input-host-cost.log')){
        try{
            $tail=Read-BootTail (Join-Path $dir $file) 262144
            $lines=$tail -split '\r?\n'
            for($index=$lines.Length-1;$index -ge 0;$index--){
                $line=$lines[$index]
                if($file -eq 'native-detail.log' -and $line -notmatch '"gamepad-xinput-input"'){continue}
                if($file -eq 'focus-trace.log' -and $line -notmatch '"input-signal-activity"'){continue}
                if($file -eq 'input-host-cost.log' -and $line -notmatch '"steamDeckPadSubmissions"'){continue}
                try{$row=$line|ConvertFrom-Json}catch{continue}
                if($file -eq 'native-detail.log'){
                    if($row.event -cne 'gamepad-xinput-input'){continue}
                    $result.physical=Get-BootXInputEvidence $row
                }elseif($file -eq 'focus-trace.log'){
                    $result.publication=[ordered]@{time=$row.time;pid=$row.writerPid;runId=$row.hostRunId;epoch=$row.hostEpoch;physical=$row.physicalBeforePublication;attempted=$row.actualSubmitAttempts;accepted=$row.hostAcceptedContent;rejected=$row.hostRejectedAttempts}
                }else{
                    $report=$row.steamDeckPadSubmissions
                    $result.sdk=[ordered]@{atUnixMs=$row.t;hostPid=$row.writerPid;hostInstanceId=$row.hostInstanceId;runId=$row.runId;epoch=$row.epoch;reports=$report.Reports;edges=$report.Edges;omitted=$report.OmittedRows;entries=$report.Entries;lastReport=$report.LastSuccessfulReport;cachedTransport=$row.usbipTransport.snapshot;scope='cumulative report edge ring; deduplicate command/sample; not USB or Steam consumption'}
                }
                break
            }
        }catch{$result.errors+=($file+':'+$_.Exception.Message)}
    }
    return $result
}
function Invoke-BootDiagnosticTail($P) {
    # Existing bounded tail observes late recovery and the two startup milestones.
    # Cleanup and application launches stay finished; each focus milestone runs once.
    $begin=& $P.Now
    for($round=1;$round -le 6 -and ((& $P.Now)-$begin) -lt 60000;$round++){
        & $P.Wait
        $snapshot=& $P.Snapshot
        Invoke-BootFocusMilestones $P $snapshot
        & $P.Checkpoint 'post-boot' $snapshot
    }
    & $P.Log 'boot-diagnostics-complete' ('elapsedMs='+((& $P.Now)-$begin)+' cleanup=False applicationLaunch=False focusMaximum=2')
}

function Get-BootSettingsPath {
    if([string]::IsNullOrWhiteSpace($env:YEMAN_STARTUP_SOURCE)){throw 'startup-source-unavailable'}
    return [IO.Path]::Combine([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($env:YEMAN_STARTUP_SOURCE)),'yeman-settings.json')
}
function Assert-BootSteamConfigKeys($Object,[string[]]$Names) {
    # PowerShell resolves properties case-insensitively; the settings readers do not.
    foreach($name in $Names) {
        $property=$Object.PSObject.Properties[$name]
        if($null -ne $property -and $property.Name -cne $name){throw 'startup-settings-key-case-invalid'}
    }
}
function Assert-BootSteamSettingsVersion($Settings) {
    # Keep these admission bounds aligned with settings-baseline.json and the native reader.
    $schema=$Settings.PSObject.Properties['schemaVersion']
    if($null -ne $schema -and ($schema.Value -isnot [ValueType] -or $schema.Value -is [bool] -or $schema.Value -notin @(0,1))) {
        throw 'startup-settings-schema-unsupported'
    }
    $entry=$Settings.PSObject.Properties['configurationBaseline']
    if($null -eq $entry){return}
    $stamp=$entry.Value
    if($null -eq $stamp -or $stamp.GetType().FullName -ne 'System.Management.Automation.PSCustomObject') {
        throw 'startup-settings-baseline-unsupported'
    }
    Assert-BootSteamConfigKeys $stamp @('id','revision','legacyImported')
    if($stamp.id -isnot [string] -or $stamp.id -cne 'ymcc-settings' -or
       $stamp.revision -isnot [ValueType] -or $stamp.revision -is [bool] -or $stamp.revision -ne 1 -or
       $stamp.legacyImported -isnot [bool] -or -not $stamp.legacyImported) {
        throw 'startup-settings-baseline-unsupported'
    }
}
function Get-BootSteamAdmission($Settings) {
    if($null -eq $Settings -or $Settings.GetType().FullName -ne 'System.Management.Automation.PSCustomObject'){throw 'startup-settings-invalid'}
    Assert-BootSteamConfigKeys $Settings @('schemaVersion','configurationBaseline','extensions')
    Assert-BootSteamSettingsVersion $Settings
    $extensions=$Settings.PSObject.Properties['extensions']
    if($null -eq $extensions){return [pscustomobject]@{Allowed=$false;Mode='global';Reason='unconfigured-global'}}
    if($null -eq $extensions.Value -or $extensions.Value.GetType().FullName -ne 'System.Management.Automation.PSCustomObject'){throw 'startup-extensions-invalid'}
    Assert-BootSteamConfigKeys $extensions.Value @('bootModes')
    $entry=$extensions.Value.PSObject.Properties['bootModes']
    if($null -eq $entry -or $null -eq $entry.Value){return [pscustomobject]@{Allowed=$false;Mode='global';Reason='unconfigured-global'}}
    $mode=$entry.Value
    if($mode.GetType().FullName -ne 'System.Management.Automation.PSCustomObject'){throw 'startup-mode-invalid'}
    if(@($mode.PSObject.Properties).Count -eq 0){return [pscustomobject]@{Allowed=$false;Mode='global';Reason='unconfigured-global'}}
    Assert-BootSteamConfigKeys $mode @('schema','revision','current','bootEnabled','boot','preparation')
    if($mode.schema -isnot [ValueType] -or $mode.schema -is [bool] -or $mode.schema -ne 1){throw 'startup-mode-schema-invalid'}
    $revision=$mode.PSObject.Properties['revision']
    if($null -ne $revision -and ($revision.Value -isnot [ValueType] -or $revision.Value -is [bool] -or
       $revision.Value -lt 0 -or $revision.Value -gt 9007199254740991 -or [Math]::Truncate([double]$revision.Value) -ne $revision.Value)) {
        throw 'startup-mode-revision-invalid'
    }
    $current=$mode.PSObject.Properties['current']
    if($null -ne $current -and ($current.Value -isnot [string] -or $current.Value -cnotin @('global','xbox','steam','xbox-steam'))) {
        throw 'startup-mode-current-invalid'
    }
    $enabled=$mode.PSObject.Properties['bootEnabled']
    if($null -ne $enabled -and $enabled.Value -isnot [bool]){throw 'startup-mode-enabled-invalid'}
    $selected=$mode.PSObject.Properties['boot']
    $name=if($null -eq $selected){'global'}else{$selected.Value}
    if($name -isnot [string] -or $name -cnotin @('global','xbox','steam','xbox-steam')){throw 'startup-mode-name-invalid'}
    if($null -ne $enabled -and -not $enabled.Value){return [pscustomobject]@{Allowed=$false;Mode='global';Reason='disabled-scene-global'}}
    $allowed=$name -cin @('steam','xbox-steam')
    return [pscustomobject]@{Allowed=$allowed;Mode=$name;Reason=$(if($allowed){'selected-steam-mode'}else{'selected-non-steam-mode'})}
}
function Read-BootSteamSettingsText([string]$File) {
    # Use the same size limit as settings-baseline.json. Read from the handle
    # we measured; an atomic replacement does not change that handle's bytes.
    $stream=[IO.File]::Open($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::Read -bor [IO.FileShare]::Delete))
    try {
        $length=$stream.Length
        if($length -gt 4194304){throw 'startup-settings-too-large'}
        $bytes=[byte[]]::new([int]$length)
        for($offset=0;$offset -lt $bytes.Length;$offset+=$count){
            $count=$stream.Read($bytes,$offset,$bytes.Length-$offset)
            if($count -eq 0){throw 'startup-settings-incomplete'}
        }
        if($stream.ReadByte() -ne -1){throw 'startup-settings-size-changed'}
    } finally {$stream.Dispose()}
    $start=0
    if($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191){$start=3}
    return [Text.UTF8Encoding]::new($false,$true).GetString($bytes,$start,$bytes.Length-$start)
}
function Read-BootSteamAdmission {
    param([switch]$CaptureRequest,$ExpectedRequest)
    $file=Get-BootSettingsPath
    if($PSBoundParameters.ContainsKey('ExpectedRequest') -and ($null -eq $ExpectedRequest -or $ExpectedRequest.SettingsFile -isnot [string] -or
       -not [string]::Equals($file,$ExpectedRequest.SettingsFile,[StringComparison]::OrdinalIgnoreCase))) {
        return [pscustomobject]@{Allowed=$false;Mode='global';Reason='startup-source-changed'}
    }
    # Missing or unreadable settings cannot authorize an advanced launch.
    if(-not [IO.File]::Exists($file)){return [pscustomobject]@{Allowed=$false;Mode='global';Reason='settings-missing-global'}}
    $json=Read-BootSteamSettingsText $file
    # Windows PowerShell enumerates a root array on the pipeline. Require the
    # serialized object root before decoding, so [validSteamDocument] cannot
    # acquire the authority of that single object.
    if($json -notmatch '^\s*\{'){throw 'startup-settings-root-invalid'}
    $settings=ConvertFrom-Json -InputObject $json
    $admission=Get-BootSteamAdmission $settings
    if($admission.Allowed -and ($CaptureRequest -or $PSBoundParameters.ContainsKey('ExpectedRequest'))) {
        $key=Get-BootSteamRequestKey $settings
        if($PSBoundParameters.ContainsKey('ExpectedRequest') -and $key -cne $ExpectedRequest.Key) {
            return [pscustomobject]@{Allowed=$false;Mode=$admission.Mode;Reason='startup-request-changed'}
        }
        if($CaptureRequest){return [pscustomobject]@{Allowed=$true;Mode=$admission.Mode;Reason=$admission.Reason;Request=[pscustomobject]@{SettingsFile=$file;Key=$key}}}
    }
    return $admission
}
function Get-BootSteamRequestKey($Settings) {
    $admission=Get-BootSteamAdmission $Settings
    if(-not $admission.Allowed){return ''}
    # The standalone BAT consumes only the selected Steam boot and the existing
    # selection request identity. Runtime snapshots, receipts, theme/global
    # saves and input ACKs are not launch authority and cannot replace it.
    $mode=$Settings.extensions.bootModes
    $selection=[ordered]@{mode=$admission.Mode;preparation=$null}
    $entry=$mode.PSObject.Properties['preparation']
    if($null -ne $entry) {
        $p=$entry.Value
        if($null -eq $p -or $p.GetType().FullName -ne 'System.Management.Automation.PSCustomObject') {
            throw 'startup-selection-request-invalid'
        }
        Assert-BootSteamConfigKeys $p @('schema','mode','enabled','revision','observedBoot')
        # Admission already validated the document revision; legacy absence means 0.
        $documentRevision=[long]$mode.revision
        if($p.schema -isnot [ValueType] -or $p.schema -is [bool] -or $p.schema -ne 1 -or
           $p.mode -isnot [string] -or $p.mode -cne $admission.Mode -or $p.enabled -isnot [bool] -or -not $p.enabled -or
           $p.revision -isnot [ValueType] -or $p.revision -is [bool] -or $p.revision -lt 0 -or
           $p.revision -gt $documentRevision -or [Math]::Truncate([double]$p.revision) -ne $p.revision -or
           ($null -ne $p.observedBoot -and ($p.observedBoot -isnot [string] -or $p.observedBoot.Length -eq 0 -or $p.observedBoot.Length -gt 500))) {
            throw 'startup-selection-request-invalid'
        }
        $selection.preparation=[ordered]@{revision=[long]$p.revision;observedBoot=$p.observedBoot}
    }
    return ConvertTo-Json -InputObject $selection -Depth 5 -Compress
}
function Invoke-BootSteamDispatch($Request,[Diagnostics.Process]$Process) {
    $mutex=$null;$held=$false;$current=$false;$submitted=$false
    $reason='startup-request-invalid';$errorText='';$cleanupError=''
    try {
        if($null -ne $Request -and $Request.SettingsFile -is [string] -and $Request.Key -is [string] -and $Request.Key.Length -gt 0) {
            $reason='settings-lock-error'
            $mutex=[Threading.Mutex]::new($false,'Local\YeManCC-UnifiedSettings')
            try{$held=$mutex.WaitOne(2000)}catch [Threading.AbandonedMutexException]{$held=$true}
            $reason='settings-lock-timeout'
            if($held) {
                $reason='settings-read-error'
                $admission=Read-BootSteamAdmission -ExpectedRequest $Request
                $reason=$admission.Reason
                $current=$admission.Allowed -eq $true
                if($current) {
                    # Exact final submission boundary. No log, wait or caller
                    # callback between the locked comparison and Process.Start.
                    $reason='process-start-error'
                    $submitted=$Process.Start()
                    $reason=if($submitted){'submitted'}else{'process-start-returned-false'}
                }
            }
        }
    } catch {
        $errorText=$_.Exception.Message
    } finally {
        if($held){try{$mutex.ReleaseMutex()}catch{$cleanupError=$_.Exception.Message}}
        if($null -ne $mutex){try{$mutex.Dispose()}catch{$cleanupError=$_.Exception.Message}}
    }
    # Actual submission truth survives failed diagnostics or cleanup reporting.
    try {Write-BootLog 'steam-final-admission' ('current='+$current+' submitted='+$submitted+' reason='+$reason+' error='+$errorText+' cleanupError='+$cleanupError)}catch{}
    return [pscustomobject]@{Current=$current;Submitted=$submitted;Reason=$reason}
}

function Start-YeManBoot {
    $script:session=[Diagnostics.Process]::GetCurrentProcess().SessionId
    $mutex=[Threading.Mutex]::new($false,'Local\YeMan.SteamBoot.SingleBat.v1');$held=$false
    try {
        try{$held=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true}
        if(-not $held){Write-BootLog 'boot-skip' 'already-active';return 0}
        $script:bootSteamRequest=$null
        $admission=Read-BootSteamAdmission -CaptureRequest
        Write-BootLog 'boot-mode-admission' ('mode='+$admission.Mode+' allowed='+$admission.Allowed+' reason='+$admission.Reason)
        if(-not $admission.Allowed){return 0}
        $script:bootSteamRequest=$admission.Request
        $admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        Write-BootLog 'boot-context' ('administrator='+$admin+' session='+$script:session)
        $script:steamExe=Find-SteamExe
        $script:steamRoot=if($script:steamExe){[IO.Path]::GetDirectoryName($script:steamExe).TrimEnd('\')}else{''}
        $script:steamWindow=[IntPtr]::Zero;$script:steamWindowPid=0;$script:steamWindowBirth=0L;$script:lastClose=@{}
        Initialize-WindowApi
        Initialize-BootProcessApi
        Write-BootLog 'window-context' ([YmBootWindow]::GamingContext())
        $clock=[Diagnostics.Stopwatch]::StartNew();$script:bootClock=$clock
        $script:bootUserSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $script:xboxSeen=@{};$script:xboxAttempts=@{};$script:xboxPackages=@{};$script:xboxDenied=@{};$script:xboxObserved=0
        $script:inputContext=$null;$script:inputContextAt=-100000L;$script:focusInputContext=$null;$script:focusInputContextAt=-100000L;$script:lastInputSignature='';$script:lastInputLogAt=-100000L;$script:bootFocusStates=@{}
        $ports=@{
            StartupAdmission={Read-BootSteamAdmission -ExpectedRequest $script:bootSteamRequest}
            Now={$clock.ElapsedMilliseconds};Wait={Start-Sleep -Milliseconds 500};Log={param($E,$D)Write-BootLog $E $D}
            Snapshot={param([switch]$XboxOnly)Get-BootSnapshot -XboxOnly:$XboxOnly};CloseXbox={param($P)Close-BootXbox $P}
            NetworkAcceleration={Start-BootNetworkAcceleration};StartSteam={Request-Steam $false};ShowSteam={Request-Steam $true}
            FocusContext={Get-BootInputContext -RequireCurrentFrame};FocusSteam={param($Round,$Stage)Focus-Steam $Round $Stage};FocusAllowed={Test-BootStartupFocusForeground}
            Affinity={Set-BootAffinity}
            Checkpoint={param($Stage,$Snapshot)Write-BootCheckpoint $Stage $Snapshot}
            Complete={param($Stage,$Snapshot)Complete-BootObservation $Stage $Snapshot}
        }
        $warmup=@{Now=$ports.Now;Wait=$ports.Wait;Snapshot=$ports.Snapshot;CloseXbox=$ports.CloseXbox;Log=$ports.Log;Checkpoint=$ports.Checkpoint;InputContext={Get-BootInputContext}}
        $ports.InputWarmup={Invoke-BootInputWarmup $warmup}
        $result=Invoke-BootFlow $ports
        if(-not $ports.ContainsKey('FocusState')){return $result}
        $tail=@{Now=$ports.Now;Wait={Start-Sleep -Seconds 10};Snapshot=$ports.Snapshot;Checkpoint=$ports.Checkpoint;Log=$ports.Log;FocusState=$ports.FocusState;FocusContext=$ports.FocusContext;FocusSteam=$ports.FocusSteam;FocusAllowed=$ports.FocusAllowed}
        Invoke-BootDiagnosticTail $tail
        return $result
    }catch{Write-BootLog 'boot-error' $_.Exception.Message;return 1}
    finally{if($held){$mutex.ReleaseMutex()};$mutex.Dispose()}
}
exit (Start-YeManBoot)
