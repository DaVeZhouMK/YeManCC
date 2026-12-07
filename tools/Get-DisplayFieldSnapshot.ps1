[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('before', 'after')]
    [string] $Phase
)

$culture = [Globalization.CultureInfo]::InvariantCulture
$started = [DateTimeOffset]::Now
$displays = @()
$errorType = $null
try {
    Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
    $displays = @(foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
        $bounds = $screen.Bounds
        [ordered]@{
            deviceName = $screen.DeviceName.TrimEnd([char]0)
            primary = $screen.Primary
            bounds = [ordered]@{ x = $bounds.X; y = $bounds.Y; width = $bounds.Width; height = $bounds.Height }
        }
    })
    $state = if ($displays.Count) { 'reported-desktop-layout' } else { 'no-desktop-displays-reported' }
} catch {
    $state = 'query-failed'
    $displays = @()
    $errorType = $_.Exception.GetType().FullName
}

$pathRows = @()
$pathState = 'query-failed'
$pathErrorType = $null
$win32Result = $null
try {
    if (-not ('Ymcc.FieldDisplayPaths' -as [type])) {
        Add-Type -ErrorAction Stop -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace Ymcc {
    public static class FieldDisplayPaths {
        public struct Luid { public uint Low; public int High; }
        public struct Rate { public uint Numerator, Denominator; }
        public struct Source { public Luid Adapter; public uint Id, ModeIndex, Status; }
        public struct Target {
            public Luid Adapter;
            public uint Id, ModeIndex, Technology, Rotation, Scaling;
            public Rate RefreshRate;
            public uint ScanLineOrdering;
            public int Available;
            public uint Status;
        }
        public struct Path { public Source Source; public Target Target; public uint Flags; }
        // Reserve the complete DISPLAYCONFIG_MODE_INFO union; only path data is projected.
        [StructLayout(LayoutKind.Explicit, Size = 64)]
        private struct Mode { [FieldOffset(16)] public ulong PixelRate; }
        [DllImport("user32.dll", ExactSpelling = true)]
        private static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
        [DllImport("user32.dll", ExactSpelling = true)]
        private static extern int QueryDisplayConfig(uint flags, ref uint paths, [Out] Path[] entries,
            ref uint modes, [Out] Mode[] modeEntries, IntPtr topology);

        public static int Read(out Path[] result) {
            const uint active = 2;
            const int insufficientBuffer = 122;
            result = new Path[0];
            for (int attempt = 0; attempt < 3; ++attempt) {
                uint paths, modes;
                int error = GetDisplayConfigBufferSizes(active, out paths, out modes);
                if (error != 0) return error;
                if (paths > 4096 || modes > 8192) throw new InvalidOperationException("Display data exceeds snapshot limit.");
                var entries = new Path[Math.Max(1u, paths)];
                var modeEntries = new Mode[Math.Max(1u, modes)];
                error = QueryDisplayConfig(active, ref paths, entries, ref modes, modeEntries, IntPtr.Zero);
                if (error == insufficientBuffer) continue;
                if (error != 0) return error;
                Array.Resize(ref entries, checked((int)paths));
                result = entries;
                return 0;
            }
            return insufficientBuffer;
        }
    }
}
'@
    }
    $paths = $null
    $win32Result = [Ymcc.FieldDisplayPaths]::Read([ref]$paths)
    if ($win32Result -eq 0) {
        $pathRows = @(foreach ($path in $paths) {
            [ordered]@{
                sourceAdapter = '{0:X8}:{1:X8}' -f $path.Source.Adapter.High, $path.Source.Adapter.Low
                sourceId = $path.Source.Id
                targetAdapter = '{0:X8}:{1:X8}' -f $path.Target.Adapter.High, $path.Target.Adapter.Low
                targetId = $path.Target.Id
                outputTechnology = $path.Target.Technology
                targetAvailable = $path.Target.Available -ne 0
                pathFlags = $path.Flags
            }
        })
        $pathState = if ($pathRows.Count) { 'reported-active-paths' } else { 'no-active-paths-reported' }
    }
} catch {
    $pathErrorType = $_.Exception.GetType().FullName
}

[ordered]@{
    schemaVersion = 1
    phase = $Phase.ToLowerInvariant()
    startedLocal = $started.ToString('o', $culture)
    finishedLocal = [DateTimeOffset]::Now.ToString('o', $culture)
    state = $state
    displays = $displays
    errorType = $errorType
    activePathReadbackV1 = [ordered]@{
        state = $pathState
        win32Result = $win32Result
        errorType = $pathErrorType
        paths = $pathRows
    }
    scope = 'Desktop layout and active paths are separate reads in this session. Not physical output, request attribution, or a named topology verdict.'
} | ConvertTo-Json -Depth 5
