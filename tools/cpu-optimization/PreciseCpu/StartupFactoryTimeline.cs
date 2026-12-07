using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Diagnostics.Tracing;

// Dedicated offline decoder for the opt-in YMCC WebView factory provider.
static class StartupFactoryTimeline
{
    static readonly Guid Provider = new("690a0a8d-7985-43a2-ad37-63ec2e7e3014");
    sealed record Mark(long id, long parent, long generation, ulong birth, string role, string api,
        string stage, long qpc, long eventQpc, int tid, int hr);

    static void Need(bool ok, string error) { if (!ok) throw new InvalidDataException(error); }
    static object Read(TraceEvent e, string name) => e.PayloadNames.Contains(name) && e.PayloadByName(name) is object value
        ? value : throw new InvalidDataException($"Missing {e.EventName}.{name}");
    static long Number(TraceEvent e, string name) => Read(e, name) switch
    {
        uint v => v, int v => v, long v => v, ulong v when v <= long.MaxValue => (long)v,
        _ => throw new InvalidDataException(name)
    };
    static string Text(TraceEvent e, string name) => (string)Read(e, name);

    public static int Run(string[] args)
    {
        try
        {
            bool smoke = args.Length == 4 && args[3] == "--smoke";
            Need(args.Length == 3 || smoke, "--startup-factory <etl> <root-pid> <root-birth-filetime> [--smoke]");
            var path = Path.GetFullPath(args[0]);
            int pid = int.Parse(args[1], NumberStyles.None, CultureInfo.InvariantCulture);
            ulong birth = ulong.Parse(args[2], NumberStyles.None, CultureInfo.InvariantCulture);
            Need(pid > 0 && birth > 0, "Invalid root identity");
            var rows = new List<Mark>();
            int excluded = 0;
            using var raw = File.OpenRead(path);
            string sha = Convert.ToHexString(SHA256.HashData(raw));
            using var trace = new ETWTraceEventSource(path);
            trace.Dynamic.All += e =>
            {
                if (e.ProviderGuid != Provider || e.EventName != "FactoryStage") return;
                if (e.ProcessID != pid || (ulong)Number(e, "ProcessBirthFileTime") != birth) { excluded++; return; }
                // The marker payload is in absolute QPC, not trace-relative milliseconds.
#pragma warning disable CS0618
                long eventQpc = e.TimeStampQPC;
#pragma warning restore CS0618
                var row = new Mark(Number(e, "RequestId"), Number(e, "ParentRequestId"), Number(e, "Generation"), birth,
                    Text(e, "Role"), Text(e, "Api"), Text(e, "Stage"), Number(e, "Qpc"), eventQpc,
                    e.ThreadID, checked((int)Number(e, "HResult")));
                Need(row.id > 0 && row.parent >= 0 && row.parent < row.id && row.qpc > 0 && row.qpc <= row.eventQpc && row.tid > 0,
                    "Invalid marker identity or QPC");
                rows.Add(row);
            };
            trace.Process();
            Need(trace.EventsLost == 0 && rows.Count > 0, "Missing markers or ETW loss");
            var grouped = rows.GroupBy(r => r.id).ToArray();
            foreach (var g in grouped)
            {
                Need(g.Select(m => (m.parent, m.generation, m.role, m.api)).Distinct().Count() == 1, "Request identity changed across stages");
                Need(g.All(m => m.stage is "sdk-entry" or "sdk-return" or "callback-entry" or "attach-entry" or "attach-return"), "Unknown startup stage");
                Need(g.GroupBy(m => m.stage).All(s => s.Count() == 1), "Duplicate startup stage");
            }
            if (smoke)
            {
                Need(excluded == 0 && grouped.Length == 2 && rows.Count == 6, "Smoke row set differs");
                var a = grouped.Single(g => g.Key == 1).OrderBy(m => m.qpc).ToArray();
                var b = grouped.Single(g => g.Key == 2).OrderBy(m => m.qpc).ToArray();
                Need(a.All(m => m.generation == 9 && m.parent == 0) && a[^1].hr < 0 &&
                    a.Select(m => m.stage).SequenceEqual(new[] { "sdk-entry", "sdk-return", "callback-entry" }), "Stale callback identity changed");
                Need(b.All(m => m.generation == 10 && m.parent == 1) &&
                    b.Select(m => m.stage).SequenceEqual(new[] { "sdk-entry", "callback-entry", "sdk-return" }), "Reentrant callback identity changed");
            }
            Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new
            {
                status = smoke ? "PASS_PRIVATE_ETW_SMOKE" : "DECODED_PENDING_TREE_JOIN",
                path, sha, pid, birth = birth.ToString(CultureInfo.InvariantCulture), excluded, eventsLost = trace.EventsLost,
                requests = grouped.Select(g => new
                {
                    id = g.Key, entry = g.Count(m => m.stage == "sdk-entry"), returned = g.Count(m => m.stage == "sdk-return"),
                    accepted = g.Any(m => m.stage == "sdk-return" && m.hr >= 0), callback = g.Count(m => m.stage == "callback-entry")
                }),
                marks = rows.OrderBy(r => r.qpc)
            }, new JsonSerializerOptions { WriteIndented = true }));
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            return 2;
        }
    }
}
