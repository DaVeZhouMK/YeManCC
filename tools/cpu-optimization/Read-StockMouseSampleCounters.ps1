#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][int]$TargetPid,[Parameter(Mandatory)][long]$BirthFileTime,
    [ValidateRange(0,10000)][int]$SecondSampleDelayMs=0,
    [switch]$Hold,[object]$SealedArm)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$path=(Assert-OverlayOrdinaryPath 'C:\SOFT\YeMan\YeManCC\YeManCC.exe').FullName
$expected='9C919BEFBEA3650E298535F5615B651E2EDE15DF836847EDE5E2C542CB23945E'
$detailRva=0x1cbb6d0+1
$countersRva=0x1b72bf0+796+26*4
if($SealedArm){
    if(!$Hold){throw 'A sealed arm requires a held reader'}
    $layout=$SealedArm.MouseSampleLayout
    $pdb=(Assert-OverlayOrdinaryPath $SealedArm.Pdb).FullName
    if(!$layout -or $layout.exeSha256 -notmatch '^[0-9a-f]{64}$' -or $layout.exeSha256 -ine $SealedArm.ExeSha256 -or
        (Get-FileHash -LiteralPath $pdb).Hash -ine $layout.pdbSha256){throw 'Sealed counter layout identity mismatch'}
    $expected=$layout.exeSha256
    $detailRva=[int]$layout.detailRva
    $countersRva=[int]$layout.countersRva
}
if($Hold -and $SecondSampleDelayMs){throw 'A held reader does not own the sampling interval'}
if (-not ('StockMouseSampleProbe' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.IO;
using Microsoft.Win32.SafeHandles;

public static class StockMouseSampleProbe {
    [DllImport("kernel32", SetLastError=true)] static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32", SetLastError=true)] static extern uint WaitForSingleObject(SafeProcessHandle h, uint ms);
    [DllImport("kernel32", SetLastError=true)] static extern bool GetProcessTimes(SafeProcessHandle h, out long birth, out long exit, out long kernel, out long user);
    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(SafeProcessHandle h, uint flags, StringBuilder path, ref uint size);
    [DllImport("kernel32", SetLastError=true)] static extern bool K32EnumProcessModules(SafeProcessHandle h, out IntPtr first, uint bytes, out uint needed);
    [DllImport("kernel32", SetLastError=true)] static extern bool ReadProcessMemory(SafeProcessHandle h, IntPtr address, byte[] data, UIntPtr size, out UIntPtr read);

    public record Result(long BeginQpc, long EndQpc, long Frequency, long TickMs, bool Detail, uint Queued, uint Pointer);
    static void Require(bool ok, string message) {
        if (!ok) throw new InvalidOperationException(message + " (Win32 " + Marshal.GetLastWin32Error() + ")");
    }
    static void Read(SafeProcessHandle h, IntPtr address, byte[] bytes) {
        Require(ReadProcessMemory(h,address,bytes,(UIntPtr)bytes.Length,out var read) && read.ToUInt64()==(ulong)bytes.Length,"Short stock counter read");
    }
    public sealed class HeldReader : IDisposable {
        readonly SafeProcessHandle handle;
        readonly IntPtr detail, counters;
        readonly byte[] flag=new byte[1], values=new byte[8];
        public int Pid { get; }
        public long Birth { get; }
        internal HeldReader(SafeProcessHandle h, IntPtr module, int pid, long birth, int detailRva, int countersRva) {
            handle=h;
            Pid=pid; Birth=birth;
            detail=module+detailRva;
            counters=module+countersRva;
        }
        // Single observer. No file, symbol, module or process lookup here.
        public Result ReadSample() {
            if (handle.IsClosed) throw new ObjectDisposedException(nameof(HeldReader));
            long begin=Stopwatch.GetTimestamp(), tick=Environment.TickCount64;
            Read(handle,detail,flag);
            byte d=flag[0];
            Read(handle,counters,values);
            Read(handle,detail,flag);
            Require(d<=1 && flag[0]==d && WaitForSingleObject(handle,0)==258,"Detail gate changed or writer exited during read");
            long end=Stopwatch.GetTimestamp();
            return new Result(begin,end,Stopwatch.Frequency,tick,d!=0,
                BitConverter.ToUInt32(values,0),BitConverter.ToUInt32(values,4));
        }
        public void Dispose() => handle.Dispose();
    }
    public static HeldReader Bind(int pid, long birth, string image, string sha, int detailRva, int countersRva) {
        Require(Environment.Is64BitProcess && pid>0 && birth>0,"Invalid probe host or identity");
        var h=OpenProcess(0x100410,false,pid); // SYNCHRONIZE | QUERY_INFORMATION | VM_READ
        try {
        Require(!h.IsInvalid && WaitForSingleObject(h,0)==258,"Cannot hold a live stock process");
        Require(GetProcessTimes(h,out long actual,out _,out _,out _) && actual==birth,"Stock process birth mismatch");
        var path=new StringBuilder(32768);
        uint capacity=(uint)path.Capacity;
        Require(QueryFullProcessImageName(h,0,path,ref capacity) && String.Equals(path.ToString(),image,StringComparison.OrdinalIgnoreCase),"Unexpected process path");
        Require(K32EnumProcessModules(h,out var module,(uint)IntPtr.Size,out var needed) && needed>=IntPtr.Size && module!=IntPtr.Zero,"Cannot resolve base image");
        using var file=File.OpenRead(image);
        Require(String.Equals(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(file)),sha,StringComparison.OrdinalIgnoreCase),"Counter image hash mismatch");
        file.Position=0;
        var disk=new byte[4096];
        file.ReadExactly(disk);
        int pe=BitConverter.ToInt32(disk,0x3c);
        Require(pe>=64 && pe<=disk.Length-24 && BitConverter.ToUInt32(disk,pe)==0x4550,"Invalid stock PE header");
        int headerEnd=pe+24+BitConverter.ToUInt16(disk,pe+20)+40*BitConverter.ToUInt16(disk,pe+6);
        Require(headerEnd<=disk.Length && headerEnd>=pe+24+32 && BitConverter.ToUInt16(disk,pe+24)==0x20b,"Invalid stock PE32+ section table");
        var loaded=new byte[headerEnd];
        Read(h,module,loaded);
        int imageBaseField=pe+24+24;
        ulong loadedBase=BitConverter.ToUInt64(loaded,imageBaseField);
        if (loadedBase==(ulong)module.ToInt64()) disk.AsSpan(imageBaseField,8).CopyTo(loaded.AsSpan(imageBaseField,8));
        Require(disk.AsSpan(0,headerEnd).SequenceEqual(loaded),"Loaded PE headers differ outside a verified image-base adjustment");
        long imageSize=BitConverter.ToUInt32(disk,pe+24+56);
        Require(detailRva>0 && detailRva<imageSize && countersRva>0 && countersRva<=imageSize-8 && countersRva%4==0,"Counter ranges exceed the mapped image");
        return new HeldReader(h,module,pid,birth,detailRva,countersRva);
        } catch { h.Dispose(); throw; }
    }
}
'@
}
$reader=[StockMouseSampleProbe]::Bind($TargetPid,$BirthFileTime,$path,$expected,$detailRva,$countersRva)
if($Hold){return $reader}
try {
    $samples=@($reader.ReadSample())
    if ($SecondSampleDelayMs) {
        Start-Sleep -Milliseconds $SecondSampleDelayMs
        $samples+=@($reader.ReadSample())
    }
} finally { $reader.Dispose() }
if ((Get-FileHash -LiteralPath $path).Hash -cne $expected) { throw 'Stock image changed during the probe' }
foreach ($r in $samples) {
    [pscustomobject]@{beginQpc=$r.BeginQpc;endQpc=$r.EndQpc;qpcFrequency=$r.Frequency;route=@{
        schemaVersion=2;writerPid=$TargetPid;writerProcessCreation100ns=[string]$BirthFileTime
        capturedAtTickMs=$r.TickMs;detailEnabledAtSnapshot=$r.Detail;counterLimit=[uint32]::MaxValue
        counts=@{producerQueuedFrames=$r.Queued;producerQueuedPointerFrames=$r.Pointer}
    }}
}
