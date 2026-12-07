// Invoke only the startup receipt helper on the built DLL; never enter Host Main.
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;

if (args.Length != 2) throw new ArgumentException("Expected Host DLL and a new fixture directory");
var dll = Path.GetFullPath(args[0]);
var root = Path.GetFullPath(args[1]);
if (Directory.Exists(root)) throw new IOException("Fixture directory already exists");
var resolver = new AssemblyDependencyResolver(dll);
AssemblyLoadContext.Default.Resolving += (_, name) => resolver.ResolveAssemblyToPath(name) is { } path
    ? AssemblyLoadContext.Default.LoadFromAssemblyPath(path) : null;
var host = AssemblyLoadContext.Default.LoadFromAssemblyPath(dll);
const BindingFlags Flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance;
var program = host.GetType("YeManFanHost.Program", true)!;
var write = program.GetMethod("WriteHostInstanceStarted", Flags)!;
var optionsType = host.GetType("YeManFanHost.HostOptions", true)!;
var options = optionsType.GetMethod("Parse", Flags)!.Invoke(null, [Array.Empty<string>()]);
var logType = host.GetType("YeManFanHost.HostDiagnosticLog", true)!;
var mvid = Convert.ToHexString(program.Module.ModuleVersionId.ToByteArray()).ToLowerInvariant();
var instances = new List<string>();

foreach (var enabled in new[] { false, true })
{
    var directory = Path.Combine(root, enabled ? "on" : "off");
    Directory.CreateDirectory(directory);
    if (enabled) File.WriteAllText(Path.Combine(directory, "fan-logging-enabled.flag"), "enabled");
    var log = Activator.CreateInstance(logType, Flags, null, [directory, 0], null)!;
    write.Invoke(null, [log, options, "argument", false]);
    var ledgerLine = File.ReadLines(Path.Combine(directory, "fan-host-fault.log")).Single();
    var runtimePath = Path.Combine(directory, "yeman-fan-host-runtime.log");
    if (enabled ? File.ReadLines(runtimePath).Single() != ledgerLine : File.Exists(runtimePath))
        throw new InvalidOperationException("Incorrect runtime routing");
    using var document = JsonDocument.Parse(ledgerLine);
    var row = document.RootElement;
    var detail = row.GetProperty("details");
    var instance = row.GetProperty("hostInstanceId").GetString()!;
    if (row.GetProperty("eventName").GetString() != "host.instance-started" ||
        row.GetProperty("processId").GetInt32() != Environment.ProcessId ||
        row.GetProperty("runId").GetString() != $"fan-host:{Environment.ProcessId}:{instance}" ||
        !Guid.TryParseExact(instance, "N", out _) ||
        detail.GetProperty("loadedHostMvidGuidBytesHexV1").GetString() != mvid ||
        !detail.GetProperty("instanceIdentityIsNotCredential").GetBoolean() ||
        detail.EnumerateObject().Any(p => p.Name is "assemblyPath" or "assemblyFileSha256" or "payloadManifestSha256"))
        throw new InvalidOperationException("Incorrect startup identity receipt");
    instances.Add(instance);
}
if (instances[0] == instances[1]) throw new InvalidOperationException("Fixture instances collided");
Console.WriteLine(JsonSerializer.Serialize(new { ok = true, mvid, instances, root }));
