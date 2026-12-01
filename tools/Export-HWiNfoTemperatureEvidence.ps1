# One-shot support capture. Run while the failure is present, in the same Windows
# session as YMCC. Does not start, restart, configure, or poll HWiNFO.
[CmdletBinding()]
param([string]$OutputPath = (Join-Path (Get-Location) ('HWiNFO-temperature-evidence-{0}.json' -f (Get-Date -Format 'yyyyMMdd-HHmmss'))))
$ErrorActionPreference = 'Stop'
if (-not ('YmccHwTemperatureWitness' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class YmccHwTemperatureWitness {
    const uint ReadOnly = 4;
    const int HeaderSize = 44, MaxRows = 8192, MaxBytes = 4*1024*1024, MaxTemperatureRows = 384;
    static readonly Encoding Utf8 = new UTF8Encoding(false,true);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr OpenFileMapping(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr MapViewOfFile(IntPtr handle, uint access, uint high, uint low, UIntPtr length);
    [DllImport("kernel32.dll")] static extern bool UnmapViewOfFile(IntPtr view);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] public static extern uint GetACP();

    static uint U(byte[] b,int o) { return BitConverter.ToUInt32(b,o); }
    static bool Equal(byte[] a,int ai,byte[] b,int bi,int count) {
        for(int i=0;i<count;i++) if(a[ai+i]!=b[bi+i]) return false;
        return true;
    }
    static byte[] Read(IntPtr p,int length) { var b=new byte[length];Marshal.Copy(p,b,0,length);return b; }
    static int Len(byte[] b,int at,int size) {int n=0;while(n<size&&b[at+n]!=0)++n;return n;}
    static string Raw(byte[] b,int at,int size) { return BitConverter.ToString(b,at,Len(b,at,size)).Replace("-", ""); }
    static string Decoded(byte[] b,int at,int size) {
        try {
            string text=Utf8.GetString(b,at,Len(b,at,size));
            foreach(char c in text) if(char.IsControl(c)||c=='\ufffd') return null;
            return text;
        } catch(DecoderFallbackException) {return null;}
    }
    public static Dictionary<string,object> Capture(string name) {
        var row=new Dictionary<string,object>();row["mapping"]=name;
        IntPtr handle=OpenFileMapping(ReadOnly,false,name);
        if(handle==IntPtr.Zero){row["win32Error"]=Marshal.GetLastWin32Error();row["status"]="open-failed";return row;}
        try {
            IntPtr head=MapViewOfFile(handle,ReadOnly,0,0,(UIntPtr)HeaderSize);
            if(head==IntPtr.Zero){row["win32Error"]=Marshal.GetLastWin32Error();row["status"]="header-map-failed";return row;}
            byte[] stamp;try{stamp=Read(head,HeaderSize);}finally{UnmapViewOfFile(head);}
            uint signature=U(stamp,0), version=U(stamp,4), sensors=U(stamp,20), sensorSize=U(stamp,24), sensorCount=U(stamp,28);
            uint readings=U(stamp,32), stride=U(stamp,36), count=U(stamp,40);
            row["version"]=version;row["revision"]=U(stamp,8);row["producerPollTimeSeconds"]=BitConverter.ToUInt64(stamp,12);
            row["readingStride"]=stride;row["readingCount"]=count;row["sensorCount"]=sensorCount;
            if(signature!=0x53695748||version!=2||sensors<44||sensors>readings||stride<316||stride>16384||count==0||count>MaxRows||
               (ulong)readings+(ulong)stride*count>MaxBytes){row["status"]="unsupported-or-over-limit";return row;}
            int length=(int)(readings+(ulong)stride*count);
            IntPtr view=MapViewOfFile(handle,ReadOnly,0,0,(UIntPtr)length);
            if(view==IntPtr.Zero){row["win32Error"]=Marshal.GetLastWin32Error();row["status"]="snapshot-map-failed";return row;}
            byte[] first,second,tail;
            try{first=Read(view,length);second=Read(view,length);tail=Read(view,HeaderSize);}finally{UnmapViewOfFile(view);}
            if(!Equal(stamp,0,first,0,HeaderSize)||!Equal(first,0,second,0,length)||!Equal(second,0,tail,0,HeaderSize)){
                row["status"]="changed-during-read";return row;
            }
            if(sensors>=48)row["producerPeriodMs"]=U(first,44);
            var evidence=new List<Dictionary<string,object>>();int found=0;
            bool groups=sensorCount<=4096&&sensorSize>=136&&sensorSize<=16384&&sensors+(ulong)sensorSize*sensorCount<=readings;
            for(int i=0;i<count;i++){
                int at=(int)readings+i*(int)stride;uint type=U(first,at);var nameText=Decoded(first,at+12,128);
                // Keep typed temperature and named CPU/GPU temperature candidates even
                // when their reading type is wrong. This distinguishes type rejection from absence.
                // Never export user aliases, paths, process captions, or a raw mapping.
                bool namedCandidate=nameText!=null&&(String.Equals(nameText,"CPU Package",StringComparison.OrdinalIgnoreCase)||
                    (nameText.StartsWith("CPU",StringComparison.OrdinalIgnoreCase)&&(nameText.IndexOf("Tctl",StringComparison.OrdinalIgnoreCase)>=0||nameText.IndexOf("Tdie",StringComparison.OrdinalIgnoreCase)>=0))||
                    nameText.StartsWith("GPU Temperature",StringComparison.OrdinalIgnoreCase)||String.Equals(nameText,"GPU Core Temperature",StringComparison.OrdinalIgnoreCase));
                if(type!=1&&!namedCandidate) continue;
                ++found;if(evidence.Count==MaxTemperatureRows)continue;
                var reading=new Dictionary<string,object>();uint group=U(first,at+4);
                reading["readingType"]=type;reading["sensorIndex"]=group;reading["readingId"]=U(first,at+8);
                if(groups&&group<sensorCount){int idAt=(int)(sensors+group*sensorSize);reading["sensorId"]=U(first,idAt);reading["sensorInstance"]=U(first,idAt+4);}
                reading["originalLabelHex"]=Raw(first,at+12,128);reading["originalLabelUtf8"]=nameText;
                reading["legacyUnitHex"]=Raw(first,at+268,16);
                if(stride>=460)reading["extendedUnitHex"]=Raw(first,at+444,16);
                double value=BitConverter.ToDouble(first,at+284);
                reading["finite"]=!(Double.IsNaN(value)||Double.IsInfinity(value));
                reading["value"]=(bool)reading["finite"]?(object)value:null;
                evidence.Add(reading);
            }
            row["status"]="observed";row["temperatureCandidateCount"]=found;
            row["temperatureCandidatesTruncated"]=found>evidence.Count;row["temperatureCandidates"]=evidence;
            return row;
        } finally {CloseHandle(handle);}
    }
}
"@
}
$rows = @('Global\HWiNFO_SENS_SM2','HWiNFO_SENS_SM2','Global\HWiNFO_SENS_SM','HWiNFO_SENS_SM' | ForEach-Object { [YmccHwTemperatureWitness]::Capture($_) })
$receipt = [ordered]@{
    schemaVersion = 1
    scope = 'one-shot-read-only-shared-memory; not HWiNFO UI or YMCC rendered output'
    observedAtUtc = [DateTime]::UtcNow.ToString('o')
    windowsAnsiCodePage = [YmccHwTemperatureWitness]::GetACP()
    mappings = $rows
}
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
$encoded = [System.Text.UTF8Encoding]::new($false).GetBytes(($receipt | ConvertTo-Json -Depth 8))
if ($encoded.Length -gt 1MB) { throw 'Temperature evidence exceeds the export bound.' }
$stream = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $stream.Write($encoded,0,$encoded.Length) } finally { $stream.Dispose() }
Write-Output $target
