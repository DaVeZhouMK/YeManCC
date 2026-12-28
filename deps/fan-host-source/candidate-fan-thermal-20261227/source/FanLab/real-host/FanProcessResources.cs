using System.Runtime.InteropServices;

namespace YeManFanHost;

internal static class FanProcessResources
{
    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryCounters
    {
        internal uint Size, PageFaultCount;
        internal nuint PeakWorkingSet, WorkingSet, PeakPaged, Paged, PeakNonPaged, NonPaged,
            Pagefile, PeakPagefile, PrivateUsage;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ThreadInformation
    {
        internal uint ThreadsCaptured, ContextLength;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll")]
    private static extern bool K32GetProcessMemoryInfo(IntPtr process, out MemoryCounters counters, uint size);

    [DllImport("kernel32.dll")]
    private static extern uint PssCaptureSnapshot(IntPtr process, uint flags, uint context, out IntPtr snapshot);

    [DllImport("kernel32.dll")]
    private static extern uint PssQuerySnapshot(IntPtr snapshot, int kind, out ThreadInformation threads, uint size);

    [DllImport("kernel32.dll")]
    private static extern uint PssFreeSnapshot(IntPtr process, IntPtr snapshot);

    [StructLayout(LayoutKind.Sequential)]
    private struct Entry
    {
        internal uint ExitStatus;
        internal IntPtr Teb;
        internal uint Pid, Tid;
        internal nuint Mask;
        internal int Priority, Base;
        internal IntPtr Arg;
        internal ushort Call;
        internal System.Runtime.InteropServices.ComTypes.FILETIME Created, Exit, Kernel, User;
        internal IntPtr Start;
        internal System.Runtime.InteropServices.ComTypes.FILETIME Capture;
        internal uint Flags;
        internal ushort Suspend, Size;
        internal IntPtr Context;
    }
    [DllImport("kernel32.dll")] static extern uint PssWalkMarkerCreate(IntPtr allocator, out IntPtr marker);
    [DllImport("kernel32.dll")] static extern uint PssWalkMarkerFree(IntPtr marker);
    [DllImport("kernel32.dll")] static extern uint PssWalkSnapshot(IntPtr snapshot, int kind, IntPtr marker, out Entry entry, uint size);
    internal readonly record struct Sample(long WorkingSet, long PrivateBytes, int Threads, long? StaTicks);

    private static long Ticks(System.Runtime.InteropServices.ComTypes.FILETIME time) =>
        ((long)time.dwHighDateTime << 32) | (uint)time.dwLowDateTime;

    // A thread-only snapshot of this process. Never capture memory or thread contexts.
    internal static Sample? Read(uint? staId)
    {
        const uint captureThreads = 0x80;
        const int queryThreads = 5, walkThreads = 3;
        const uint noMoreItems = 259, terminated = 1;
        try
        {
            var self = GetCurrentProcess();
            if (!K32GetProcessMemoryInfo(self, out var memory, (uint)Marshal.SizeOf<MemoryCounters>())) return null;
            if (PssCaptureSnapshot(self, captureThreads, 0, out var snapshot) != 0) return null;
            uint snapshotStatus, markerStatus;
            int live = 0;
            long? staTicks = null;
            try
            {
                if (PssQuerySnapshot(snapshot, queryThreads, out var info, (uint)Marshal.SizeOf<ThreadInformation>()) != 0)
                    return null;
                if (PssWalkMarkerCreate(IntPtr.Zero, out var marker) != 0) return null;
                try
                {
                    uint seen = 0;
                    while (true)
                    {
                        var status = PssWalkSnapshot(snapshot, walkThreads, marker, out var entry, (uint)Marshal.SizeOf<Entry>());
                        if (status == noMoreItems) break;
                        if (status != 0 || entry.Pid != Environment.ProcessId || ++seen > info.ThreadsCaptured) return null;
                        if ((entry.Flags & terminated) != 0) continue;
                        live++;
                        if (entry.Tid == staId) staTicks = checked(Ticks(entry.User) + Ticks(entry.Kernel));
                    }
                    if (seen != info.ThreadsCaptured || live == 0 || (staId.HasValue && !staTicks.HasValue)) return null;
                }
                finally { markerStatus = PssWalkMarkerFree(marker); }
            }
            finally { snapshotStatus = PssFreeSnapshot(self, snapshot); }
            if (markerStatus != 0 || snapshotStatus != 0) return null;
            return new Sample((long)memory.WorkingSet, (long)memory.PrivateUsage, live, staTicks);
        }
        catch (Exception ex) when (ex is EntryPointNotFoundException or DllNotFoundException or OverflowException)
        {
            return null;
        }
    }
}
