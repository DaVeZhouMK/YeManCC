#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][int]$TargetProcessId,
    [ValidateRange(2,30)][int]$Seconds=10,
    [ValidateRange(50,500)][int]$IntervalMs=100,
    [switch]$IncludeCycles,
    [ValidateRange(1,2147483647)][int]$ExpectedForegroundProcessId,
    [ValidateRange(1,[long]::MaxValue)][long]$ExpectedForegroundBirthFileTime
)
$ErrorActionPreference='Stop'
if($PSBoundParameters.ContainsKey('ExpectedForegroundProcessId') -ne $PSBoundParameters.ContainsKey('ExpectedForegroundBirthFileTime')){
    throw 'Expected foreground PID and birth must be specified together.'
}
$volume=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($PSScriptRoot))
function Assert-Space {
    if($volume.AvailableFreeSpace -le 0){throw "Disk full: $($volume.Name)"}
}
Assert-Space
if(-not ('YmccThreadBuckets' -as [type])){
    Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class YmccThreadBuckets {
    [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr h, out long b, out long e, out long k, out long u);
    [DllImport("kernel32.dll")] public static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] public static extern uint GetProcessIdOfThread(IntPtr h);
    [DllImport("kernel32.dll")] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll")] static extern bool GetThreadTimes(IntPtr h, out long b, out long e, out long k, out long u);
    [DllImport("kernel32.dll")] public static extern bool QueryThreadCycleTime(IntPtr h, out ulong cycles);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
    public static long[] Times(IntPtr h) {
        long b,e,k,u;
        return GetThreadTimes(h,out b,out e,out k,out u) ? new long[] { b,k,u } : null;
    }
    public static long ProcessBirth(IntPtr h) {
        long b,e,k,u;
        return GetProcessTimes(h,out b,out e,out k,out u) ? b : 0;
    }
    public static string Foreground() {
        IntPtr h=GetForegroundWindow(); uint pid;
        return h!=IntPtr.Zero && GetWindowThreadProcessId(h,out pid)!=0 && GetForegroundWindow()==h
            ? pid.ToString()+"/"+h.ToInt64().ToString() : "unknown";
    }
}
"@
}
$target=Get-Process -Id $TargetProcessId
if($target.ProcessName -ine 'YeManCC'){throw 'Target must be a YeManCC host.'}
$birth=$target.StartTime.ToFileTimeUtc()
$threads=@{}
$failed=0
$cycleFailures=0
$rows=[Collections.Generic.List[object]]::new()
$foregroundHandle=[IntPtr]::Zero
$foregroundPrefix="$ExpectedForegroundProcessId/"
function Test-ExpectedForeground([string]$Sample){
    $Sample.StartsWith($foregroundPrefix,[StringComparison]::Ordinal)
}
function Assert-ForegroundLive {
    if([YmccThreadBuckets]::WaitForSingleObject($foregroundHandle,0) -ne 258){
        throw 'Held foreground process is no longer confirmed live.'
    }
}
try {
    if($ExpectedForegroundProcessId){
        $foregroundHandle=[YmccThreadBuckets]::OpenProcess(0x101000,$false,[uint32]$ExpectedForegroundProcessId)
        if($foregroundHandle -eq [IntPtr]::Zero -or [YmccThreadBuckets]::ProcessBirth($foregroundHandle) -ne $ExpectedForegroundBirthFileTime){
            throw 'Foreground process identity did not qualify.'
        }
        Write-Host "Switch to PID $ExpectedForegroundProcessId and leave it in the foreground (15 seconds to switch)."
        $focusWait=[Diagnostics.Stopwatch]::StartNew()
        do {
            Assert-Space
            Assert-ForegroundLive
            $ready=Test-ExpectedForeground ([YmccThreadBuckets]::Foreground())
            if($ready){break}
            Start-Sleep -Milliseconds 100
        }while($focusWait.Elapsed.TotalSeconds -lt 15)
        if(!$ready){throw 'Expected foreground was not observed within 15 seconds; no buckets sampled.'}
    }
    foreach($thread in $target.Threads){
        $h=[YmccThreadBuckets]::OpenThread(0x100800,$false,$thread.Id)
        if($h -eq [IntPtr]::Zero){$failed++;continue}
        if([YmccThreadBuckets]::GetProcessIdOfThread($h) -ne $TargetProcessId -or [YmccThreadBuckets]::WaitForSingleObject($h,0) -ne 258){
            [void][YmccThreadBuckets]::CloseHandle($h);$failed++;continue
        }
        $threads[$thread.Id]=@{Handle=$h;Last=$null;LastCycles=$null}
    }
    if(!$threads.Count){throw 'No thread handles qualified.'}
    $admissionFailures=$failed
    if(![Diagnostics.Stopwatch]::IsHighResolution){throw 'A QPC-backed Stopwatch is required.'}
    $frequency=[Diagnostics.Stopwatch]::Frequency
    $anchor=[Diagnostics.Stopwatch]::GetTimestamp()
    $previousBeginQpc=$null
    $previousEndQpc=$null
    $previousEnd=$null
    $previousFocus=$null
    $spaceCheckMs=1000
    do {
        $beginQpc=[Diagnostics.Stopwatch]::GetTimestamp()
        $begin=($beginQpc-$anchor)*1000.0/$frequency
        if($begin -ge $spaceCheckMs){
            Assert-Space
            $spaceCheckMs=$begin+1000
            $beginQpc=[Diagnostics.Stopwatch]::GetTimestamp()
            $begin=($beginQpc-$anchor)*1000.0/$frequency
        }
        $focus=[YmccThreadBuckets]::Foreground()
        if($ExpectedForegroundProcessId){
            Assert-ForegroundLive
            if(!(Test-ExpectedForeground $focus)){throw 'Foreground changed during observation; no peak reported.'}
        }
        $diffs=@(foreach($id in $threads.Keys){
            $state=$threads[$id]
            $now=[YmccThreadBuckets]::Times($state.Handle)
            $prior=$state.Last
            $state.Last=$now
            $cycleDelta=$null
            if($IncludeCycles){
                [uint64]$cycles=0
                $cyclePrior=$state.LastCycles
                if([YmccThreadBuckets]::QueryThreadCycleTime($state.Handle,[ref]$cycles)){
                    $state.LastCycles=$cycles
                    if($null -ne $cyclePrior){
                        if($cycles -lt $cyclePrior){throw 'Held thread cycle counter regressed.'}
                        $cycleDelta=[decimal]$cycles-[decimal]$cyclePrior
                    }
                }else{$cycleFailures++;$state.LastCycles=$null}
            }
            if(!$now){$failed++;continue}
            if(!$prior){continue}
            if($now[0] -ne $prior[0] -or $now[1] -lt $prior[1] -or $now[2] -lt $prior[2]){throw 'Held thread counters lost identity or regressed.'}
            $kernel=($now[1]-$prior[1])/10000
            $user=($now[2]-$prior[2])/10000
            $threadRow=[ordered]@{tid=$id;birthFileTime=[string]$now[0];kernelMs=$kernel;userMs=$user;cpuMs=$kernel+$user}
            if($IncludeCycles){$threadRow['cycleDelta']=$cycleDelta}
            [pscustomobject]$threadRow
        })
        $endQpc=[Diagnostics.Stopwatch]::GetTimestamp()
        $end=($endQpc-$anchor)*1000.0/$frequency
        if($ExpectedForegroundProcessId -and !(Test-ExpectedForeground ([YmccThreadBuckets]::Foreground()))){
            throw 'Foreground changed during thread reads; no peak reported.'
        }
        if($null -ne $previousEnd){
            $sum=if($diffs.Count){($diffs | Measure-Object -Property cpuMs -Sum).Sum}else{$null}
            $ranking=@($diffs | Where-Object cpuMs -gt 0 | Sort-Object cpuMs -Descending | Select-Object -First 3)
            $bucket=[pscustomobject]@{endMs=$end;intervalMs=$end-$previousEnd;readWidthMs=$end-$begin;
                previousReadBeginQpc=[string]$previousBeginQpc;previousReadEndQpc=[string]$previousEndQpc;
                currentReadBeginQpc=[string]$beginQpc;currentReadEndQpc=[string]$endQpc;
                foregroundPrevious=$previousFocus;foreground=$focus;matched=$diffs.Count;cpuMs=$sum;leading=$ranking}
            if($IncludeCycles){
                $cycleReads=@($diffs | Where-Object { $null -ne $_.cycleDelta })
                if($cycleReads.Count -eq $threads.Count){
                    [decimal]$cycleSum=0
                    foreach($row in $cycleReads){$cycleSum+=$row.cycleDelta}
                    $bucket | Add-Member -NotePropertyName cycleTotal -NotePropertyValue $cycleSum
                    $bucket | Add-Member -NotePropertyName leadingCycles -NotePropertyValue @($cycleReads | Where-Object cycleDelta -gt 0 | Sort-Object cycleDelta -Descending | Select-Object -First 3)
                }
            }
            $rows.Add($bucket)
        }
        $previousEnd=$end
        $previousBeginQpc=$beginQpc
        $previousEndQpc=$endQpc
        $previousFocus=$focus
        if($end -lt $Seconds*1000){Start-Sleep -Milliseconds $IntervalMs}
    }while($end -lt $Seconds*1000)
    if($ExpectedForegroundProcessId){Assert-ForegroundLive}
    $current=Get-Process -Id $TargetProcessId
    if($current.StartTime.ToFileTimeUtc() -ne $birth){throw 'Host changed during observation.'}
    $complete=@($rows | Where-Object matched -eq $threads.Count)
    $result=[pscustomobject]@{
        pid=$TargetProcessId;birthFileTime=[string]$birth;heldThreads=$threads.Count
        admissionFailures=$admissionFailures;readFailures=$failed-$admissionFailures
        qpcAnchor=[string]$anchor;qpcFrequency=[string]$frequency
        elapsedMs=$end;bucketCount=$rows.Count;completeHeldThreadBuckets=$complete.Count;requestedSleepMs=$IntervalMs
        scope='Held initial host threads only; foreground sampled at boundaries; no stack, no scheduling trace.'
        foreground=@($rows | Group-Object foreground | ForEach-Object { [pscustomobject]@{owner=$_.Name;buckets=$_.Count} })
        peak=@($complete | Sort-Object cpuMs -Descending | Select-Object -First 5)
        matchedCpuMs=($rows | Measure-Object -Property cpuMs -Sum).Sum
    }
    if($ExpectedForegroundProcessId){
        $result | Add-Member -NotePropertyName foregroundEvidence -NotePropertyValue ([pscustomobject]@{
            pid=$ExpectedForegroundProcessId;birthFileTime=[string]$ExpectedForegroundBirthFileTime
            heldAliveAtEnd=$true;everyReadBracketMatched=$true;betweenSamples='not observed'
        })
    }
    if($IncludeCycles){
        $qualified=@($complete | Where-Object { $null -ne $_.cycleTotal })
        $result | Add-Member -NotePropertyName cycleEvidence -NotePropertyValue ([pscustomobject]@{
            unit='reported thread CPU cycles; not elapsed time'
            readFailures=$cycleFailures;completeBuckets=$qualified.Count
            peak=@($qualified | Sort-Object cycleTotal -Descending | Select-Object -First 5)
        })
    }
    $result | ConvertTo-Json -Depth 7
}finally{
    foreach($state in $threads.Values){[void][YmccThreadBuckets]::CloseHandle($state.Handle)}
    if($foregroundHandle -ne [IntPtr]::Zero){[void][YmccThreadBuckets]::CloseHandle($foregroundHandle)}
}
