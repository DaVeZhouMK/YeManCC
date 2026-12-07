#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CapturePath,[ValidateRange(1,4096)][int]$MaxNativeRvas=48,
    [ValidateRange(1,[int]::MaxValue)][int]$ThreadId)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$workspace=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..\..')).ProviderPath
$pkg=Join-Path $workspace 'Testing\YMCC\Evidence\YmccPeakIndex-20261201\TraceEventValidation-e0dfff3e9dc34960a02a40b3ba74197c\microsoft.diagnostics.tracing.traceevent.3.2.8.nupkg'
$ref=Join-Path $workspace 'Environment\Toolchains\dotnet-sdk\10.0.100\packs\Microsoft.NETCore.App.Ref\10.0.0\ref\net10.0'
$scratch=(Assert-OverlayOrdinaryPath (Join-Path $workspace 'Scratch') -Directory).FullName
$dir=(Assert-OverlayOrdinaryPath $CapturePath -Directory).FullName
$id=Get-Content -LiteralPath (Join-Path $dir 'IDENTITY.json') -Raw | ConvertFrom-Json
$stop=Get-Content -LiteralPath (Join-Path $dir 'WPR-STOP.json') -Raw | ConvertFrom-Json
$rows=@(Get-Content -LiteralPath (Join-Path $dir 'CPU.jsonl') | ForEach-Object { $_ | ConvertFrom-Json })
$etl=(Assert-OverlayOrdinaryPath (Join-Path $dir 'YMCC-CPU.etl')).FullName
if(!$stop.traceSaved -or $stop.exitCode -ne 0 -or $stop.path -ine $etl -or $id.profileMode -cne 'Samples' -or
    $rows.Count -lt 2 -or @($rows | Where-Object {$_.pid -ne $id.pid -or $_.birthFileTime -cne $id.birthFileTime}).Count){
    throw 'Expected a completed Samples recording and matching held counters'
}
$lo=[long]$rows[0].counterReadBeginQpc
$hi=[long]$rows[-1].counterReadEndQpc
if($lo -le 0 -or $lo -ge $hi){throw 'Invalid counter window'}
$archiveFile=Assert-OverlayOrdinaryPath $pkg
$decoder=@('Microsoft.Diagnostics.FastSerialization.dll','Microsoft.Diagnostics.Tracing.TraceEvent.dll')
$loader=[Runtime.Loader.AssemblyLoadContext]::Default
foreach($file in $decoder){
    $name=[IO.Path]::GetFileNameWithoutExtension($file)
    if($loader.Assemblies.GetName().Name -contains $name){throw 'Use a fresh PowerShell process for stack replay'}
}
$owned=$null
$files=[Collections.Generic.List[string]]::new()
$etlLease=[IO.File]::OpenRead($etl)
try {
    $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($etlLease))
    if($hash -ine $stop.sha256){throw 'ETL differs from the stop receipt'}
    $stream=[IO.File]::OpenRead($archiveFile.FullName)
    try {
        if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) -cne '37284F885E75326BBD1858BF19F20C9DA2818FEC7A3BD49803209209BE5FD38D'){throw 'TraceEvent package drift'}
        $stream.Position=0
        $archive=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
        try {
            $owned=(New-Item -ItemType Directory -Path (Join-Path $scratch ('OverlayStacks-'+[guid]::NewGuid().ToString('N')))).FullName
            foreach($file in $decoder+@('Dia2Lib.dll','TraceReloggerLib.dll')){
                $item=$archive.GetEntry("lib/netstandard2.0/$file")
                if(!$item){throw "Missing package entry: $file"}
                $dst=Join-Path $owned $file
                $read=$item.Open()
                try {
                    $write=[IO.File]::Open($dst,[IO.FileMode]::CreateNew)
                    $files.Add($dst)
                    try {$read.CopyTo($write)} finally {$write.Dispose()}
                } finally {$read.Dispose()}
            }
        } finally {$archive.Dispose()}
    } finally {$stream.Dispose()}
    foreach($file in $decoder){
        $assembly=[IO.File]::OpenRead((Join-Path $owned $file))
        try {$null=$loader.LoadFromStream($assembly)} finally {$assembly.Dispose()}
    }
    $references=@(Get-ChildItem -LiteralPath $ref -Filter '*.dll' -File | Select-Object -ExpandProperty FullName)+$files.ToArray()
    $type=Add-Type -ReferencedAssemblies $references -CompilerOptions '/nowarn:0618' -PassThru -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Microsoft.Diagnostics.Tracing;

public static class OverlaySteadyStacks {
    public static string Read(string path, int pid, long lo, long hi, int maxNativeRvas, int threadId) {
        using var source = new ETWTraceEventSource(path);
        var raw = new Dictionary<(int Tid, long Qpc), HashSet<int>>();
        var stacks = new Dictionary<(int Tid, long Qpc), HashSet<ulong>>();
        var images = new HashSet<(ulong Base, ulong Size)>();
        long first = long.MaxValue, last = 0;
        int lifetimeChanges = 0;
        var k = source.Kernel;
        k.ProcessStart += e => { if (e.ProcessID == pid && e.TimeStampQPC >= lo && e.TimeStampQPC <= hi) ++lifetimeChanges; };
        k.ProcessStop += e => { if (e.ProcessID == pid && e.TimeStampQPC >= lo && e.TimeStampQPC <= hi) ++lifetimeChanges; };
        k.ImageLoad += e => {
            if(e.ProcessID == pid && Path.GetFileName(e.FileName).Equals("YeManCC.exe", StringComparison.OrdinalIgnoreCase))
                images.Add((e.ImageBase, (ulong)e.ImageSize));
        };
        k.ImageDCStart += e => {
            if(e.ProcessID == pid && Path.GetFileName(e.FileName).Equals("YeManCC.exe", StringComparison.OrdinalIgnoreCase))
                images.Add((e.ImageBase, (ulong)e.ImageSize));
        };
        k.ImageDCStop += e => {
            if(e.ProcessID == pid && Path.GetFileName(e.FileName).Equals("YeManCC.exe", StringComparison.OrdinalIgnoreCase))
                images.Add((e.ImageBase, (ulong)e.ImageSize));
        };
        k.PerfInfoSample += e => {
            var at = e.TimeStampQPC;
            first = Math.Min(first, at); last = Math.Max(last, at);
            if(at < lo || at >= hi) return;
            var key = (e.ThreadID, at);
            if(!raw.TryGetValue(key, out var owners)) raw.Add(key, owners = new HashSet<int>());
            owners.Add(e.ProcessID);
        };
        k.StackWalkStack += e => {
            var at = e.EventTimeStampQPC;
            if(e.ProcessID != pid || at < lo || at >= hi || e.FrameCount == 0) return;
            var key = (e.ThreadID, at);
            if(!stacks.TryGetValue(key, out var frames)) stacks.Add(key, frames = new HashSet<ulong>());
            for(int i = 0; i < e.FrameCount; ++i) frames.Add(e.InstructionPointer(i));
        };
        source.Process();
        if(lifetimeChanges != 0) throw new InvalidDataException("Target changed lifetime in the observed window");
        var matched = stacks.Where(x => raw.TryGetValue(x.Key, out var owners) && owners.All(p => p <= 0 || p == pid)).ToArray();
        var threadRows = matched.GroupBy(x => x.Key.Tid).Select(g => new { tid = g.Key, samples = g.Count() })
            .OrderByDescending(g => g.samples).ThenBy(g => g.tid).ToArray();
        var image = images.Count == 1 ? images.Single() : default;
        var nativeRvas = matched.Where(x => threadId == 0 || x.Key.Tid == threadId)
            .SelectMany(x => x.Value.Where(ip => ip >= image.Base && ip - image.Base < image.Size).Select(ip => ip - image.Base))
            .GroupBy(x => x).Select(g => (Rva: g.Key, Samples: g.Count())).ToArray();
        var rvas = nativeRvas.OrderByDescending(g => g.Samples).ThenBy(g => g.Rva).Take(maxNativeRvas)
            .Select(g => new { rva = g.Rva.ToString("x"), samples = g.Samples }).ToArray();
        return JsonSerializer.Serialize(new { source.EventsLost, source.NumberOfProcessors, lo, hi, firstSampleQpc = first,
            lastSampleQpc = last, sampledEnvelopeContainsWindow = first <= lo && last >= hi, targetStackKeys = stacks.Count,
            matchedSamples = matched.Length, nativeImageRanges = images.Count, uniqueNativeRvas = nativeRvas.Length, threadRows, rvas });
    }
}
'@
    $result=[OverlaySteadyStacks]::Read($etl,[int]$id.pid,$lo,$hi,$MaxNativeRvas,$ThreadId) | ConvertFrom-Json -AsHashtable
    if($ThreadId){
        $selected=@($result.threadRows | Where-Object tid -EQ $ThreadId)
        if($selected.Count -ne 1){throw 'Thread has no matched samples in the capture window'}
        $result.nativeRvaThreadId=$ThreadId
        $result.nativeRvaThreadSamples=$selected[0].samples
    }
    $result.etlSha256=$hash
    $result.pid=$id.pid
    $result.birthFileTime=$id.birthFileTime
    $result.exeSha256=$id.diskImageSha256
    $result.limit='Exact thread/QPC joins only; the global sample envelope does not show per-CPU completeness or symbolic source attribution.'
    $result | ConvertTo-Json -Depth 8
} finally {
    $etlLease.Dispose()
    foreach($file in $files){[IO.File]::Delete($file)}
    if($owned){[IO.Directory]::Delete($owned,$false)}
}
