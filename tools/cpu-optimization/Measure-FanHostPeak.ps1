#Requires -Version 5.1
<#
  Read-only, bounded Fan Host CPU observation. Run while automatic fan control
  is already active. Does not launch a Host, contact an endpoint or change logs.
#>
[CmdletBinding()]
param(
    [ValidateRange(2,120)][int]$Seconds=30,
    [ValidateRange(100,1000)][int]$IntervalMs=250,
    [string]$OutputPath,
    [switch]$SelfTest
)
$ErrorActionPreference='Stop'

function New-FanPeakWindow($Prior, $Current, [int]$RequestedMs) {
    $elapsed=$Current.ms-$Prior.ms
    $used=$Current.cpu-$Prior.cpu
    if ($used -lt 0 -or $elapsed -le 0) { throw 'Inconsistent process CPU window' }
    $utcSpan=($Current.utc-$Prior.utc).TotalMilliseconds
    $clockOk=[Math]::Abs($utcSpan-$elapsed) -le 20
    $leading=$null
    $born=[Collections.Generic.List[object]]::new()
    $firstUnknown=0
    $regressed=0
    $matched=0
    $matchedCpu=0.0
    $bornCpu=0.0
    foreach ($tid in $Current.threads.Keys) {
        $t=$Current.threads[$tid]
        $old=$Prior.threads[$tid]
        if ($null -ne $old -and $old.birth -eq $t.birth) {
            $matched++
            if ($t.kernel -lt $old.kernel -or $t.user -lt $old.user) { $regressed++; continue }
            $k=($t.kernel-$old.kernel)/10000.0
            $u=($t.user-$old.user)/10000.0
            $delta=$k+$u
            $matchedCpu+=$delta
            if ($delta -gt 0 -and (!$leading -or $delta -gt $leading.cpuMs)) {
                $leading=[ordered]@{tid=$tid;birth=[string]$t.birth;cpuMs=$delta;kernelMs=$k;userMs=$u;role=$t.role}
            }
        } elseif ($clockOk -and $t.birth -gt $Prior.utc.ToFileTimeUtc() -and
                  $t.birth -le $Current.beforeCpuUtc.ToFileTimeUtc()) {
            # A first observation is lifetime CPU up to the read, not a delta
            # against a missing baseline. Never rank it as a matched thread.
            $cpuMs=($t.kernel+$t.user)/10000.0
            $bornCpu+=$cpuMs
            $born.Add([ordered]@{tid=$tid;birth=[string]$t.birth;lifetimeCpuMs=$cpuMs
                kernelMs=$t.kernel/10000.0;userMs=$t.user/10000.0;role=$t.role})
        } else { $firstUnknown++ }
    }
    $topBorn=@(if ($born.Count) { $born | Sort-Object {$_['lifetimeCpuMs']} -Descending | Select-Object -First 4 })
    [ordered]@{
        endUtc=$Current.utc.ToString('o');intervalMs=$elapsed;cpuMs=$used;cpuMsPerSec=1000*$used/$elapsed
        leadingThread=$leading;unreadableThreads=$Current.unreadable;previousUnreadableThreads=$Prior.unreadable
        threadCount=$Current.threadCount;threadCountDelta=$Current.threadCount-$Prior.threadCount
        workingSetBytes=$Current.ws;workingSetDeltaBytes=$Current.ws-$Prior.ws
        privateBytes=$Current.privateBytes;privateDeltaBytes=$Current.privateBytes-$Prior.privateBytes
        matchedThreads=$matched;matchedCpuMs=$matchedCpu;regressedThreads=$regressed
        lostOrUnreadableThreads=$Prior.threads.Count-$matched;firstSeenUnknown=$firstUnknown
        bornCount=$born.Count;bornLifetimeCpuMs=$bornCpu;bornThreads=@($topBorn)
        utcStable=$clockOk;late=$elapsed -gt ($RequestedMs*1.5)
        previousReadMs=$Prior.width;readMs=$Current.width
    }
}

function Initialize-FanPeakReader {
    if ('YmccFanPeakThreadV2' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public sealed class YmccFanPeakThreadV2 {
    [DllImport("kernel32.dll")] static extern IntPtr OpenThread(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern uint GetProcessIdOfThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool GetThreadTimes(IntPtr thread, out long birth, out long exit, out long kernel, out long user);
    [DllImport("kernel32.dll")] static extern int GetThreadDescription(IntPtr thread, out IntPtr name);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr ptr);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    public long birth, kernel, user;
    public string role;

    // Labels only. Never emit the native description or infer a stack.
    static string Role(IntPtr handle) {
        IntPtr name=IntPtr.Zero;
        try {
            if (GetThreadDescription(handle,out name)<0 || name==IntPtr.Zero) return "unknown";
            switch(Marshal.PtrToStringUni(name)) {
                case "YeManFanHost.HC.STA": return "hc-sta";
                case "YMCC shared power IPC cancellation": return "power-cancellation";
                case ".NET TP Worker": case ".NET ThreadPool Worker": return "pool-worker";
                case ".NET TP Gate": return "pool-gate";
                case ".NET TP Wait": return "pool-wait";
                case ".NET Timer": return "timer";
                case ".NET Tiered Compilation Worker": case ".NET Tiered Comp": return "tiered-compilation";
                case ".NET Finalizer": return "finalizer";
                case ".NET BGC": case ".NET Server GC": case ".NET Background GC": return "gc";
                default: return "unknown";
            }
        } catch(EntryPointNotFoundException) { return "unknown"; }
        finally { if (name!=IntPtr.Zero) LocalFree(name); }
    }
    public static YmccFanPeakThreadV2 Read(uint pid,uint tid,YmccFanPeakThreadV2 prior) {
        IntPtr h=OpenThread(0x0800,false,tid); // THREAD_QUERY_LIMITED_INFORMATION
        if(h==IntPtr.Zero) return null;
        try {
            var t=new YmccFanPeakThreadV2();
            long exit;
            if(GetProcessIdOfThread(h)!=pid || !GetThreadTimes(h,out t.birth,out exit,out t.kernel,out t.user)
                || exit!=0 || t.birth<=0 || t.kernel<0 || t.user<0) return null;
            // Idle matched threads cannot enter either ranking.
            if(prior==null || prior.birth!=t.birth || t.user>prior.user || t.kernel>prior.kernel)
                t.role=Role(h);
            return t;
        } finally { CloseHandle(h); }
    }
}
'@
}

$targets = if ($SelfTest) { [Diagnostics.Process]::GetCurrentProcess() }
           else { [Diagnostics.Process]::GetProcessesByName('YeManFanHost') }
$targets = @($targets)
if ($targets.Count -ne 1) {
    foreach ($p in $targets) { $p.Dispose() }
    throw 'Expected exactly one running YeManFanHost. Enable fan control first, then rerun.'
}
$target = $targets[0]
$observer=$null
try {
    $birth=$target.StartTime.ToFileTimeUtc()
    $targetId=$target.Id
    Initialize-FanPeakReader
    $observer=[Diagnostics.Process]::GetCurrentProcess()
    $observerStart=$observer.TotalProcessorTime
    $rows=[Collections.Generic.List[object]]::new()
    $previous=$null
    $previousThreads=@{}
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        $readStart=$clock.Elapsed.TotalMilliseconds
        $target.Refresh()
        if ($target.HasExited -or $target.StartTime.ToFileTimeUtc() -ne $birth) {
            throw 'Target exited or changed. Do not combine CPU buckets across Host instances.'
        }
        $threads=@{}
        $unreadable=0
        $list=$target.Threads
        foreach ($thread in $list) {
            try {
                $tid=$thread.Id
                $reading=[YmccFanPeakThreadV2]::Read($targetId,$tid,$previousThreads[$tid])
                if ($null -eq $reading) { $unreadable++; continue }
                $threads[$tid]=$reading
            } catch { $unreadable++ }
            finally { $thread.Dispose() }
        }
        $ws=$target.WorkingSet64
        $privateBytes=$target.PrivateMemorySize64
        $beforeCpuUtc=[datetime]::UtcNow
        $cpu=$target.TotalProcessorTime.TotalMilliseconds
        $endUtc=[datetime]::UtcNow
        $endMs=$clock.Elapsed.TotalMilliseconds
        $sample=@{threads=$threads;unreadable=$unreadable;threadCount=$list.Count;ws=$ws
            privateBytes=$privateBytes;beforeCpuUtc=$beforeCpuUtc;utc=$endUtc;cpu=$cpu;ms=$endMs;width=$endMs-$readStart}
        if ($null -ne $previous) {
            $rows.Add((New-FanPeakWindow $previous $sample $IntervalMs))
        }
        $previous=$sample
        $previousThreads=$threads
        if ($endMs -ge 1000*$Seconds) { break }
        Start-Sleep -Milliseconds $IntervalMs
    } while ($true)
    if ($target.HasExited -or !$rows.Count) { throw 'Host exited or no complete window.' }
    $observerCpuMs=($observer.TotalProcessorTime-$observerStart).TotalMilliseconds
    $result=[ordered]@{
        schema='ymcc.fan-peak/2'
        source=$(if($SelfTest){'self-test-powershell'}else{'YeManFanHost'})
        pid=$targetId;birthFileTime=[string]$birth;requestedIntervalMs=$IntervalMs
        observerCpuMs=$observerCpuMs;observedMs=$endMs
        scope='Process CPU deltas. Non-atomic thread reads; leadingThread uses matched births only. bornThreads: top four lifetime readings with creation inside UTC bounds, not matched deltas. Threads entirely between samples are invisible. Labels are not stacks. Observer CPU excludes setup and export; self-test observes itself.'
        peak=@($rows | Sort-Object {$_['cpuMsPerSec']} -Descending | Select-Object -First 5)
        firstCpuPeak=@($rows | Where-Object { $_.bornLifetimeCpuMs -gt 0 } |
            Sort-Object {$_['bornLifetimeCpuMs']} -Descending | Select-Object -First 5)
        windows=$rows
    }
    $json=$result | ConvertTo-Json -Depth 7
    if (!$OutputPath) { $json; return }
    $file=[IO.File]::Open($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath),
        [IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
    try {
        $data=[Text.Encoding]::UTF8.GetBytes($json)
        $file.Write($data,0,$data.Length)
    } finally { $file.Dispose() }
    $result.peak | ConvertTo-Json -Depth 4
} finally {
    if ($null -ne $observer) { $observer.Dispose() }
    $target.Dispose()
}
