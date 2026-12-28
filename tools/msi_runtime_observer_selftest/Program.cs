using System.Collections.Concurrent;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using YeManInputHost.Diagnostics;

internal static class Program
{
    private static int _checks, _groups;
    [DllImport("kernel32.dll", ExactSpelling = true)] private static extern uint GetCurrentThreadId();
    private static void Check(bool value, string why) { _checks++; if (!value) throw new Exception(why); }
    private static void Until(Func<bool> condition, string why) => Check(SpinWait.SpinUntil(condition, 3000), why);
    private static void Group(string name, Action test) { test(); _groups++; Console.WriteLine("PASS " + name); }
    private static MsiCostWindowDiagnostics.Window Window(ulong sequence = 1) => new(
        EpochMs: 1, CapturedTick: 1000, WindowMs: 1000, Frames: 1, SubmitUs: new long[] { 4 },
        JsonSumUs: 3, JsonCount: 1, HidSumUs: 2, HidCount: 1, ReadSumUs: 1, ReadCount: 1,
        Rejected: 0, HidHideFull: 0, HidHideState: 0,
        Roles: new[] { new KeyValuePair<string, int>("pipe-read", 7) }, Phase: "Active", HostInstanceId: "fixture-only",
        RunId: "fixture-run", Epoch: 2, PowerGeneration: 3, Persona: "steamdeck", ProfileIdentity: "fixture",
        Sequence: sequence, ControllerGeneration: 0, Controller: null, ReadApprovedSdk: null, AssetVerified: false);
    private static MsiCostWindowDiagnostics.RuntimeSample Sample(long tick, double cpu, int thread, uint observer) =>
        new(tick, cpu, tick, 0, 1234, 1, 0, 0,
            new[] { new MsiCostWindowDiagnostics.ThreadCpu(thread, cpu) }, observer);
    private static JsonDocument Pair(int thread, uint observer)
    {
        var rows = new ConcurrentQueue<string>(); int ordinal = 0;
        using var diagnostics = new MsiCostWindowDiagnostics(true, () => true,
            () => Interlocked.Increment(ref ordinal) == 1 ? Sample(1000, 2, thread, observer) : Sample(2000, 22, thread, observer), rows.Enqueue);
        Check(diagnostics.TryRecord(Window()), "first window admitted");
        Until(() => diagnostics.QueueCounters.Completed == 1, "first window completed");
        Check(diagnostics.TryRecord(Window(2)), "second window admitted");
        Until(() => diagnostics.QueueCounters.Completed == 2, "second window completed");
        diagnostics.Dispose(); Until(() => diagnostics.QueueCounters.Stopped, "sampler actually stopped");
        Check(rows.Count == 2, "one row per window");
        using var first = JsonDocument.Parse(rows.First());
        Check(first.RootElement.GetProperty("procCpuMsPerSec").ValueKind == JsonValueKind.Null, "baseline CPU unavailable stays null");
        return JsonDocument.Parse(rows.Last());
    }
    private static void Role(int thread, uint observer, string expected)
    {
        using var doc = Pair(thread, observer); var root = doc.RootElement;
        var item = root.GetProperty("byThread")[0];
        Check(item.GetProperty("role").GetString() == expected, "role matches observer binding");
        Check(item.GetProperty("tid").GetInt32() == thread, "existing thread ID preserved");
        Check(item.GetProperty("cpuMsPerSec").GetInt64() == 20, "thread CPU rate unchanged");
        Check(root.GetProperty("procCpuMsPerSec").GetDouble() == 20, "process CPU rate unchanged");
        Check(root.GetProperty("allocBytesPerSec").GetInt64() == 1000, "allocation denominator unchanged");
        Check(root.GetProperty("allocPerFrame").ValueKind == JsonValueKind.Null, "no per-frame attribution fabricated");
        var metadata = root.GetProperty("msiCostWindowDeferred");
        if (observer == 0) Check(metadata.GetProperty("runtimeObserverNativeThreadId").ValueKind == JsonValueKind.Null, "unknown observer stays null");
        else Check(metadata.GetProperty("runtimeObserverNativeThreadId").GetUInt32() == observer, "all observer DWORD bits retained");
        if (metadata.GetProperty("version").GetInt32() == 4)
            Check(!metadata.TryGetProperty("pipeWrites", out _) && !metadata.TryGetProperty("controllerWrites", out _)
                && root.GetProperty("usbipTransport").ValueKind == JsonValueKind.Null, "v4 fixed diagnostic-only scope and no SDK");
        else
            Check(!metadata.GetProperty("pipeWrites").GetBoolean() && !metadata.GetProperty("controllerWrites").GetBoolean(), "diagnostic-only authority unchanged");
    }
    private static void CostRejectionStages()
    {
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        var rows = new ConcurrentQueue<string>();
        using var diagnostics = new MsiCostWindowDiagnostics(true, () => true,
            () => Sample(1000, 2, 7, 7), rows.Enqueue, "fixture", (_, _) => {
                entered.Set(); release.Wait(3000);
            });
        try
        {
            Check(diagnostics.TryWriteSignalLog("one"), "signal holds the worker");
            Check(entered.Wait(3000), "worker is occupied");
            Check(!diagnostics.TryRejectBeforeSnapshot(), "no reservation by precheck");
            Check(diagnostics.TryWriteSignalLog("two"), "signal takes pending slot");
            Check(!diagnostics.TryRecord(Window(1)), "cost post rejected after precheck");
            Check(diagnostics.TryRejectBeforeSnapshot(), "cost rejected before snapshot");
            Check(!diagnostics.TryWriteSignalLog("three"), "signal rejected separately");
        }
        finally { release.Set(); }
        Until(() => diagnostics.QueueCounters.Completed == 2, "signal queue drained");
        Check(diagnostics.TryRecord(Window(2)), "next cost admitted");
        Until(() => diagnostics.QueueCounters.Completed == 3, "cost completed");
        diagnostics.Dispose(); Until(() => diagnostics.QueueCounters.Stopped, "mixed worker stopped");
        using var doc = JsonDocument.Parse(rows.Single());
        var meta = doc.RootElement.GetProperty("msiCostWindowDeferred");
        Check(meta.GetProperty("queue").GetProperty("DroppedFull").GetInt64() == 3, "shared drops include signal");
        var split = meta.GetProperty("costRejectV1");
        Check(split.GetArrayLength() == 2 && split[0].GetInt64() == 1 && split[1].GetInt64() == 1,
            "cost-only pre/post counters exclude rejected signal and accepted cost");
    }
    private static void OptionalCounterBudget()
    {
        using var diagnostics = new MsiCostWindowDiagnostics(true, () => true,
            () => Sample(1000, 2, 7, 7), (string _) => {});
        var apply = typeof(MsiCostWindowDiagnostics).GetMethod("ApplyRecordBudget",
            BindingFlags.Instance | BindingFlags.NonPublic)!;
        byte[] Apply(byte[] raw) => (byte[])apply.Invoke(diagnostics, [Window(), raw])!;
        const int limit = MsiCostWindowDiagnostics.DiagnosticRecordMaxBytes;
        foreach (var n in new[] { 0L, long.MaxValue })
        {
            byte[] Encode(int length) => JsonSerializer.SerializeToUtf8Bytes(new {
                steamDeckPadSubmissions = new { Entries = new[] { new string('a', length) },
                    msiCostWindowDeferred = new { costRejectV1 = new[] { 3, 4 }, queue = 1 } },
                usbipTransport = new { Status = "test" },
                msiCostWindowDeferred = new { version = 4, costRejectV1 = new[] { n, n }, queue = new { Dropped = n } }
            });
            int at = limit - Encode(0).Length;
            var exact = Encode(at);
            Check(ReferenceEquals(Apply(exact), exact), "keep counters when full row fits");
            var field = System.Text.Encoding.UTF8.GetBytes($"\"costRejectV1\":[{n},{n}],");
            foreach (int extra in new[] { 1, field.Length })
            {
                var raw = Encode(at + extra);
                int start = raw.AsSpan().LastIndexOf(field);
                byte[] expected = [..raw[..start], ..raw[(start + field.Length)..]];
                Check(Apply(raw).SequenceEqual(expected), "optional counters cannot evict previously fitting Deck evidence");
            }
            using var over = JsonDocument.Parse(Apply(Encode(at + field.Length + 1)));
            Check(over.RootElement.GetProperty("diagnosticBudget").GetProperty("state").GetString() == "bulk-evidence-omitted",
                "genuine overflow still follows existing reduction");
            Check(over.RootElement.GetProperty("msiCostWindowDeferred").GetProperty("costRejectV1")[0].GetInt64()==n,
                "keep counters in reduced row when they fit");
            byte[] Large(int padding) => JsonSerializer.SerializeToUtf8Bytes(new {
                steamDeckPadSubmissions = new { Entries = new[] { new string('x', 20000) } },
                usbipTransport = (object?)null, fixtureNonBulk = new string('y', padding),
                msiCostWindowDeferred = new { version = 4, costRejectV1 = new[] { n, n }, queue = new { Dropped = n } }
            });
            int room = limit - Apply(Large(0)).Length;
            var rescued = Apply(Large(room + field.Length));
            using var compact = JsonDocument.Parse(rescued);
            Check(rescued.Length == limit && !compact.RootElement.TryGetProperty("kind", out _)
                && !compact.RootElement.GetProperty("msiCostWindowDeferred").TryGetProperty("costRejectV1", out _)
                && compact.RootElement.GetProperty("diagnosticBudget").GetProperty("state").GetString()=="bulk-evidence-omitted",
                "optional counters cannot demote a fitting reduced receipt to summary only");
            using var terminal = JsonDocument.Parse(Apply(Large(room + field.Length + 1)));
            Check(terminal.RootElement.GetProperty("kind").GetString()=="cost-window-summary",
                "real reduced overflow retains explicit terminal summary");
        }
    }
    private static void OptionalSubmittedBitsBudget()
    {
        const int limit = MsiCostWindowDiagnostics.DiagnosticRecordMaxBytes;
        var apply = typeof(MsiCostWindowDiagnostics).GetMethod("ApplyRecordBudget",
            BindingFlags.Instance | BindingFlags.NonPublic)!;
        byte[] Reduce(int padding, object? bits)
        {
            using var diagnostics = new MsiCostWindowDiagnostics(true, () => true,
                () => Sample(1000, 2, 7, 7), (string _) => {});
            var raw = JsonSerializer.SerializeToUtf8Bytes(new {
                fixtureNonBulk = new string('y', padding),
                steamDeckPadSubmissions = new { Entries = new[] { new string('x', 20000) },
                    LastSuccessfulReport = new { PacketCounter = 0U, TouchMask = 3, ClickMask = 3,
                        SourceTick = 1UL, SampleSequence = 2UL, NeutralCommand = false, ButtonBits = bits } },
                usbipTransport = (object?)null,
                msiCostWindowDeferred = new { version = 4, costRejectV1 = new[] { 1, 1 }, queue = new { Dropped = 2 } }
            });
            return (byte[])apply.Invoke(diagnostics, [Window(), raw])!;
        }
        foreach (var pad in new[] { 0, 9, 10, 15 })
        {
            ulong raw = (1UL << 63) | ((ulong)pad << 17) | 1UL;
            int at = limit - Reduce(0, raw).Length;
            using var exact = JsonDocument.Parse(Reduce(at, raw));
            JsonElement Witness(JsonDocument doc) => doc.RootElement.GetProperty("steamDeckPadSubmissionSummary")
                .GetProperty("SubmittedPadWitness");
            Check(Witness(exact).GetProperty("PadBitsV1").GetByte()==pad, "exact boundary keeps only raw pad bits");
            Check(!Witness(exact).TryGetProperty("ButtonBits", out _), "no extra buttons");
            var over = Reduce(at + 1, raw);
            using var compact = JsonDocument.Parse(over);
            Check(over.Length <= limit && !Witness(compact).TryGetProperty("PadBitsV1", out _),
                "one byte over omits optional evidence");
            Check(compact.RootElement.GetProperty("msiCostWindowDeferred").GetProperty("costRejectV1")[0].GetInt32()==1,
                "existing cost counters not sacrificed");
            Check(Witness(compact).GetProperty("TouchMask").GetByte()==3, "original mask preserved");
        }
        foreach (var invalid in new object?[] { null, "4", true, -1, 18446744073709551616m })
        {
            using var doc = JsonDocument.Parse(Reduce(0, invalid));
            Check(!doc.RootElement.GetProperty("steamDeckPadSubmissionSummary").GetProperty("SubmittedPadWitness")
                .TryGetProperty("PadBitsV1", out _), "invalid raw bits never become zero");
        }
    }
    private static void Disabled()
    {
        int calls = 0; var rows = new ConcurrentQueue<string>();
        using var diagnostics = new MsiCostWindowDiagnostics(true, () => false,
            () => { Interlocked.Increment(ref calls); return Sample(1000, 2, 7, 7); }, rows.Enqueue);
        Check(diagnostics.TryRecord(Window()), "disabled window queued");
        Until(() => diagnostics.QueueCounters.Completed == 1, "disabled flag read completed");
        diagnostics.Dispose(); Until(() => diagnostics.QueueCounters.Stopped, "disabled observer stopped");
        Check(calls == 0 && rows.IsEmpty, "disabled flag does not read runtime or emit a row");
    }
    private static void SelfThreadSnapshot()
    {
        var read = typeof(MsiCostWindowDiagnostics).GetMethod("TryReadOwnThreads",
            BindingFlags.NonPublic | BindingFlags.Static)!
            .CreateDelegate<Func<List<MsiCostWindowDiagnostics.ThreadCpu>, uint, bool>>();
        var tid = GetCurrentThreadId();
        var rows = new List<MsiCostWindowDiagnostics.ThreadCpu>();
        Check(!read(rows, 0), "walk missing its observer must not be accepted");
        rows.Clear();
        using var self = System.Diagnostics.Process.GetCurrentProcess();
        using var thread = self.Threads.Cast<System.Diagnostics.ProcessThread>().Single(t => (uint)t.Id == tid);
        var before = thread.TotalProcessorTime.TotalMilliseconds;
        Check(read(rows, tid), "thread-only snapshot of self");
        var after = thread.TotalProcessorTime.TotalMilliseconds;
        var observed = rows.Single(t => (uint)t.Id == tid).TotalMs;
        Check(before <= observed && observed <= after, "native thread CPU is in milliseconds");
        Check(rows.Select(t => t.Id).Distinct().Count() == rows.Count, "thread IDs are unique");
    }
    private static void RealSelfSampler()
    {
        var method = typeof(MsiCostWindowDiagnostics).GetMethod("ReadRuntime", BindingFlags.NonPublic | BindingFlags.Static)!;
        MsiCostWindowDiagnostics.RuntimeSample? actual = null;
        var rows = new ConcurrentQueue<string>(); uint appendThread = 0;
        var callerThread = GetCurrentThreadId();
        using var diagnostics = new MsiCostWindowDiagnostics(true, () => true,
            () => actual = (MsiCostWindowDiagnostics.RuntimeSample)method.Invoke(null, null)!,
            row => { appendThread = GetCurrentThreadId(); rows.Enqueue(row); });
        Check(diagnostics.TryRecord(Window()), "self-process sample queued");
        Until(() => diagnostics.QueueCounters.Completed == 1, "real self-process sample completed");
        diagnostics.Dispose(); Until(() => diagnostics.QueueCounters.Stopped, "real self-process worker stopped");
        Check(actual is not null && actual.ObserverNativeThreadId != 0, "real runtime observer known");
        Check(actual!.ObserverNativeThreadId == appendThread && appendThread != callerThread, "identity is executing diagnostic worker, not caller");
        Check(actual.Threads.Any(t => unchecked((uint)t.Id) == appendThread), "worker identity present in actual process thread sample");
        using var doc = JsonDocument.Parse(rows.Single());
        Check(doc.RootElement.GetProperty("msiCostWindowDeferred").GetProperty("runtimeObserverNativeThreadId").GetUInt32() == appendThread, "real observer identity retained in emitted row");
        Check(doc.RootElement.GetProperty("usbipTransport").ValueKind == JsonValueKind.Null, "no controller/SDK source used");
        Check(System.Text.Encoding.UTF8.GetByteCount(rows.Single()) <= 16384, "existing row budget retained");
    }
    private static int Main(string[] args)
    {
        try
        {
            Group("current sampler overrides captured caller role", () => Role(7, 7, "msi-cost-diagnostic"));
            Group("other sampled thread retains captured role", () => Role(7, 8, "pipe-read"));
            Group("unknown sampler does not guess a role", () => Role(7, 0, "pipe-read"));
            Group("unmatched non-observer stays unlabeled", () => Role(9, 8, "unlabeled"));
            Group("DWORD native identity high bits preserved", () => Role(unchecked((int)0xFFFFFFF0u), 0xFFFFFFF0u, "msi-cost-diagnostic"));
            Group("optional rejection counters at row budget", OptionalCounterBudget);
            Group("optional submitted bits at reduced row budget", OptionalSubmittedBitsBudget);
            Group("shared queue cost and signal rejection isolation", CostRejectionStages);
            Group("disabled diagnostics have no runtime side effect", Disabled);
            Group("bounded snapshot of current thread", SelfThreadSnapshot);
            Group("actual runtime sampler queries this fixture process only", RealSelfSampler);
            var result = new { pass = true, groups = _groups, checks = _checks,
                productionHelpersCompiledDirectly = true, realRuntimeQueriesSelfProcessOnly = true,
                productExecuted = false, liveDevices = false, serviceRegistryDriverOperations = false,
                sdkAssembliesLoaded = AppDomain.CurrentDomain.GetAssemblies().Count(a => a.GetName().Name?.StartsWith("HIDMaestro", StringComparison.Ordinal) == true) };
            if (args.Length == 1) File.WriteAllText(args[0], JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true }));
            Console.WriteLine(JsonSerializer.Serialize(result)); return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }
}
