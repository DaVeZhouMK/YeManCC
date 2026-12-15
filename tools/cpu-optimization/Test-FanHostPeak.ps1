#Requires -Version 5.1
# Only this PowerShell process is observed. No application, device or sleep transition.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputRoot,
    [string]$Collector=(Join-Path $PSScriptRoot 'Measure-FanHostPeak.ps1')
)
$ErrorActionPreference='Stop'
$out=(New-Item -ItemType Directory -Path $OutputRoot).FullName
$checks=[Collections.Generic.List[object]]::new()
function Check([bool]$ok,[string]$name) {
    $checks.Add([ordered]@{name=$name;ok=$ok})
    if (!$ok) { Write-Warning $name }
}

Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class FanPeakTestWorker {
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SetThreadDescription(IntPtr h,string text);
    public static uint Tid;
    public static bool Named;
    static readonly ManualResetEvent Done=new ManualResetEvent(false);
    static Thread worker;
    public static uint LaunchLabelProbe(string label) {
        uint id=0;
        int ready=0;
        worker=new Thread(delegate() {
            if(SetThreadDescription(GetCurrentThread(),label)>=0) id=GetCurrentThreadId();
            Volatile.Write(ref ready,1);
            Done.WaitOne(5000);
        });
        worker.IsBackground=true;
        worker.Start();
        return SpinWait.SpinUntil(()=>Volatile.Read(ref ready)!=0,2500) ? id : 0;
    }
    public static void Launch() {
        worker=new Thread(delegate() {
            Tid=GetCurrentThreadId();
            Named=SetThreadDescription(GetCurrentThread(),"YeManFanHost.HC.STA")>=0;
            var clock=Stopwatch.StartNew();
            while(clock.ElapsedMilliseconds<550 && !Done.WaitOne(0)) Thread.SpinWait(5000);
            Done.WaitOne(5000);
        });
        worker.IsBackground=true;
        worker.Start();
    }
    public static bool Finish() {
        Done.Set();
        bool joined=worker!=null && worker.Join(2500);
        if(joined) Done.Reset();
        return joined;
    }
    public static void DisposeSignal() { Done.Dispose(); }
}
'@

# Start an owned worker after the initial real sample. No hook is shipped.
function Start-Sleep([int]$Milliseconds) {
    if (![FanPeakTestWorker]::Tid) {
        Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds 30
        [FanPeakTestWorker]::Launch()
    }
    Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds $Milliseconds
}
$capture=Join-Path $out 'capture.json'
try {
    . $Collector -SelfTest -Seconds 2 -IntervalMs 200 -OutputPath $capture | Out-Null
} finally { $joined=[FanPeakTestWorker]::Finish() }
$data=Get-Content -LiteralPath $capture -Raw -Encoding UTF8 | ConvertFrom-Json
$idWorker=[FanPeakTestWorker]::Tid
$born=@($data.windows | ForEach-Object { $_.bornThreads } | Where-Object { $_.tid -eq $idWorker })
$matched=@($data.windows | Where-Object { $_.leadingThread.tid -eq $idWorker })
Check ($joined -and $idWorker -gt 0) 'own worker returned'
Check ($data.schema -eq 'ymcc.fan-peak/2' -and $data.source -eq 'self-test-powershell' -and $data.pid -eq $PID) 'own process only'
Check ($born.Count -eq 1 -and $born[0].lifetimeCpuMs -gt 0) 'worker first observation CPU is not dropped'
Check ($data.firstCpuPeak.Count -gt 0 -and $data.firstCpuPeak[0].bornLifetimeCpuMs -ge $born[0].lifetimeCpuMs) 'first observation ranked independently'
Check ([FanPeakTestWorker]::Named -and $born[0].role -eq 'hc-sta') 'known simulated label maps to role'
Check ($matched.Count -ge 1 -and $matched[0].leadingThread.birth -eq $born[0].birth) 'same worker visible in subsequent ranking'
Check ($data.windows[0].leadingThread.tid -ne $idWorker) 'first observation not charged as matched CPU'
Check ($data.observerCpuMs -ge 0 -and $data.observedMs -ge 2000) 'bounded observer duration and cost'
Check (!(Select-String -LiteralPath $capture -Pattern 'YeManFanHost.HC.STA' -SimpleMatch -Quiet)) 'raw worker name not exported'

if (!$joined) { throw 'Initial worker did not exit' }
foreach ($label in '.NET Tiered Compilation Worker','.NET Tiered Comp','.NET Tiered Compilation Worker extra') {
    $expected=if ($label.EndsWith(' extra')) { 'unknown' } else { 'tiered-compilation' }
    $labelTid=[FanPeakTestWorker]::LaunchLabelProbe($label)
    try {
        $probe=[YmccFanPeakThreadV2]::Read($PID,$labelTid,$null)
        Check ($labelTid -gt 0 -and $probe -and $probe.role -eq $expected) "simulated thread role: $label"
    } finally {
        if (![FanPeakTestWorker]::Finish()) { throw 'Label probe did not exit' }
    }
}
[FanPeakTestWorker]::DisposeSignal()

$anchor=[datetime]::Parse('2026-12-14T00:00:00Z').ToUniversalTime()
function Sample([int]$t) {
    @{ms=$t;utc=$anchor.AddMilliseconds($t);beforeCpuUtc=$anchor.AddMilliseconds($t-1)
      cpu=$t/10.0;ws=100000+$t;privateBytes=200000-$t;threadCount=1;unreadable=0;width=3;threads=@{}}
}
function Reading([int]$bornAt,[long]$k,[long]$u) {
    @{birth=$anchor.AddMilliseconds($bornAt).ToFileTimeUtc();kernel=$k;user=$u;role='unknown'}
}
$a=Sample 0
$b=Sample 250
$a.threads[7]=Reading -100 20000 10000
$b.threads[7]=Reading -100 30000 50000
$w=New-FanPeakWindow $a $b 250
Check ($w.matchedThreads -eq 1 -and $w.matchedCpuMs -eq 5 -and $w.leadingThread.kernelMs -eq 1 -and $w.leadingThread.userMs -eq 4) 'separate kernel and user deltas'
Check ($w.cpuMs -eq 25 -and $w.cpuMsPerSec -eq 100 -and $w.bornThreads.Count -eq 0) 'CPU rate and empty births'
Check ($w.workingSetDeltaBytes -eq 250 -and $w.privateDeltaBytes -eq -250) 'signed memory changes'
$b.threads[7]=Reading 50 50000 80000
$w=New-FanPeakWindow $a $b 250
Check ($w.bornCount -eq 1 -and $w.bornLifetimeCpuMs -eq 13 -and $w.lostOrUnreadableThreads -eq 1 -and !$w.leadingThread) 'TID reuse never subtracts old lifetime'
$b.threads[7]=Reading -50 50000 80000
$w=New-FanPeakWindow $a $b 250
Check ($w.firstSeenUnknown -eq 1 -and !$w.bornCount -and !$w.leadingThread) 'missed or preexisting identity not a birth'
$b.threads[7]=Reading -100 19000 100000
$w=New-FanPeakWindow $a $b 250
Check ($w.regressedThreads -eq 1 -and !$w.leadingThread) 'one counter regression invalidates the delta'
$b.threads[7]=Reading 50 10000 0
$b.utc=$anchor.AddSeconds(2)
$w=New-FanPeakWindow $a $b 250
Check (!$w.utcStable -and !$w.bornCount -and $w.firstSeenUnknown -eq 1) 'UTC jump does not authorize a birth'
$b=Sample 500
$b.unreadable=1
$w=New-FanPeakWindow $a $b 250
Check ($w.late -and $w.unreadableThreads -eq 1 -and $w.lostOrUnreadableThreads -eq 1) 'gap and failed read retained'
$b=Sample 250
foreach($i in 1..7) { $b.threads[$i]=Reading 100 0 ($i*10000) }
$b.threadCount=7
$w=New-FanPeakWindow $a $b 250
Check ($w.bornCount -eq 7 -and $w.bornLifetimeCpuMs -eq 28 -and $w.bornThreads.Count -eq 4 -and $w.bornThreads[0].tid -eq 7) 'bounded ranking keeps complete count and sum'
$b.cpu=-1
$threw=$false
try { $null=New-FanPeakWindow $a $b 250 } catch { $threw=$true }
Check $threw 'process counter rollback rejected'
$failures=@($checks | Where-Object { !$_.ok })
$summary=[ordered]@{passed=($failures.Count -eq 0);count=$checks.Count;version=$PSVersionTable.PSVersion.ToString()
    source=(Get-FileHash -LiteralPath $Collector).Hash;worker=$idWorker;first=$born;later=$matched.Count;checks=$checks}
$summary | ConvertTo-Json -Depth 6 | Out-File -LiteralPath (Join-Path $out 'result.json') -NoClobber -Encoding utf8
$summary | ConvertTo-Json -Depth 6
if($failures.Count){throw 'Fan peak tests failed'}
