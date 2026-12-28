using System.Diagnostics;
using System.Text.Json;
using Microsoft.Diagnostics.Tracing;
using Microsoft.Diagnostics.Tracing.Etlx;
using Microsoft.Diagnostics.Tracing.Parsers.Kernel;

// Discovery is offline: scheduled residency selects windows, samples describe them.
static class PeakSweep
{
    const long Ms = TimeSpan.TicksPerMillisecond;
    static readonly int[] WindowWidthsMs = [10, 25, 100, 250];
    static IEnumerable<int> Widths(bool includeSecond) =>
        includeSecond ? WindowWidthsMs.Append(1000) : WindowWidthsMs;
    sealed record Slot(long A, long B, TraceProcess Process, int Tid, string ThreadInstance);
    sealed record Unbound(Run Run, string Reason);
    sealed record Peak(long A, long B, long Ticks);
    // Thread names are untrusted trace data. Only retain known browser roles.
    static string? BrowserThreadRole(string? name) => name switch
    {
        "CrRendererMain" or "CrBrowserMain" or "Chrome_IOThread" or "Compositor" or
        "VideoFrameCompositor" or "ThreadPoolForegroundWorker" or "ThreadPoolBackgroundWorker" => name,
        _ => null
    };
    static readonly Integral NoExclusions = new(Array.Empty<(long, long)>());
    sealed class Integral
    {
        public readonly long[] Points;
        readonly long[] area, running;
        public Integral(IEnumerable<(long A, long B)> spans)
        {
            var edges = new SortedDictionary<long, int>();
            foreach (var (a, b) in spans)
            {
                edges[a] = edges.GetValueOrDefault(a) + 1;
                edges[b] = edges.GetValueOrDefault(b) - 1;
            }
            Points = edges.Keys.ToArray(); area = new long[Points.Length]; running = new long[Points.Length];
            for (int i = 0; i < Points.Length; ++i)
            {
                if (i > 0) area[i] = area[i-1] + running[i-1] * (Points[i] - Points[i-1]);
                running[i] = (i == 0 ? 0 : running[i-1]) + edges[Points[i]];
            }
        }
        long At(long t)
        {
            int i = Array.BinarySearch(Points, t);
            if (i < 0) i = ~i - 1;
            return i < 0 ? 0 : area[i] + running[i] * (t - Points[i]);
        }
        public long Between(long a, long b) => At(b) - At(a);
    }

    static long Overlap(long a, long b, long lo, long hi) => Math.Max(0, Math.Min(b, hi) - Math.Max(a, lo));
    static bool MatchesFinalSwitchOut(Run run, long indexedStart, long indexedStop) =>
        run.OwnerStopAtSwitchOut == indexedStop && indexedStart <= run.RawA &&
        run.RawA < indexedStop && indexedStop < run.RawB &&
        (run.Thread.Owner?.Start is not long observedStart || observedStart == indexedStart);
    static Peak[] Pick(Integral signal, Integral problem, long begin, long end, long width, int limit = 3)
    {
        // On each interval between these breakpoints, the sliding integral is linear.
        var edges = signal.Points.Concat(problem.Points).Distinct().ToArray();
        var remaining = new List<(long A, long B)> { (begin, end) };
        var result = new List<Peak>();
        for (int i = 0; i < limit; i++)
        {
            Peak? best = null;
            foreach (var (lo, hi) in remaining.Where(r => r.B - r.A >= width))
            foreach (var a in edges.Concat(edges.Select(t => t - width)).Append(lo).Append(hi - width))
            {
                if (a < lo || a + width > hi || problem.Between(a, a + width) != 0) continue;
                long n = signal.Between(a, a + width);
                if (n > 0 && (best == null || n > best.Ticks || n == best.Ticks && a < best.A)) best = new(a, a + width, n);
            }
            if (best == null) break;
            result.Add(best);
            var block = remaining.Single(r => r.A <= best.A && r.B >= best.B);
            remaining.Remove(block); remaining.Add((block.A, best.A)); remaining.Add((best.B, block.B));
        }
        return result.ToArray();
    }

    static IEnumerable<(int Width, Peak Peak)> PickWidths(Integral signal, Integral problem, long lo, long hi, bool includeSecond = false) =>
        Widths(includeSecond).SelectMany(width => Pick(signal, problem, lo, hi, width * Ms).Select(peak => (width, peak)));

    static long Maximum(Integral signal, long lo, long hi, long width) =>
        Pick(signal, NoExclusions, lo, hi, width, limit: 1).FirstOrDefault()?.Ticks ?? 0;

    public static int Run(string[] args)
    {
        string? output = null;
        bool created = false;
        try
        {
            bool includeSecond = args.Length >= 3 && args[^1] == "--include-1s";
            if (includeSecond) args = args[..^1];
            bool fullFocusStacks = args.Length == 5 && args[4] == "--focus-all-stacks";
            bool fileIoWithHostStacks = args.Length == 4 && args[2] == "--file-io" && args[3] == "--host-all-stacks";
            bool fullHostStacks = (args.Length == 3 && args[2] == "--host-all-stacks") || fileIoWithHostStacks;
            bool fileIo = (args.Length == 3 && args[2] == "--file-io") || fileIoWithHostStacks;
            if (args.Length != 2 && !fullHostStacks && !fileIo && !((args.Length == 4 || fullFocusStacks) && args[2] == "--focus"))
                throw new ArgumentException("--peak-sweep <captureRoot> <freshOutputRoot> [--file-io [--host-all-stacks] | --host-all-stacks | --focus <verified-process-receipt.json> [--focus-all-stacks]] [--include-1s]");
            string root = Path.GetFullPath(args[0]); output = Path.GetFullPath(args[1]);
            if (File.Exists(output) || Directory.Exists(output)) throw new InvalidDataException("Output must be fresh.");
            Directory.CreateDirectory(output); created = true;
            var identity = Program.Read(Path.Combine(root, "IDENTITY.json"));
            var window = Program.Read(Path.Combine(root, "PEAK-SWEEP-WINDOW.json"));
            var stop = Program.Read(Path.Combine(root, "WPR-STOP.json"));
            var etl = Path.Combine(root, "YMCC-CPU.etl");
            var sha = Program.Hash(etl);
            if (!stop.GetProperty("traceSaved").GetBoolean() || Program.I(stop, "exitCode") != 0 ||
                Program.S(stop, "sha256") != sha || Program.S(stop, "onlyOwnInstanceStopped") != Program.S(identity, "instanceName") ||
                !identity.GetProperty("peakSweep").GetBoolean() || Program.S(identity, "profile") != (fileIo ? "YmccCpuFileIo.Verbose.File" : "YmccCpuScheduling.Verbose.File") ||
                (fileIo && Program.S(window, "profileMode") != "FileIO") ||
                Program.I(window, "formatVersion") != 1 || !window.GetProperty("heldAlive").GetBoolean() ||
                Program.I(window, "pid") != Program.I(identity, "pid") || Program.I(window, "birthFileTime") != Program.I(identity, "birthFileTime") ||
                Program.S(window, "diskImageSha256") != Program.S(identity, "diskImageSha256")) throw new InvalidDataException("Capture identity or saved ETL verification failed.");
            int pid = checked((int)Program.I(identity, "pid"));
            long birth = DateTime.FromFileTimeUtc(Program.I(identity, "birthFileTime")).Ticks;
            long lo = Program.Utc(Program.S(window, "beginUtc")), hi = Program.Utc(Program.S(window, "endUtc"));
            if (pid <= 0 || birth >= lo || hi - lo < 1000 * Ms || hi - lo > 61_000 * Ms) throw new InvalidDataException("Invalid capture time or PID.");
            using var source = new ETWTraceEventSource(etl);
            var model = new Model(lo, hi, source.NumberOfProcessors, (hi-lo)/(decimal)Ms, pid);
            var k = source.Kernel;
            var watch = Stopwatch.StartNew(); long count = 0;
            long T(TraceEvent e)
            {
                if ((++count & 16383) == 0 && (watch.Elapsed.TotalSeconds > 55 || count > 50_000_000))
                    throw new InvalidDataException("Offline ETW analysis limit reached.");
                return e.TimeStamp.ToUniversalTime().Ticks;
            }
            k.ProcessStart += e => model.Process(e.ProcessID, e.ParentID, e.ImageFileName, T(e), true);
            k.ProcessDCStart += e => model.Process(e.ProcessID, e.ParentID, e.ImageFileName, T(e), false);
            k.ProcessStop += e => model.StopProcess(e.ProcessID, T(e), e.ImageFileName);
            k.ThreadStart += e => model.Thread(e.ThreadID, e.ProcessID, T(e), true, BrowserThreadRole(e.ThreadName));
            k.ThreadDCStart += e => model.Thread(e.ThreadID, e.ProcessID, T(e), false, BrowserThreadRole(e.ThreadName));
            k.ThreadStop += e => model.StopThread(e.ThreadID, T(e), e.ProcessID);
            k.ThreadCSwitch += e => model.Switch(e.ProcessorNumber, T(e), e.OldThreadID, e.OldProcessID, e.NewThreadID, e.NewProcessID, e.NewProcessName);
            source.Process();
            if (source.EventsLost != 0 || model.Switches == 0 || model.TargetLifecycleConflict || lo < source.SessionStartTime.ToUniversalTime().Ticks || hi > source.SessionEndTime.ToUniversalTime().Ticks)
                throw new InvalidDataException($"Unusable scheduler trace: lost={source.EventsLost}, switches={model.Switches}, rootConflict={model.TargetLifecycleConflict}, window={Program.Iso(lo)}..{Program.Iso(hi)}.");
            var index = Path.Combine(output, "temporary.etlx");
            try
            {
                TraceLog.CreateFromEventTraceLogFile(etl, index);
                using var log = new TraceLog(index);
                if (log.EventsLost != 0 || log.Truncated) throw new InvalidDataException("Incomplete stack index.");
                var (report, focusStacks) = Analyze(log, model, lo, hi, birth, pid, source.NumberOfProcessors, Program.S(identity, "imagePath"),
                    args.Length >= 4 && !fileIoWithHostStacks ? Program.Read(args[3]) : null, fullFocusStacks, fullHostStacks, fileIo, includeSecond);
                Program.Save(Path.Combine(output, "PEAKS.json"), new { etl, sha256 = sha, eventsLost = source.EventsLost, report });
                if (focusStacks != null)
                {
                    if (fullHostStacks)
                        Program.Save(Path.Combine(output, "HOST-STACKS.json"), new { etl, sha256 = sha, hostStacks = focusStacks });
                    else
                        Program.Save(Path.Combine(output, "FOCUS-STACKS.json"), new { etl, sha256 = sha, focusStacks });
                }
            }
            finally { File.Delete(index); }
            Console.WriteLine(Path.Combine(output, "PEAKS.json"));
            return 0;
        }
        catch (Exception ex)
        {
            if (created) Program.Save(Path.Combine(output!, "ERROR.json"), new { status = "REJECTED", error = ex.ToString() });
            Console.Error.WriteLine(ex.Message); return 2;
        }
    }

    static Peak[] Bursts(Integral signal, Integral problem, long lo, long hi)
    {
        // Fixed 1 ms scan, 15 CPU-ms in 25 wall-ms, coalescing qualifying starts within 250 ms.
        Peak? best = null;
        long last = 0;
        var result = new List<Peak>();
        for (long a = lo; a + 25 * Ms <= hi; a += Ms)
        {
            long b = a + 25 * Ms, value = signal.Between(a, b);
            if (value < 15 * Ms || problem.Between(a, b) != 0) continue;
            if (best != null && a - last > 250 * Ms) { result.Add(best); best = null; }
            if (best == null || value > best.Ticks) best = new(a, b, value);
            last = a;
        }
        if (best != null) result.Add(best);
        return result.ToArray();
    }

    static (object Report, object? FullStacks) Analyze(TraceLog log, Model model, long lo, long hi, long birth, int pid, int cpus, string image, JsonElement? focusReceipt, bool fullFocusStacks, bool fullHostStacks, bool fileIo = false, bool includeSecond = false)
    {
        long Start(TraceProcess p) => p.StartTime.ToUniversalTime().Ticks;
        long End(TraceProcess p) => p.EndTime.ToUniversalTime().Ticks;
        var byPid = log.Processes.ToLookup(p => p.ProcessID);
        var target = byPid[pid].Single(p => p.Name.Equals(Path.GetFileNameWithoutExtension(image), StringComparison.OrdinalIgnoreCase) &&
            p.LoadedModules.Any(m => m.FilePath.Equals(image, StringComparison.OrdinalIgnoreCase)) &&
            (Math.Abs(Start(p) - birth) < Ms || (p.StartTimeRelativeMsec == 0 && birth < Start(p))) && Start(p) <= lo && End(p) >= hi);
        var rootModule = target.LoadedModules.Single(m => m.FilePath.Equals(image, StringComparison.OrdinalIgnoreCase)).ModuleFile;
        TraceProcess? focus = null;
        if (focusReceipt is JsonElement receipt)
        {
            int selectedPid = checked((int)Program.I(receipt, "pid"));
            long selectedBirth = DateTime.FromFileTimeUtc(Program.I(receipt, "birthFileTime")).Ticks;
            var selectedImage = Program.S(receipt, "imagePath");
            if (!receipt.GetProperty("sameInstance").GetBoolean() || Program.Utc(Program.S(receipt,"beforeUtc")) > lo ||
                Program.Utc(Program.S(receipt,"afterUtc")) < hi || selectedBirth >= lo || selectedPid <= 0 || selectedPid == pid)
                throw new InvalidDataException("Focus process receipt does not bracket the recording window.");
            focus = byPid[selectedPid].Single(p =>
                p.Name.Equals(Path.GetFileNameWithoutExtension(selectedImage), StringComparison.OrdinalIgnoreCase) &&
                p.LoadedModules.Any(m => m.FilePath.Equals(selectedImage, StringComparison.OrdinalIgnoreCase)) &&
                (Math.Abs(Start(p) - selectedBirth) < Ms || (p.StartTimeRelativeMsec == 0 && selectedBirth < Start(p))) && Start(p) <= lo && End(p) >= hi);
        }
        var family = new HashSet<TraceProcess> { target };
        // Process instances, not PID alone: a short-lived child can exit before capture stops.
        foreach (var p in log.Processes.OrderBy(Start).ThenBy(p => p.ProcessIndex))
        {
            if (p == target || p.ProcessID <= 0 || p.ParentID <= 0 || Start(p) >= hi || End(p) <= lo) continue;
            var parents = byPid[p.ParentID].Where(q => q != p && Start(q) <= Start(p) && Start(p) < End(q)).ToArray();
            if (parents.Length == 1 && family.Contains(parents[0])) family.Add(p);
        }
        // Rundown siblings share the trace start timestamp, so their rows need not be parent-first.
        for (int n = -1; n != family.Count;)
        {
            n = family.Count;
            foreach (var p in log.Processes.Where(p => p.ProcessID > 0 && p.ParentID > 0 && p.StartTimeRelativeMsec == 0 && End(p) > lo))
            {
                var parents = byPid[p.ParentID].Where(q => q != p && q.StartTimeRelativeMsec == 0 && End(q) > Start(p)).ToArray();
                if (parents.Length == 1 && family.Contains(parents[0])) family.Add(p);
            }
            foreach (var p in log.Processes.Where(p => !family.Contains(p) && p.ProcessID > 0 && p.ParentID > 0 && Start(p) < hi && End(p) > lo))
            {
                var parents = byPid[p.ParentID].Where(q => q != p && Start(q) <= Start(p) && Start(p) < End(q)).ToArray();
                if (parents.Length == 1 && family.Contains(parents[0])) family.Add(p);
            }
        }
        string Role(TraceProcess p) => p == target ? "host" : !p.Name.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase) ? p.Name :
            (p.CommandLine ?? "").Split(' ').FirstOrDefault(a => a.StartsWith("--type=", StringComparison.Ordinal))?[7..].Trim('"')
            ?? (string.IsNullOrWhiteSpace(p.CommandLine) ? "webview-role-unknown" : "webview-browser");
        var roles = family.ToDictionary(p => p, Role);
        if (focus != null) roles.TryAdd(focus, Role(focus));
        var slots = new List<Slot>(); var unknown = new List<Unbound>();
        var rendererThreads = new Dictionary<(TraceProcess Process, int Tid, string Instance), (string? Name, long Ticks)>();
        int boundFinalSwitchOutRuns = 0;
        long boundFinalSwitchOutTicks = 0;
        foreach (var r in model.Runs)
        {
            int owner = r.Thread.Owner?.Pid ?? -1;
            if (owner == 0) continue;
            var matches = byPid[owner].Where(p => Start(p) <= r.A && End(p) >= r.B).Take(2).ToArray();
            if (matches.Length == 0 && r.OwnerStopAtSwitchOut.HasValue)
            {
                // A real switch-out can close a run after the process stop event.
                // Do not extend the indexed life or accept an overlapping generation.
                var intersecting = byPid[owner].Where(p => Start(p) < r.RawB && End(p) > r.RawA).Take(2).ToArray();
                if (intersecting.Length == 1 && MatchesFinalSwitchOut(r, Start(intersecting[0]), End(intersecting[0])))
                {
                    matches = intersecting;
                    ++boundFinalSwitchOutRuns;
                    boundFinalSwitchOutTicks += r.B-r.A;
                }
            }
            if (matches.Length != 1)
            {
                unknown.Add(new(r, owner < 0 ? "thread-owner-unknown" : matches.Length > 1 ? "overlapping-process-instances" :
                    byPid.Contains(owner) ? "outside-process-lifetime" : "process-instance-missing"));
                continue;
            }
            if (!roles.TryGetValue(matches[0], out var role)) continue;
            slots.Add(new(r.A, r.B, matches[0], r.Thread.Tid, r.Thread.Key));
            if (role == "renderer" && family.Contains(matches[0]))
            {
                var key = (matches[0], r.Thread.Tid, r.Thread.Key);
                var ticks = rendererThreads.GetValueOrDefault(key).Ticks + (r.B - r.A);
                rendererThreads[key] = (r.Thread.ObservedRole, ticks);
            }
        }
        var gaps = new List<(long A, long B)>();
        var byCpu = model.Runs.ToLookup(r => r.Cpu);
        bool overlappingRuns = false;
        for (int cpu = 0; cpu < cpus; cpu++)
        {
            long cursor = lo;
            foreach (var r in byCpu[cpu])
            {
                if (r.A < cursor) overlappingRuns = true;
                if (r.A > cursor) gaps.Add((cursor, r.A));
                cursor = Math.Max(cursor, r.B);
            }
            if (cursor < hi) gaps.Add((cursor, hi));
        }
        var unresolved = gaps.Concat(unknown.Select(u => (u.Run.A, u.Run.B))).ToArray();
        var problem = new Integral(unresolved);
        var groups = new[] { (Name: "tree", Slots: slots.Where(s => family.Contains(s.Process)).ToList()), (Name: "host", Slots: slots.Where(s => s.Process == target).ToList()),
            (Name: "webview", Slots: slots.Where(s => family.Contains(s.Process) && s.Process.Name.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase)).ToList()) };
        var selected = groups.SelectMany(g =>
            PickWidths(new Integral(g.Slots.Select(s => (s.A, s.B))), problem, lo, hi, includeSecond)
                .Select(p => (g.Name, p.Width, p.Peak, g.Slots))).ToArray();
        var focusSlots = focus == null ? new List<Slot>() : slots.Where(s => s.Process == focus).ToList();
        var focusSignal = new Integral(focusSlots.Select(s => (s.A, s.B)));
        var focusBursts = focus == null ? Array.Empty<Peak>() : Bursts(focusSignal, problem, lo, hi);
        var relevant = new Dictionary<Peak, List<(TraceProcess Process, int Tid, string ThreadInstance, int Weight, string[] Frames)>>();
        foreach (var s in selected) relevant.TryAdd(s.Peak, new());
        foreach (var p in focusBursts) relevant.TryAdd(p, new());
        var runningByThread = slots.ToLookup(s => (s.Process, s.Tid));
        var stackTarget = fullHostStacks ? target : fullFocusStacks ? focus : null;
        long unjoinedSamples = 0;
        long focusEvents = 0, focusWeight = 0, focusUnjoinedWeight = 0, focusMissingStackWeight = 0, focusTruncatedWeight = 0;
        var focusStackWeights = new Dictionary<(string Stack, bool Truncated), long>();
        var fileIoStackWeights = new Dictionary<(int Tid, string Instance, string Stack, bool Truncated), long>();
        foreach (var e in log.Events.ByEventType<SampledProfileTraceData>())
        {
            long at = e.TimeStamp.ToUniversalTime().Ticks;
            var p = byPid[e.ProcessID].SingleOrDefault(x => roles.ContainsKey(x) && Start(x) <= at && at < End(x));
            if (p == null) continue;
            var windows = relevant.Where(x => x.Key.A <= at && at < x.Key.B).ToArray();
            bool collectFocus = p == stackTarget && lo <= at && at < hi;
            if (windows.Length == 0 && !collectFocus) continue;
            if (collectFocus) { ++focusEvents; focusWeight += e.Count; }
            var matches = runningByThread[(p, e.ThreadID)].Where(s => s.A <= at && at < s.B).Take(2).ToArray();
            if (matches.Length != 1)
            {
                if (windows.Length != 0) ++unjoinedSamples;
                if (collectFocus) focusUnjoinedWeight += e.Count;
                continue;
            }
            var frames = new List<string>();
            var f = e.CallStack();
            for (; f != null && frames.Count < 48; f = f.Caller)
            {
                var addr = f.CodeAddress; var module = addr.ModuleFile;
                var loaded = module == null ? null : p.LoadedModules.FirstOrDefault(m => m.ModuleFile == module && addr.Address >= m.ImageBase && addr.Address - m.ImageBase < (ulong)m.ModuleFile.ImageSize);
                frames.Add(loaded == null ? $"{module?.Name ?? "?"}@0x{addr.Address:x}" : $"{module!.Name}+0x{addr.Address-loaded.ImageBase:x}");
            }
            var stack = frames.ToArray();
            if (collectFocus)
            {
                if (stack.Length == 0) focusMissingStackWeight += e.Count;
                else
                {
                    bool truncated = f != null;
                    if (truncated) focusTruncatedWeight += e.Count;
                    var key = (Stack: string.Join(";", stack), Truncated: truncated);
                    focusStackWeights[key] = focusStackWeights.GetValueOrDefault(key) + e.Count;
                    if (fileIo && fullHostStacks)
                    {
                        var threadKey = (e.ThreadID, matches[0].ThreadInstance, key.Stack, key.Truncated);
                        fileIoStackWeights[threadKey] = fileIoStackWeights.GetValueOrDefault(threadKey) + e.Count;
                    }
                }
            }
            foreach (var w in windows) w.Value.Add((p, e.ThreadID, matches[0].ThreadInstance, e.Count, stack));
        }
        var hostOperations = new List<(long At, int Tid, string ThreadInstance, string Kind, string Path)>();
        if (fileIo)
        {
            foreach (var e in log.Events)
            {
                if (e.ProcessID != pid) continue;
                long t = e.TimeStamp.ToUniversalTime().Ticks;
                if (t < lo || t >= hi) continue;
                string? path = e switch
                {
                    FileIOCreateTraceData create => create.FileName ?? "",
                    FileIOReadWriteTraceData access => access.FileName ?? "",
                    FileIOInfoTraceData info => info.FileName ?? "",
                    _ => null
                };
                if (path == null) continue;
                var runs = runningByThread[(target, e.ThreadID)].Where(s => s.A <= t && t < s.B).Take(2).ToArray();
                if (runs.Length == 1) hostOperations.Add((t, e.ThreadID, runs[0].ThreadInstance, e.OpcodeName, path));
            }
        }
        object Window(string scope, int windowMs, Peak p, List<Slot> rows)
        {
            var threads = rows.Where(s => s.A < p.B && p.A < s.B).GroupBy(s => (s.Process, s.Tid, s.ThreadInstance))
                .Select(g => new { G = g, Ticks = g.Sum(s => Overlap(s.A, s.B, p.A, p.B)) }).OrderByDescending(g => g.Ticks).ToArray();
            return new { scope, windowMs, startUtc = Program.Iso(p.A), endUtc = Program.Iso(p.B), scheduledMs = p.Ticks/(decimal)Ms,
                percentOfOneLogicalCpu = p.Ticks/(decimal)(p.B-p.A)*100, percentOfAllLogicalCpus = p.Ticks/(decimal)(p.B-p.A)/cpus*100,
                roles = threads.GroupBy(t => roles[t.G.Key.Process]).OrderByDescending(g => g.Sum(t => t.Ticks)).Select(g => new { role = g.Key, scheduledMs = g.Sum(t => t.Ticks)/(decimal)Ms }),
                threads = threads.Take(12).Select(t => new { pid = t.G.Key.Process.ProcessID, process = t.G.Key.Process.Name, role = roles[t.G.Key.Process],
                    tid = t.G.Key.Tid, threadInstance = t.G.Key.ThreadInstance, scheduledMs = t.Ticks/(decimal)Ms }),
                leadingHostFileOperations = fileIo && scope == "host" && threads.Length != 0 ? hostOperations
                    .Where(e => p.A <= e.At && e.At < p.B && e.Tid == threads[0].G.Key.Tid && e.ThreadInstance == threads[0].G.Key.ThreadInstance)
                    .GroupBy(e => (e.Kind, e.Path)).OrderByDescending(g => g.Count())
                    .Select(g => new { op = g.Key.Kind, path = g.Key.Path, count = g.Count() }).ToArray() : null,
                samples = relevant[p].Where(s => threads.Any(t => t.G.Key == (s.Process, s.Tid, s.ThreadInstance)))
                    .GroupBy(s => (s.Process, s.Tid, s.ThreadInstance, Stack: string.Join(";", s.Frames))).OrderByDescending(g => g.Sum(s => s.Weight))
                    .Select(g => new { pid = g.Key.Process.ProcessID, tid = g.Key.Tid, threadInstance = g.Key.ThreadInstance, weight = g.Sum(s => s.Weight), frames = g.Key.Stack.Length == 0 ? Array.Empty<string>() : g.Key.Stack.Split(';') }) };
        }
        // Only host membership is pinned by the held process receipt. Tree
        // ancestry uncertainty needs separate evidence, not a tighter bound.
        var hostSpans = slots.Where(s => s.Process == target).Select(s => (s.A, s.B)).ToArray();
        var hostSignal = new Integral(hostSpans);
        var hostPossible = unresolved.Length == 0 ? hostSignal : new Integral(hostSpans.Concat(unresolved));
        var hostPeakBounds = overlappingRuns ? null : Widths(includeSecond).Where(w => w * Ms <= hi-lo).Select(w => new {
            windowMs = w,
            lowerScheduledMs = Maximum(hostSignal, lo, hi, w * Ms)/(decimal)Ms,
            upperScheduledMs = Maximum(hostPossible, lo, hi, w * Ms)/(decimal)Ms }).ToArray();
        var report = new { status = gaps.Count == 0 && unknown.Count == 0 ? "COMPLETE_SCHEDULER_INTERVAL" : "PARTIAL_INTERVAL_OBSERVED_PEAKS_ONLY",
            beginUtc = Program.Iso(lo), endUtc = Program.Iso(hi), logicalProcessors = cpus, targetPid = pid, model.Switches, model.Counts,
            unobservedCpuMs = gaps.Sum(g => g.B-g.A)/(decimal)Ms, unboundCpuMs = unknown.Sum(g => g.Run.B-g.Run.A)/(decimal)Ms,
            unboundReasons = unknown.GroupBy(g => g.Reason).OrderBy(g => g.Key).Select(g => new { reason = g.Key, runs = g.Count(),
                scheduledMs = g.Sum(u => u.Run.B-u.Run.A)/(decimal)Ms,
                longest = g.OrderByDescending(u => u.Run.B-u.Run.A).Take(4).Select(u => new { pid = u.Run.Thread.Owner?.Pid,
                    tid = u.Run.Thread.Tid, u.Run.Thread.Origin, cpu = u.Run.Cpu, startUtc = Program.Iso(u.Run.A), endUtc = Program.Iso(u.Run.B),
                    scheduledMs = (u.Run.B-u.Run.A)/(decimal)Ms,
                    observedProcessStart = u.Run.Thread.Owner?.Start, observedProcessStop = u.Run.Thread.Owner?.Stop,
                    indexedProcesses = byPid[u.Run.Thread.Owner?.Pid ?? -1].Take(4).Select(p => new { start = Start(p), stop = End(p) }),
                    switchIn = u.Run.RawA, switchOut = u.Run.RawB, ownerStopAtSwitchOut = u.Run.OwnerStopAtSwitchOut }) }),
            boundFinalSwitchOutRuns, boundFinalSwitchOutMs = boundFinalSwitchOutTicks/(decimal)Ms,
            hostPeakBounds, hostPeakBoundsStatus = overlappingRuns ? "UNAVAILABLE_OVERLAPPING_CPU_RUNS" : "LOWER_KNOWN_HOST_UPPER_ALL_UNRESOLVED",
            sampleStacksPresent = log.HasCallStacks, unjoinedSamples,
            rootImage = new { path = image, pdbGuid = rootModule.PdbSignature, pdbAge = rootModule.PdbAge },
            leadingRendererThreads = rendererThreads.OrderByDescending(x => x.Value.Ticks).Take(32)
                .Select(x => new { pid = x.Key.Process.ProcessID, tid = x.Key.Tid, threadInstance = x.Key.Instance,
                    observedRole = x.Value.Name, observedScheduledMs = x.Value.Ticks/(decimal)Ms }),
            note = "Peaks require unbroken CSwitch coverage and bound running owners in the selected window. Partial intervals cannot prove the maximum over the capture. Duration is scheduled residency including possible interrupts; sample weight and RVAs are location evidence only. Parentage of pre-existing descendants is ETW rundown evidence; detached helpers are outside the tree.",
            processes = roles.Where(x => family.Contains(x.Key)).Select(x => new { pid = x.Key.ProcessID, parentPid = x.Key.ParentID, name = x.Key.Name, role = x.Value, startUtc = Program.Iso(Start(x.Key)), endUtc = Program.Iso(End(x.Key)), rundown = x.Key.StartTimeRelativeMsec == 0 }),
            focus = focus == null ? null : new { pid = focus.ProcessID, parentPid = focus.ParentID, name = focus.Name, inTree = family.Contains(focus),
                observedScheduledMs = focusSignal.Between(lo,hi)/(decimal)Ms, windowMs = 25, thresholdScheduledMs = 15, scanStepMs = 1, mergeWithinMs = 250,
                bursts = focusBursts.Select(p => Window("focus", 25, p, focusSlots)) },
            peaks = selected.Select(s => Window(s.Name, s.Width, s.Peak, s.Slots)) };
        // The burst threshold is useful for cadence, but cannot tell 14 ms from 1 ms.
        // Keep this exact covered peak and the RVA identities in the opt-in report.
        var bestFocus = stackTarget != null ? Pick(fullHostStacks ? hostSignal : focusSignal, problem, lo, hi, 25 * Ms, limit: 1).FirstOrDefault() : null;
        var focusStacks = stackTarget != null ? new Dictionary<string, object?> { ["pid"] = stackTarget.ProcessID,
            ["beginUtc"] = Program.Iso(lo), ["endUtc"] = Program.Iso(hi),
            ["bestCovered25ms"] = bestFocus == null ? null : new { startUtc = Program.Iso(bestFocus.A), endUtc = Program.Iso(bestFocus.B),
                scheduledMs = bestFocus.Ticks/(decimal)Ms },
            ["images"] = stackTarget.LoadedModules.Select(m => new { path = m.FilePath, name = m.ModuleFile.Name, size = m.ModuleFile.ImageSize,
                checksum = m.ModuleFile.ImageChecksum, buildTimeUtc = m.ModuleFile.BuildTime.ToUniversalTime() })
                .Distinct().OrderBy(m => m.path, StringComparer.OrdinalIgnoreCase).ToArray(),
            ["events"] = focusEvents, ["weight"] = focusWeight, ["unjoinedWeight"] = focusUnjoinedWeight,
            ["missingStackWeight"] = focusMissingStackWeight, ["truncatedWeight"] = focusTruncatedWeight,
            ["stacks"] = focusStackWeights.OrderByDescending(k => k.Value)
                .ThenBy(k => k.Key.Stack, StringComparer.Ordinal).ThenBy(k => k.Key.Truncated)
                .Select(k => new { frames = k.Key.Stack.Split(';'), truncated = k.Key.Truncated, weight = k.Value }) } : null;
        if (focusStacks != null && fileIo && fullHostStacks)
        {
            var stacksByThread = fileIoStackWeights.ToLookup(k => (k.Key.Tid, k.Key.Instance));
            focusStacks["fileIoThreads"] = hostOperations.ToLookup(x => (x.Tid, x.ThreadInstance))
                .Select(g => new { threadInstance = g.Key.ThreadInstance, tid = g.Key.Tid,
                    operations = g.GroupBy(o => (o.Kind, o.Path)).Select(o => new { op = o.Key.Kind, path = o.Key.Path, count = o.Count() })
                        .OrderByDescending(o => o.count).ThenBy(o => o.op, StringComparer.Ordinal).ThenBy(o => o.path, StringComparer.Ordinal),
                    stacks = stacksByThread[g.Key].OrderByDescending(k => k.Value)
                        .ThenBy(k => k.Key.Stack, StringComparer.Ordinal).ThenBy(k => k.Key.Truncated)
                        .Select(k => new { frames = k.Key.Stack.Split(';'), truncated = k.Key.Truncated, weight = k.Value }) })
                .OrderBy(t => t.threadInstance, StringComparer.Ordinal);
        }
        return (report, focusStacks);
    }

    public static int SelfTest()
    {
        static void Check(bool ok) { if (!ok) throw new InvalidDataException("Peak sweep control failed."); }
        Check(BrowserThreadRole("unrecognized") == null && BrowserThreadRole(null) == null);
        var names = new Model(0, 100, 1, 1, 99);
        names.Switch(0, 1, 0, 0, 21, 12);
        names.Thread(21, 12, 2, false, BrowserThreadRole("ThreadPoolForegroundWorker"));
        names.Switch(0, 3, 21, 12, 0, 0);
        names.StopThread(21, 4, 12);
        names.Thread(21, 12, 5, true, BrowserThreadRole("CrRendererMain"));
        names.Switch(0, 6, 0, 0, 21, 12);
        names.Switch(0, 7, 21, 12, 0, 0);
        var lives = names.Runs.Where(r => r.Thread.Tid == 21).Select(r => r.Thread).ToArray();
        Check(lives.Length == 2 && lives[0].Key != lives[1].Key &&
            lives[0].ObservedRole == "ThreadPoolForegroundWorker" && lives[1].ObservedRole == "CrRendererMain");
        var model = new Model(0, 100, 1, 1, 99);
        model.Process(12, 1, "fixture", 1, true);
        model.Switch(0, 5, 0, 0, 21, 12);
        model.StopProcess(12, 10);
        model.Switch(0, 15, 21, 12, 0, 0);
        var final = model.Runs.Single();
        Check(MatchesFinalSwitchOut(final, 1, 10));
        Check(!MatchesFinalSwitchOut(final with { OwnerStopAtSwitchOut = null }, 1, 10));
        Check(!MatchesFinalSwitchOut(final with { RawA = 11 }, 1, 10));
        Check(!MatchesFinalSwitchOut(final, 2, 10) && !MatchesFinalSwitchOut(final, 1, 11));
        var empty = new Integral(Array.Empty<(long,long)>());
        var signal = new Integral(new (long,long)[] { (23,43), (30,45), (210,220) });
        var top = Pick(signal, empty, 0, 300, 25);
        Check(top[0] == new Peak(20,45,35)); // Parallel CPU time, even across a fixed bucket edge.
        Check(top[1].Ticks == 10 && top[1].A >= top[0].B);
        var loss = new Integral(new (long,long)[] { (20,48) });
        Check(Pick(signal, loss, 0, 300, 25)[0].Ticks == 10);
        var upper = new Integral(new (long,long)[] { (23,43), (30,45), (210,220), (20,48) });
        Check(Maximum(signal, 0, 300, 25) == 35 && Maximum(upper, 0, 300, 25) == 60);
        Check(Maximum(empty, 0, 300, 25) == 0);
        for (int width = 1; width <= 50; ++width)
            Check(Maximum(upper, 0, 300, width) == Enumerable.Range(0, 301-width).Max(i => upper.Between(i, i+width)));
        Check(Pick(empty, empty, 0, 300, 25).Length == 0);
        Check(Pick(signal, empty, 0, 24, 25).Length == 0);
        var repeated = new Integral(new (long,long)[] { (50*Ms, 73*Ms), (180*Ms, 198*Ms), (3100*Ms, 3120*Ms), (6100*Ms, 6114*Ms) });
        Check(Bursts(repeated, empty, 0, 6200*Ms).Select(p => p.Ticks / Ms).SequenceEqual(new long[] { 23, 20 }));
        var quiet = new Integral(new (long,long)[] { (30*Ms, 44*Ms) });
        Check(Bursts(quiet, empty, 0, 100*Ms).Length == 0 &&
            Pick(quiet, empty, 0, 100*Ms, 25*Ms, limit: 1).Single() == new Peak(19*Ms, 44*Ms, 14*Ms));
        var startup = new Integral(new (long,long)[] { (31*Ms, 56*Ms), (101*Ms, 110*Ms), (102*Ms, 111*Ms) });
        var ranked = PickWidths(startup, empty, 0, 300*Ms).GroupBy(p => p.Width).ToDictionary(g => g.Key, g => g.First().Peak);
        Check(ranked.Keys.SequenceEqual(new[] { 10, 25, 100, 250 }));
        Check(ranked[10] == new Peak(101*Ms, 111*Ms, 18*Ms) && ranked[25] == new Peak(31*Ms, 56*Ms, 25*Ms));
        var shortGap = new Integral(new (long,long)[] { (101*Ms, 111*Ms) });
        Check(PickWidths(startup, shortGap, 0, 300*Ms).First().Peak == new Peak(31*Ms, 41*Ms, 10*Ms));
        // One second is opt-in. Reject even a one-tick hole rather than
        // combining disjoint slices or inferring residency from sample counts.
        var full = new Integral(new (long,long)[] { (0, 3200*Ms), (400*Ms, 1400*Ms) });
        var legacy = PickWidths(full, empty, 0, 3200*Ms).ToArray();
        var extended = PickWidths(full, empty, 0, 3200*Ms, true).ToArray();
        Check(legacy.All(x => x.Width != 1000) && legacy.SequenceEqual(extended.Where(x => x.Width != 1000)));
        Check(extended.First(x => x.Width == 1000).Peak == new Peak(400*Ms, 1400*Ms, 2000*Ms));
        var gap = new Integral(new (long,long)[] { (500*Ms, 500*Ms+1) });
        Check(!PickWidths(full, gap, 0, 1000*Ms, true).Any(x => x.Width == 1000));
        Check(!PickWidths(full, empty, 0, 1000*Ms-1, true).Any(x => x.Width == 1000));
        Check(PickWidths(full, gap, 0, 1600*Ms, true).Single(x => x.Width == 1000).Peak.A == 500*Ms+1);
        Check(PickWidths(full, empty, 0, 1000*Ms, true).Single(x => x.Width == 1000).Peak.Ticks == 1600*Ms);
        Console.WriteLine("PASS peak sweep controls: cross-boundary, parallel CPU, gaps, non-overlap, empty intervals, and independent 10/25 ms peaks");
        return 0;
    }
}
