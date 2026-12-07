#requires -Version 7.4
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$StackReport)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'OverlaySettings0045Slot.ps1')
$image=(Assert-OverlayOrdinaryPath $Exe).FullName
$report=Get-Content -LiteralPath $StackReport -Raw | ConvertFrom-Json
$sha=(Get-FileHash -LiteralPath $image).Hash
if($sha -ine $report.exeSha256 -or $report.nativeImageRanges -ne 1 -or $report.EventsLost -ne 0){
    throw 'Stack report is not bound to this executable and one trace module range'
}
$pdb=(Assert-OverlayOrdinaryPath ([IO.Path]::ChangeExtension($image,'pdb'))).FullName
$null=Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Diagnostics;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class OverlayLocalSymbols {
    [StructLayout(LayoutKind.Sequential)] struct Symbol {
        public uint SizeOfStruct, TypeIndex;
        public ulong Reserved0, Reserved1;
        public uint Index, Size;
        public ulong ModBase;
        public uint Flags;
        public ulong Value, Address;
        public uint Register, Scope, Tag, NameLen, MaxNameLen;
        public byte Name;
    }
    [StructLayout(LayoutKind.Sequential)] struct Line {
        public uint SizeOfStruct;
        public IntPtr Key;
        public uint LineNumber;
        public IntPtr FileName;
        public ulong Address;
    }
    [DllImport("dbghelp.dll", ExactSpelling=true)] static extern uint SymSetOptions(uint options);
    [DllImport("dbghelp.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool SymInitializeW(IntPtr process, string path, bool invade);
    [DllImport("dbghelp.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern ulong SymLoadModuleExW(IntPtr process, IntPtr file, string image, string module, ulong address, uint size, IntPtr data, uint flags);
    [DllImport("dbghelp.dll", ExactSpelling=true, SetLastError=true)]
    static extern bool SymFromAddr(IntPtr process, ulong address, out ulong displacement, IntPtr symbol);
    [DllImport("dbghelp.dll", ExactSpelling=true, SetLastError=true)]
    static extern bool SymGetLineFromAddr64(IntPtr process, ulong address, out uint displacement, ref Line line);
    [DllImport("dbghelp.dll", ExactSpelling=true)] static extern bool SymCleanup(IntPtr process);

    public record Result(string Rva, string Name, ulong Displacement, string File, uint Line);
    public static Result[] Read(string image, ulong[] rvas) {
        using var self = Process.GetCurrentProcess();
        IntPtr h = self.Handle;
        // Exact private symbols only, no ambient symbol path or prompts.
        SymSetOptions(0x2 | 0x10 | 0x100 | 0x200 | 0x400 | 0x8000 | 0x80000);
        if(!SymInitializeW(h, Path.GetDirectoryName(image), false)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            ulong origin = SymLoadModuleExW(h, IntPtr.Zero, image, null, 0x180000000, 0, IntPtr.Zero, 0);
            if(origin == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
            int size = Marshal.SizeOf<Symbol>(), nameOffset = Marshal.OffsetOf<Symbol>(nameof(Symbol.Name)).ToInt32();
            IntPtr buffer = Marshal.AllocHGlobal(size + 2048);
            try {
                return Array.ConvertAll(rvas, rva => {
                    Marshal.StructureToPtr(new Symbol { SizeOfStruct = (uint)size, MaxNameLen = 2048 }, buffer, false);
                    string name = null, file = null;
                    ulong displacement = 0;
                    var line = new Line { SizeOfStruct = (uint)Marshal.SizeOf<Line>() };
                    if(SymFromAddr(h, origin + rva, out displacement, buffer)) {
                        var info = Marshal.PtrToStructure<Symbol>(buffer);
                        if(info.ModBase == origin && info.NameLen > 0 && info.NameLen < 2048)
                            name = Marshal.PtrToStringAnsi(buffer + nameOffset, (int)info.NameLen);
                    }
                    if(name != null && SymGetLineFromAddr64(h, origin + rva, out _, ref line))
                        file = Marshal.PtrToStringAnsi(line.FileName);
                    return new Result(rva.ToString("x"), name, displacement, file, file == null ? 0 : line.LineNumber);
                });
            } finally { Marshal.FreeHGlobal(buffer); }
        } finally { SymCleanup(h); }
    }
}
'@
$rows=@($report.rvas)
$rvas=[ulong[]]@($rows | ForEach-Object {[Convert]::ToUInt64($_.rva,16)})
$symbols=@([OverlayLocalSymbols]::Read($image,$rvas))
[pscustomobject]@{exeSha256=$sha;pdbSha256=(Get-FileHash -LiteralPath $pdb).Hash;etlSha256=$report.etlSha256;
    resolved=@($symbols | Where-Object Name).Count;rows=@(for($i=0;$i -lt $symbols.Count;$i++){
        [pscustomobject]@{rva=$symbols[$i].Rva;samples=$rows[$i].samples;name=$symbols[$i].Name;
            displacement=$symbols[$i].Displacement;file=$symbols[$i].File;line=$symbols[$i].Line}
    })} | ConvertTo-Json -Depth 6
