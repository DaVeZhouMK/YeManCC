// Usage: FanWin5ProfileCopySelfTest <scratch YeManFanHost.dll>. Never runs Host Main.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.Loader;
using HandheldCompanion.Devices;
using HandheldCompanion.Managers;
using HandheldCompanion.Misc;
using Newtonsoft.Json;

var path = Path.GetFullPath(args.Single());
var resolver = new AssemblyDependencyResolver(path);
AssemblyLoadContext.Default.Resolving += (_, name) => resolver.ResolveAssemblyToPath(name) is { } file
    ? AssemblyLoadContext.Default.LoadFromAssemblyPath(file) : null;
var host = AssemblyLoadContext.Default.LoadFromAssemblyPath(path);
const BindingFlags flags = BindingFlags.Instance | BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public;
var type = host.GetType("YeManFanHost.RealHcBackend", true)!;
var options = host.GetType("YeManFanHost.HostOptions", true)!.GetMethod("Parse", flags)!.Invoke(null, [Array.Empty<string>()]);
var backend = Activator.CreateInstance(type, flags, null, [options], null)!;
void Set(string name, object value) => type.GetField(name, flags)!.SetValue(backend, value);
Set("assembly", typeof(PowerProfile).Assembly);
Set("device", new GPDWin5());
var clone = type.GetMethod("CloneHcPowerProfilePreservingFanState", flags)!.CreateDelegate<Func<object, object>>(backend);
var manager = ManagerFactory.powerProfileManager;
int checks = 0;
void Require(bool ok, string message)
{
    ++checks;
    if (!ok) throw new InvalidOperationException(message);
}
var input = new PowerProfile("fixture", "Win5")
{
    Version = new Version(1, 2, 3, 4), DeviceDefault = true, OEMPowerMode = 55,
    TDPOverrideValues = [11, 22, 33.25], OSPowerMode = Guid.NewGuid()
};
var fan = input.FanProfile;
fan.SetAggressivity(3);
fan.fanMode = FanMode.Software;
fan.TjCooldown = TimeSpan.Zero;
fan.TjHysteresisC = 8.25;
fan.TjReleaseSamples = 5;
foreach (double temp in new[] {89d, 91d, 96d}) fan.SetTemperature(temp);
fan.GetFanSpeed(96);
fan.GetFanSpeed(61);
var original = JsonConvert.SerializeObject(input);
var copy = (PowerProfile)clone(input);
Require(manager.Calls == 0, "Win5 entered the legacy profile cloner");
Require(JsonConvert.SerializeObject(copy) == original, "public profile fields changed");
Require(copy.FanProfile.GetAverageTemperature() == 92, "smoothing history missing");
for (int i = 0; i < 3; i++)
    Require(copy.FanProfile.GetFanSpeed(60) == 100, "thermal latch released too soon");
Require(copy.FanProfile.GetFanSpeed(60) == fan.fanSpeeds[6], "safe sample count reset");
copy.TDPOverrideValues![0] = 15;
copy.FanProfile.fanSpeeds[0] = 22;
copy.FanProfile.SetTemperature(50);
Require(JsonConvert.SerializeObject(input) == original && fan.GetAverageTemperature() == 92, "mutable data shared");
Require(fan.GetFanSpeed(60) == 100, "source latch changed");
input.OEMPowerMode = 17;
input.TDPOverrideValues = null;
var next = (PowerProfile)clone(input);
Require(next.OEMPowerMode == 17 && next.TDPOverrideValues is null && manager.Calls == 0, "cached old profile");

void MustUseOriginal(object device, PowerProfile source)
{
    Set("device", device);
    var before = manager.Calls;
    clone(source);
    Require(manager.Calls == before + 1, "legacy fallback missing: " + device.GetType());
}
MustUseOriginal(new GPDWin4(), input);
MustUseOriginal(new GPDWin5(), new OtherProfile());
MustUseOriginal(new GPDWin5(), new PowerProfile { FanProfile = new OtherFan() });
var other = AssemblyBuilder.DefineDynamicAssembly(new AssemblyName("Fixture.Other"), AssemblyBuilderAccess.Run)
    .DefineDynamicModule("Fixture").DefineType(typeof(GPDWin5).FullName!, TypeAttributes.Public).CreateType();
MustUseOriginal(Activator.CreateInstance(other)!, input);
var capture = type.GetMethod("CaptureHcProfileTemplate", flags)!;
var build = type.GetMethod("BuildPowerProfile", flags)!;
var speed = type.GetMethod("ReadFanProfileSpeed", flags)!.CreateDelegate<Func<object,double>>(backend);
var cycle = type.GetProperty("ControlCycleId", flags)!;
var route = type.GetMethod("ResolveRouteForSelfTest", flags)!.Invoke(null, [typeof(GPDWin5).FullName]);
object Get(string name) => type.GetField(name, flags)!.GetValue(backend);
object State(FanProfile p, string name) => typeof(FanProfile).GetField(name, flags)!.GetValue(p);
var transitionsOk = true;
foreach (var online in new[]{false,true})
{
    var ac = new PowerProfile { Guid = IDevice.BestPerformanceGuid, OEMPowerMode = 73 };
    var battery = new PowerProfile { Guid = IDevice.BetterPerformanceGuid, OEMPowerMode = 27 };
    var hardware = new GPDWin5 { DevicePowerProfiles = [ac, battery] };
    type.GetMethod("InstallSelfTestRouteSessionForSelfTest", flags)!.Invoke(backend, [hardware, route, true]);
    var selected = online ? ac : battery;
    var live = (PowerProfile)clone(online ? battery : ac);
    foreach (var profile in new[]{live, ac, battery})
    {
        profile.FanProfile.SetAggressivity(3);
        profile.FanProfile.TjCooldown = TimeSpan.Zero;
        profile.FanProfile.TjReleaseSamples = 4;
    }
    var current = live.FanProfile;
    current.fanMode = FanMode.Software;
    foreach (var sample in new[]{94d,96d,98d}) current.SetTemperature(sample);
    Require(current.GetFanSpeed() == 100 && current.GetFanSpeed(55) == 100, "failed to establish thermal latch");
    var duties = new double[]{0,5,10,12,13,21,29,42,55,70,95};
    var originalCycle = (long)cycle.GetValue(backend);
    PowerProfile Switch(string boundary)
    {
        cycle.SetValue(backend, boundary == "new-cycle" ? originalCycle + 1 : originalCycle);
        Set("device", hardware);
        Set("sessionDeviceReference", boundary == "replaced" ? new GPDWin5() : hardware);
        Set("hcProfileTemplate", boundary == "uncommitted" ? new PowerProfile() : live);
        Set("activeFanProfile", boundary == "detached" ? null : current);
        Set("activeCurveDuties", current.fanSpeeds);
        Set("profilePowerLineOnline", !online);
        type.GetProperty("IsOpen", flags)!.SetValue(backend, boundary != "closed");
        capture.Invoke(backend, [online]);
        return (PowerProfile)build.Invoke(backend, [duties, true, null])!;
    }
    var switchBytes = GC.GetAllocatedBytesForCurrentThread();
    var switchStart = Stopwatch.GetTimestamp();
    var changed = Switch("active");
    var switchUs = Stopwatch.GetElapsedTime(switchStart).TotalMicroseconds;
    switchBytes = GC.GetAllocatedBytesForCurrentThread() - switchBytes;
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_TRIP_COST") == "1")
        Console.WriteLine(JsonConvert.SerializeObject(new { online, switchBytes, switchUs }));
    Require(changed.OEMPowerMode == selected.OEMPowerMode && changed.Guid == selected.Guid &&
        changed.FanProfile.fanSpeeds.SequenceEqual(duties), "power line must take the newly selected OEM template and requested curve");
    var after = changed.FanProfile;
    var average = after.GetAverageTemperature();
    var latched = State(after, "tjLatch");
    var count = State(after, "belowCount");
    var hit = State(after, "tjLastHitUtc");
    var at60 = Enumerable.Range(0, 3).Select(_ => after.GetFanSpeed(60)).ToArray();
    Console.WriteLine(JsonConvert.SerializeObject(new {online, average, latched, count, hit, at60}));
    transitionsOk &= average == 96 && latched is true && count is 1 && hit.Equals(State(current, "tjLastHitUtc")) &&
        at60.SequenceEqual(new double[]{100,100,29});
    after.SetTemperature(40);
    Require(current.GetAverageTemperature() == 96 && selected.FanProfile.GetAverageTemperature() == 50,
        "power line history cannot be shared with source or OEM");
    foreach (var boundary in new[]{"closed","replaced","detached","uncommitted"})
    {
        var reset = Switch(boundary).FanProfile;
        Require(reset.GetAverageTemperature() == 50 && reset.GetFanSpeed(60) == 29, boundary+" borrowed old safety state");
    }
    selected.FanProfile.SetAggressivity(2);
    selected.FanProfile.TjCooldown = TimeSpan.FromSeconds(30);
    selected.FanProfile.TjReleaseSamples = 6;
    var stricter = Switch("active").FanProfile;
    Require(State(stricter, "aggressivity") is 2 && stricter.TjReleaseSamples == 6 &&
        stricter.TjCooldown == TimeSpan.FromSeconds(30), "new power policy lost");
    Require(State(stricter, "tjLatch") is true && State(stricter, "belowCount") is 0 &&
        State(stricter, "tjLastHitUtc").Equals(State(current, "tjLastHitUtc")) &&
        stricter.GetFanSpeed(60) == 100, "new policy must retain trip and restart safe streak");
    selected.FanProfile.SetAggressivity(3);
    selected.FanProfile.TjCooldown = TimeSpan.Zero;
    selected.FanProfile.TjReleaseSamples = 1;
    selected.FanProfile.TjHysteresisC = 2;
    current.TjCooldown = TimeSpan.FromMinutes(10);
    var shorter = Switch("active");
    var replay = (PowerProfile)clone(shorter);
    foreach (var f in new[]{shorter.FanProfile, replay.FanProfile})
    {
        var readFailed = false;
        IDevice.FailRead = true;
        try { speed(f); }
        catch (TargetInvocationException e) when (e.InnerException?.Message == "test-device-read") { readFailed = true; }
        finally { IDevice.FailRead = false; }
        Require(readFailed && f.TjCooldown == TimeSpan.Zero && f.TjReleaseSamples == 1 &&
            f.TjHysteresisC == 2 && State(f, "tjLatch") is true, "failed evaluation leaked inherited policy or released trip");
        foreach (var value in new[]{60d,60d,60d,60d,60d,60d})
        {
            f.SetTemperature(value);
            Require(speed(f) == 100, "shorter AC/DC policy released a live overheat trip early");
        }
        typeof(FanProfile).GetField("tjLastHitUtc", flags)!.SetValue(f, DateTime.UtcNow.AddMinutes(-11));
        for (int i = 0; i < 5; i++) f.SetTemperature(90);
        for (int i = 0; i < 5; i++) Require(speed(f) == 100, "shorter hysteresis released inherited trip");
        for (int i = 0; i < 3; i++) f.SetTemperature(60);
        Require(Enumerable.Range(0,4).Select(_=>speed(f)).SequenceEqual(new[]{100d,100d,100d,29d}),
            "inherited protection must release on the original safe streak after cooldown");
        Require(f.TjCooldown == TimeSpan.Zero && f.TjReleaseSamples == 1,
            "inherited protection must not overwrite future OEM policy");
        f.GetFanSpeed(98);
        Require(speed(f) == 29, "next thermal trip must use the new policy");
    }
    current.TjCooldown = TimeSpan.Zero;
    selected.FanProfile.TjHysteresisC = 10;
    selected.FanProfile.TjReleaseSamples = 4;
    var retained = Switch("active");
    foreach (var f in new[] { retained.FanProfile, ((PowerProfile)clone(retained)).FanProfile })
    {
        f.TjReleaseSamples = 1;
        for (int i = 0; i < 3; i++) f.SetTemperature(60);
        Require(Enumerable.Range(0, 3).Select(_ => speed(f)).SequenceEqual(new[] {100d, 100d, 29d}),
            "late policy edit shortened the inherited trip's remaining safe streak");
        Require(f.TjReleaseSamples == 1 && f.GetFanSpeed(98) == 100 && speed(f) == 29,
            "completed trip retained obsolete policy");
    }
    var warm = Switch("active").FanProfile;
    warm.TjHysteresisC = 2;
    for (int i = 0; i < 3; i++) warm.SetTemperature(90);
    Require(Enumerable.Range(0, 4).All(_ => speed(warm) == 100) && warm.TjHysteresisC == 2 &&
        State(warm, "belowCount") is 0, "late hysteresis edit admitted an unsafe streak");
    current.TjCooldown = selected.FanProfile.TjCooldown = TimeSpan.FromMinutes(10);
    var cooling = Switch("active").FanProfile;
    cooling.TjCooldown = TimeSpan.Zero;
    for (int i = 0; i < 3; i++) cooling.SetTemperature(60);
    Require(Enumerable.Range(0, 4).All(_ => speed(cooling) == 100) && cooling.TjCooldown == TimeSpan.Zero &&
        State(cooling, "belowCount") is 0, "late cooldown edit admitted an early streak");
    current.TjCooldown = selected.FanProfile.TjCooldown = TimeSpan.Zero;
    var newCycle = Switch("new-cycle").FanProfile;
    Require(newCycle.GetAverageTemperature() == 50 && speed(newCycle) != 100, "old trip crossed control cycle");
    selected.FanProfile.GetFanSpeed(99);
    var hot = Switch("active").FanProfile;
    Require(hot.GetFanSpeed(60) == 100 && hot.GetFanSpeed(60) == 100 && hot.GetFanSpeed(60) == 100,
        "selected thermal trip must not inherit a shorter release streak");
    Require(Get("hcProfileTemplate") is PowerProfile captured && !ReferenceEquals(captured, selected), "must detach OEM template");
}
Require(transitionsOk, "live temperature history, thermal latch, hit time or safe streak lost on AC/DC switch");
// Inject only the previous line state, then let the production replay observe
// its current line, select the template and call the dummy Win5 device.
var observed = (bool)type.GetMethod("IsPowerLineOnline", flags)!.Invoke(null, null)!;
var source = new PowerProfile { Guid=observed ? IDevice.BetterPerformanceGuid : IDevice.BestPerformanceGuid };
var target = new PowerProfile { Guid=observed ? IDevice.BestPerformanceGuid : IDevice.BetterPerformanceGuid };
var mock = new GPDWin5 {DevicePowerProfiles=[source,target]};
type.GetMethod("InstallSelfTestRouteSessionForSelfTest", flags)!.Invoke(backend,[mock,route,true]);
var liveProfile = (PowerProfile)clone(source);
liveProfile.FanProfile.fanMode = FanMode.Software;
liveProfile.FanProfile.TjCooldown = TimeSpan.FromMinutes(10);
liveProfile.FanProfile.GetFanSpeed(96);
target.FanProfile.TjCooldown = TimeSpan.Zero;
target.FanProfile.TjReleaseSamples = 1;
Set("hcProfileTemplate", liveProfile);
Set("activeFanProfile", liveProfile.FanProfile);
Set("activeCurveDuties", liveProfile.FanProfile.fanSpeeds);
Set("profilePowerLineOnline", !observed);
{
    var verify = type.GetMethod("VerifyActiveCurveSessionCore", flags)!.CreateDelegate<Action>(backend);
    bool Rejected(string reason)
    {
        try { verify(); return false; }
        catch (InvalidOperationException error) { return error.Message == "HC_SESSION_ROUTE_LOST: " + reason; }
    }
    verify();
    int warm = mock.OpenReads;
    mock.Online = false;
    Require(Rejected("hc-device-is-open-false") && mock.OpenReads == warm + 1, "cached open marker hid disconnect");
    mock.Online = true;
    var replacement = new GPDWin5();
    Set("device", replacement);
    Require(Rejected("device-reference-marker-lost") && replacement.OpenReads == 0, "foreign device reused old session");
    Set("device", mock);
    verify();
    Require(mock.OpenReads == warm + 2, "recovered device was not read again");
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_VERIFY_COST") == "1")
    {
        const int iterations = 262144;
        int reads = mock.OpenReads;
        var start = Stopwatch.GetTimestamp();
        var allocated = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < iterations; i++) verify();
        var bytes = GC.GetAllocatedBytesForCurrentThread() - allocated;
        var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        Require(mock.OpenReads - reads == iterations, "verification skipped live marker");
        Console.WriteLine(JsonConvert.SerializeObject(new { iterations, ms, bytes }));
    }
    Require(mock.Applications == 0 && mock.Writes == 0, "heartbeat verification performed a mutation");
}
var tick = type.GetMethod("PowerProfileWatchdogTickCore", flags)!;
Require(tick.Invoke(backend, [null,null]) is true && mock.Applications == 1 &&
    mock.Submitted.Guid == target.Guid && ReferenceEquals(Get("activeFanProfile"),mock.Submitted.FanProfile),
    "actual power line replay failed to commit the selected OEM profile");
Require(tick.Invoke(backend, [null,null]) is false && mock.Applications == 1,
    "no change must not repeat profile submission");
using (var monitor = (IDisposable)Activator.CreateInstance(host.GetType("YeManFanHost.HWiNFOTemperatureMonitor", true)!, true)!)
{
    Set("cpuTemperatureMonitor", monitor);
    void Deliver(float value)
    {
        monitor.GetType().GetField("sampleReadTick", flags)!.SetValue(monitor, Environment.TickCount64);
        type.GetMethod("OnTemperatureMonitorChanged", flags)!.Invoke(backend, [monitor,value]);
    }
    Deliver(60);
    Require(mock.Writes == 1 && mock.LastDuty == 100, "actual replay lowered duty during inherited protection");
    Deliver(60);
    Require(mock.Writes == 1, "unchanged temperature caused duplicate duty write after replay");
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_DISPATCH_COST") == "1")
    {
        var dispatch = type.GetMethod("DispatchAuthorizedFanDuty", flags)!
            .CreateDelegate<Action<double, long?>>(backend);
        const int iterations = 262144;
        for (int i = 0; i < 512; i++) dispatch(100, null);
        var writes = mock.Writes;
        var bytesBefore = GC.GetAllocatedBytesForCurrentThread();
        var start = Stopwatch.GetTimestamp();
        for (int i = 0; i < iterations; i++) dispatch(99 + (i & 1), null);
        var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        var bytes = GC.GetAllocatedBytesForCurrentThread() - bytesBefore;
        Console.WriteLine(JsonConvert.SerializeObject(new { dispatch = iterations, bytes, elapsedMs }));
        Require(mock.Writes == writes + iterations && mock.LastDuty == 100, "Win5 dispatch count or duty changed");
        Require(bytes == 0, "steady Win5 duty dispatch allocated");
    }
    var accepted = monitor.GetType().GetField("sampleDeliveryAccepted", flags)!;
    var priorTarget = Get("monitorTarget");
    var revision = Get("temperatureHealthRevision");
    var validWrites = mock.Writes;
    foreach (var bad in new[]{float.NaN,float.PositiveInfinity,float.NegativeInfinity,0f,-1f,101f})
    {
        accepted.SetValue(monitor,1);
        Deliver(bad);
        Require(mock.Writes==validWrites && mock.LastDuty==100 && accepted.GetValue(monitor) is 0 &&
            revision.Equals(Get("temperatureHealthRevision")) && ReferenceEquals(priorTarget,Get("monitorTarget")),
            $"bad Win5 callback {bad} accepted: writes={mock.Writes-validWrites}, duty={mock.LastDuty}");
    }
    foreach (var suspend in new[] { false, true })
    {
        var before = mock.Writes;
        accepted.SetValue(monitor, 1);
        mock.DuringWrite = () =>
        {
            if (!suspend)
            {
                monitor.GetType().GetField("sampleReadTick", flags)!.SetValue(monitor, Environment.TickCount64 - 8000);
                return;
            }
            type.GetMethod("BlockWritesForSuspend", flags)!.Invoke(backend, null);
            Require(type.GetMethod("TryAllowWritesAfterResume", flags)!.Invoke(backend, [Get("suspendGateEpoch")]) is true,
                "resume gate failed");
        };
        Deliver(61);
        mock.DuringWrite = null;
        Require(mock.Writes == before + 1 && accepted.GetValue(monitor) is 0 &&
            Get("monitorTarget") is null && Get("lastDispatchedFanProfile") is null,
            $"late write published a current target (suspend={suspend})");
        monitor.GetType().GetField("sampleBoundary", flags)!.SetValue(monitor,
            monitor.GetType().GetField("deliveryBoundary", flags)!.GetValue(monitor));
        accepted.SetValue(monitor, 1);
        monitor.GetType().GetField("sampleReadTick", flags)!.SetValue(monitor, Environment.TickCount64);
        type.GetMethod("OnTemperatureMonitorSampled", flags)!.Invoke(backend, [monitor]);
        Require(accepted.GetValue(monitor) is 2, "fresh poll must force delivery despite previous stable value");
        Deliver(60);
        Deliver(60);
        Require(mock.Writes == before + 2 && Get("monitorTarget") is not null, "fresh target must replay exactly once");
    }
    Set("cpuTemperatureMonitor", null);
}
var setSample = type.GetMethod("SetFanProfileTemperature", flags)!.CreateDelegate<Action<object, float>>(backend);
var gate = Get("hardwareGate");
if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_MIGRATION_COST") == "1")
{
    [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]
    static extern bool QueryThreadCycleTime(nint thread,out ulong ticks);
    static ulong Cycles() => QueryThreadCycleTime(-2,out var ticks) ? ticks :
        throw new System.ComponentModel.Win32Exception(System.Runtime.InteropServices.Marshal.GetLastWin32Error());
    var assemblyPath = Path.Combine(Path.GetDirectoryName(path)!, "YeManFanBackend.dll");
    var leafType = AssemblyLoadContext.Default.LoadFromAssemblyPath(assemblyPath)
        .GetType("YeManFanBackend.Capabilities.PinnedSourceFanCurve",true)!;
    var previousActive = Get("activeFanProfile");
    try
    {
        foreach (var width in new[]{0,1,2,3,4})
        {
            double[] levels = [1,3,8,15,24,31,42,57,69,87,99];
            var raw = new FanProfile(levels,width);
            var current = new FanProfile(levels,width);
            Func<double> threshold = () => IDevice.GetCurrent().Tjmax;
            Func<DateTime> utc = () => DateTime.UtcNow;
            var migrated = Activator.CreateInstance(leafType,BindingFlags.NonPublic|BindingFlags.Instance,null,
                [levels,width,Array.Empty<double>(),false,default(DateTime),0,10d,TimeSpan.FromSeconds(10),5,threshold,utc],null)!;
            Set("activeFanProfile",current);
            double Sample(int arm,float t)
            {
                if (arm==0) { raw.SetTemperature(t); return raw.GetFanSpeed(); }
                var target = arm==1 ? current : migrated;
                setSample(target,t);
                return speed(target);
            }
            const int steps=48*2048;
            lock(gate)
            {
                for(int i=0;i<480;i++)
                {
                    float t=35.25f+i%48;
                    var expected=Sample(0,t);
                    Require(Sample(1,t)==expected && Sample(2,t)==expected,"migration duty mismatch");
                }
                Require(ReferenceEquals(Get("fanSpeedReaderProfile"),current)&&
                    ((Delegate)Get("fanTemperatureWriter")).Method.Module.Assembly==host,"Win5 binding missing");
                _=Cycles();
                double? referenceSum=null;
                for(int round=0;round<6;round++)
                for(int position=0;position<3;position++)
                {
                    var arm=(round+(round<3?position:2-position))%3;
                    double sum=0;
                    var startBytes=GC.GetAllocatedBytesForCurrentThread();
                    var startCycles=Cycles();
                    var start=Stopwatch.GetTimestamp();
                    for(int i=0;i<steps;i++)sum+=Sample(arm,35.25f+i%48);
                    var elapsed=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                    var cycles=checked(Cycles()-startCycles);
                    var bytes=GC.GetAllocatedBytesForCurrentThread()-startBytes;
                    referenceSum??=sum;
                    Require(sum==referenceSum,"migration checksum drift");
                    Console.WriteLine(JsonConvert.SerializeObject(new{migration=true,width,round,arm,steps,cycles,elapsed,bytes,sum}));
                }
            }
        }
    }
    finally { Set("activeFanProfile",previousActive); }
}
var historyField = typeof(FanProfile).GetField("avgTemp", flags)!;
if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_CURVE_PARITY") == "1")
{
    // Numerical control only. Never use this descriptor to route Win5 hardware.
    var leaf = AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.Combine(Path.GetDirectoryName(path)!, "YeManFanBackend.dll"));
    var catalog = leaf.GetType("YeManFanBackend.Capabilities.FanCapabilityCatalog", true)!;
    var pinned = leaf.GetType("YeManFanBackend.Capabilities.PinnedSourceFanCurve", true)!;
    if (Environment.GetEnvironmentVariable("YMCC_TEST_HC_WINDOW_DLL") is string hcPath)
    {
        var context=CheckBinaryWindow(hcPath);
        for (int attempt=0; context.IsAlive && attempt<5; attempt++)
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
        }
        Require(!context.IsAlive,"binary fixture did not unload");
    }
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    WeakReference CheckBinaryWindow(string binaryPath)
    {
        var image = File.ReadAllBytes(binaryPath);
        var identity = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(image));
        Require(identity == "F79EDD9DC1C60D5B5E9F3C456174B3C049EA6087EA0C988FACD95BC1C174B93C", "unexpected HC binary");
        var isolated = new AssemblyLoadContext("Win5WindowOnly", isCollectible:true);
        try
        {
            var dependency = File.ReadAllBytes(Environment.GetEnvironmentVariable("YMCC_TEST_HC_SENTRY_DLL")
                ?? Path.Combine(Path.GetDirectoryName(binaryPath)!,"Sentry.dll"));
            Require(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(dependency)) ==
                "D55EC4E68438FD515AE059F36C5FEA4C5F5DB3E610D042C7FCEE318B2E0B1EE0", "unexpected HC dependency");
            using var depStream = new MemoryStream(dependency,false);
            var sentry = isolated.LoadFromStream(depStream);
            System.Runtime.InteropServices.NativeLibrary.SetDllImportResolver(sentry,
                (_,_,_)=>throw new InvalidOperationException("native import in numeric fixture dependency"));
            using var stream = new MemoryStream(image,false);
            var binary = isolated.LoadFromStream(stream);
            System.Runtime.InteropServices.NativeLibrary.SetDllImportResolver(binary,
                (_,_,_)=>throw new InvalidOperationException("native import in numeric fixture"));
            var model = binary.GetType("HandheldCompanion.Misc.FanProfile",true)!;
            var history = model.GetField("avgTemp",flags)!;
            for (var width=0;width<=4;width++)
            {
                var origin = System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(model);
                history.SetValue(origin,Activator.CreateInstance(history.FieldType,true));
                model.GetField("aggressivity",flags)!.SetValue(origin,width);
                var write = model.GetMethod("SetTemperature",flags)!.CreateDelegate<Action<double>>(origin);
                var mean = model.GetMethod("GetAverageTemperature",flags)!.CreateDelegate<Func<double>>(origin);
                double[] HistoryOf(object value,FieldInfo field) =>
                    ((System.Collections.Generic.IEnumerable<double>)field.GetValue(value)!).ToArray();
                Require(mean()==50,"binary empty history");
                foreach(var sample in new[]{43.5,55.25,76.5,90.75})write(sample);
                Func<double> trip=()=>95d;
                Func<DateTime> time=()=>DateTime.UnixEpoch;
                var imported=Activator.CreateInstance(pinned,BindingFlags.NonPublic|BindingFlags.Instance,null,
                    [new double[]{1,3,8,15,24,31,42,57,69,87,99},width,HistoryOf(origin,history),
                     false,default(DateTime),0,10d,TimeSpan.FromSeconds(10),5,trip,time],null)!;
                var append=pinned.GetMethod("SetTemperature",flags)!.CreateDelegate<Action<double>>(imported);
                var average=pinned.GetMethod("GetAverageTemperature",flags)!.CreateDelegate<Func<double>>(imported);
                var importedHistory=pinned.GetField("avgTemp",flags)!;
                Require(mean()==average() && HistoryOf(origin,history).SequenceEqual(HistoryOf(imported,importedHistory)),
                    "binary initial window handoff");
                foreach(var sample in Enumerable.Range(-1,403).Select(i=>i/4d))
                {
                    write(sample);
                    if (sample is < 0 or > 100)
                    {
                        try { append(sample); throw new InvalidOperationException("out-of-range sample accepted"); }
                        catch (ArgumentOutOfRangeException e) when (e.ParamName=="temp") { }
                    }
                    else append(sample);
                    Require(mean()==average() && HistoryOf(origin,history).SequenceEqual(HistoryOf(imported,importedHistory)),
                        $"binary window divergence width={width} sample={sample}");
                }
            }
            Console.WriteLine(JsonConvert.SerializeObject(new{identity,windowSamples=2015}));
        }
        finally { isolated.Unload(); }
        return new WeakReference(isolated);
    }
    var descriptor = catalog.GetMethod("FindPinnedFanSource", flags)!.Invoke(null, ["HandheldCompanion.Devices.OneXPlayerX2MiniPro"]);
    var sensor = IDevice.GetCurrent();
    var saved = sensor.Tjmax;
    try
    {
        sensor.Tjmax = 95;
        for (int width = 1; width <= 4; width++)
        {
            double[] duties = [1,3,8,15,24,31,42,57,69,87,99];
            var hc = new FanProfile(duties, width) { TjCooldown = TimeSpan.Zero };
            var curve = Activator.CreateInstance(pinned, [descriptor, duties, width, null])!;
            pinned.GetProperty("TjCooldown", flags)!.SetValue(curve, TimeSpan.Zero);
            var push = pinned.GetMethod("SetTemperature", flags)!.CreateDelegate<Action<double>>(curve);
            var pull = pinned.GetMethod("GetFanSpeed", flags, Type.EmptyTypes)!.CreateDelegate<Func<double>>(curve);
            foreach (var value in Enumerable.Range(0,401).Select(i=>i/4d).Concat(Enumerable.Repeat(80d,12)))
            {
                hc.SetTemperature(value);
                push(value);
                Require(hc.GetFanSpeed() == pull(), $"pinned duty mismatch width={width} temperature={value}");
            }
            sensor.Tjmax = 79;
            hc.SetTemperature(80);
            push(80);
            var live = hc.GetFanSpeed();
            var fixedDuty = pull();
            Console.WriteLine(JsonConvert.SerializeObject(new { width, live, fixedDuty }));
            Require(live == 100 && fixedDuty == 69, "fixed trip cannot safely replace live threshold");
            var now = DateTime.UnixEpoch;
            Func<DateTime> clock = () => now;
            var variable = Activator.CreateInstance(pinned, [descriptor, duties, width, clock])!;
            var evaluate = pinned.GetMethod("EvaluateAtTrip", flags)!.CreateDelegate<Func<double,double,double>>(variable);
            Require(evaluate(80,95) == 69 && evaluate(80,sensor.Tjmax) == live, "lowered trip missed");
            now = now.AddSeconds(10).AddTicks(-1);
            for (int i=0; i<5; i++)
                Require(evaluate(80,95) == 100, "higher threshold bypassed cooldown");
            now = now.AddTicks(1);
            for (int i=0; i<4; i++)
                Require(evaluate(85,95) == 100, "released before fifth safe sample");
            Require(evaluate(85,94) == 100, "threshold change did not interrupt release");
            for (int i=0; i<4; i++)
                Require(evaluate(80,95) == 100, "safe streak survived interruption");
            Require(evaluate(80,95) == 69, "fifth safe sample did not release");
            Require(evaluate(95,95) == 100, "trip at exact threshold missed");
            foreach (double invalid in new[]{double.NaN, double.PositiveInfinity, 0d, -1d})
            {
                try { evaluate(80,invalid); throw new InvalidOperationException("invalid threshold accepted"); }
                catch (ArgumentOutOfRangeException e)
                {
                    Require(e.ParamName == "tjmax" && evaluate(80,95) == 100, "invalid threshold cleared active trip");
                }
            }
            sensor.Tjmax = 95;
            var hitTime = now;
            now = now.AddSeconds(10);
            for (int i=0; i<3; i++)
                Require(evaluate(80,IDevice.GetCurrent().Tjmax) == 100, "early release before handoff");
            double[] updated = [1,3,8,15,24,31,42,57,76,87,99];
            var successor = pinned.GetMethod("WithCurve",flags)!.Invoke(variable,[updated])!;
            var nextSpeed = pinned.GetMethod("EvaluateAtTrip",flags)!.CreateDelegate<Func<double,double,double>>(successor);
            double ReadNext() => nextSpeed(80,IDevice.GetCurrent().Tjmax);
            var lastHit = pinned.GetField("tjLastHitUtc",flags)!;
            var streak = pinned.GetField("belowCount",flags)!;
            Require(lastHit.GetValue(successor)!.Equals(hitTime) && streak.GetValue(successor) is 3,
                "handoff lost trip timestamp or safe streak");
            IDevice.FailRead = true;
            try { ReadNext(); throw new InvalidOperationException("missing live threshold used a default"); }
            catch (InvalidOperationException e) when (e.Message == "test-device-read")
            {
                Require(streak.GetValue(successor) is 3,"failed sensor read advanced release");
            }
            finally { IDevice.FailRead = false; }
            Require(ReadNext() == 100 && ReadNext() == 76,"replacement did not release on fifth safe sample");
            Require(streak.GetValue(variable) is 3 && evaluate(80,95) == 100,"replacement changed retired state");
            sensor.Tjmax = 79;
            Require(ReadNext() == 100 && lastHit.GetValue(successor)!.Equals(now),
                "replacement reused old threshold or failed to refresh trip time");
            sensor.Tjmax = 95;
            var hcOrigin = new FanProfile(duties, width) { TjCooldown = TimeSpan.Zero, TjReleaseSamples = 6 };
            hcOrigin.SetTemperature(98);
            Require(hcOrigin.GetFanSpeed() == 100, "HC trip setup");
            for (int n=0; n<width; n++)hcOrigin.SetTemperature(70+n);
            for (int n=0; n<3; n++)Require(hcOrigin.GetFanSpeed()==100,"HC streak setup");
            var buffer = ((System.Collections.Generic.IEnumerable<double>)State(hcOrigin,"avgTemp")).ToArray();
            var inputDuties = hcOrigin.fanSpeeds.ToArray();
            Func<double> readTrip = () => IDevice.GetCurrent().Tjmax;
            Func<DateTime> liveClock = () => DateTime.UtcNow;
            var detached = Activator.CreateInstance(pinned,BindingFlags.NonPublic|BindingFlags.Instance,null,
                [inputDuties, State(hcOrigin,"aggressivity"),buffer,State(hcOrigin,"tjLatch"),State(hcOrigin,"tjLastHitUtc"),
                 State(hcOrigin,"belowCount"),hcOrigin.TjHysteresisC,hcOrigin.TjCooldown,hcOrigin.TjReleaseSamples,readTrip,liveClock],null)!;
            Array.Fill(buffer,0d);
            Array.Fill(inputDuties,0d);
            var add = pinned.GetMethod("SetTemperature",flags)!.CreateDelegate<Action<double>>(detached);
            var averageOf = pinned.GetMethod("GetAverageTemperature",flags)!.CreateDelegate<Func<double>>(detached);
            var getDuty = pinned.GetMethod("GetFanSpeed",flags,Type.EmptyTypes)!.CreateDelegate<Func<double>>(detached);
            Require(averageOf()==hcOrigin.GetAverageTemperature() && streak.GetValue(detached) is 3 &&
                lastHit.GetValue(detached)!.Equals(State(hcOrigin,"tjLastHitUtc")),"HC handoff lost history or protection");
            foreach (var t in new[]{72d,73,74,75,76,80,85,91,99,100,80,77,75,72,71,70,68,64,62,60})
            {
                sensor.Tjmax=t==80?79:95;
                hcOrigin.SetTemperature(t);
                add(t);
                Require(averageOf()==hcOrigin.GetAverageTemperature() && getDuty()==hcOrigin.GetFanSpeed() &&
                    streak.GetValue(detached)!.Equals(State(hcOrigin,"belowCount")) &&
                    pinned.GetField("tjLatch",flags)!.GetValue(detached)!.Equals(State(hcOrigin,"tjLatch")),
                    $"HC handoff divergence width={width}, temperature={t}");
            }
            var coolingOrigin = new FanProfile(duties,width) {
                TjCooldown=TimeSpan.FromSeconds(10), TjReleaseSamples=3, TjHysteresisC=12
            };
            coolingOrigin.SetTemperature(97);
            Require(coolingOrigin.GetFanSpeed()==100, "nonzero cooldown setup");
            for(int n=0;n<width;n++) coolingOrigin.SetTemperature(83);
            var originalHit=(DateTime)State(coolingOrigin,"tjLastHitUtc");
            var deadline=originalHit+coolingOrigin.TjCooldown;
            now=deadline.AddTicks(-1);
            var coolingCopy=Activator.CreateInstance(pinned,BindingFlags.NonPublic|BindingFlags.Instance,null,
                [coolingOrigin.fanSpeeds,State(coolingOrigin,"aggressivity"),
                 ((System.Collections.Generic.IEnumerable<double>)State(coolingOrigin,"avgTemp")).ToArray(),
                 State(coolingOrigin,"tjLatch"),originalHit,State(coolingOrigin,"belowCount"),
                 coolingOrigin.TjHysteresisC,coolingOrigin.TjCooldown,coolingOrigin.TjReleaseSamples,readTrip,clock],null)!;
            var coolingDuty=pinned.GetMethod("GetFanSpeed",flags,Type.EmptyTypes)!.CreateDelegate<Func<double>>(coolingCopy);
            var coolingWrite=pinned.GetMethod("SetTemperature",flags)!.CreateDelegate<Action<double>>(coolingCopy);
            var coolingRead=pinned.GetMethod("GetFanSpeed",flags,[typeof(double)])!.CreateDelegate<Func<double,double>>(coolingCopy);
            var coolingAverage=pinned.GetMethod("GetAverageTemperature",flags)!.CreateDelegate<Func<double>>(coolingCopy);
            foreach (var invalidHostInput in new[]{101f,110f,float.PositiveInfinity})
            {
                try
                {
                    setSample(coolingCopy,invalidHostInput);
                    throw new InvalidOperationException($"Host masked invalid live sample {invalidHostInput}, mean={coolingAverage()}");
                }
                catch (ArgumentOutOfRangeException e) when (e.ParamName=="temp")
                {
                    Require(coolingAverage()==83 && streak.GetValue(coolingCopy) is 0,"Host changed live history after invalid input");
                }
            }
            foreach(var invalid in new[]{double.NaN,double.NegativeInfinity,double.PositiveInfinity})
            {
                try { coolingWrite(invalid); throw new InvalidOperationException("nonfinite temperature accepted"); }
                catch(ArgumentOutOfRangeException error) { Require(error.ParamName=="temp","unexpected sample failure"); }
                var held=coolingDuty();
                Require(held==100 && coolingAverage()==83,$"invalid sample poisoned protected history: {invalid}, duty={held}");
                try { coolingRead(invalid); throw new InvalidOperationException("nonfinite temperature produced duty"); }
                catch(ArgumentOutOfRangeException error) {
                    Require(error.ParamName=="temp" && streak.GetValue(coolingCopy) is 0 &&
                        lastHit.GetValue(coolingCopy)!.Equals(originalHit),"invalid input changed trip state");
                }
            }
            Require(coolingDuty()==100 && streak.GetValue(coolingCopy) is 0,"counted before HC cooldown");
            now=deadline;
            Require(coolingDuty()==100 && streak.GetValue(coolingCopy) is 1,"missed exact cooldown boundary");
            foreach (var outOfRange in new[]{-1d,101d})
            {
                try { coolingWrite(outOfRange); throw new InvalidOperationException("invalid update accepted"); }
                catch (ArgumentOutOfRangeException e) when (e.ParamName=="temp") { }
                try { coolingRead(outOfRange); throw new InvalidOperationException("invalid direct read accepted"); }
                catch (ArgumentOutOfRangeException e) when (e.ParamName=="temp") { }
            }
            Require(streak.GetValue(coolingCopy) is 1 && coolingAverage()==83 &&
                pinned.GetField("tjLatch",flags)!.GetValue(coolingCopy) is true,
                "out-of-range samples reused stale average during release");
            try { coolingWrite(double.NaN); throw new InvalidOperationException("invalid sample during release"); }
            catch(ArgumentOutOfRangeException error) {
                Require(error.ParamName=="temp" && streak.GetValue(coolingCopy) is 1 && coolingAverage()==83,
                    "invalid sample advanced release or changed history");
            }
            now=deadline.AddTicks(1);
            sensor.Tjmax=94;
            Require(coolingDuty()==100 && streak.GetValue(coolingCopy) is 0,"lost custom hysteresis on transfer");
            sensor.Tjmax=83;
            Require(coolingDuty()==100 && lastHit.GetValue(coolingCopy)!.Equals(now),"missed renewed trip");
            sensor.Tjmax=95;
            now=now.AddSeconds(10).AddTicks(-1);
            Require(coolingDuty()==100 && streak.GetValue(coolingCopy) is 0,"renewed cooldown shortened");
            now=now.AddTicks(1);
            Require(coolingDuty()==100 && coolingDuty()==100 && coolingDuty()==74.4d,
                "custom release count not retained");
        }
    }
    finally { sensor.Tjmax = saved; }
}
if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_COPY_COST") == "1")
{
    var transfer = type.GetMethod("CopyFanRuntimeState", flags)!.CreateDelegate<Action<object,object>>();
    for (int n = 0; n <= 4; n++)
    {
        var from = new FanProfile();
        from.SetAggressivity(4);
        var to = new FanProfile();
        var dest = (System.Collections.Generic.IList<double>)historyField.GetValue(to)!;
        for (int i = 0; i < n; ++i) from.SetTemperature(40.5 + i);
        void RunTransfer() { dest.Clear(); transfer(from, to); }
        for (int i = 0; i < 512; ++i) RunTransfer();
        var startBytes = GC.GetAllocatedBytesForCurrentThread();
        var stamp = Stopwatch.GetTimestamp();
        for (int i = 0; i < 32768; ++i) RunTransfer();
        var elapsed = Stopwatch.GetElapsedTime(stamp).TotalMilliseconds;
        var allocated = GC.GetAllocatedBytesForCurrentThread() - startBytes;
        Require(dest.SequenceEqual(Enumerable.Range(0,n).Select(i=>40.5+i)), "history copy order");
        dest.Clear();
        Require(((System.Collections.Generic.IList<double>)historyField.GetValue(from)!).Count == n, "history alias");
        Console.WriteLine(JsonConvert.SerializeObject(new {n, elapsed, bytes=allocated/32768.0}));
    }
}
var actual = new FanProfile();
var reference = new FanProfile();
lock (gate)
{
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_REQUIRE_FIRST") == "1")
    {
        var methods = (System.Collections.Concurrent.ConcurrentDictionary<(Type, string, int), MethodInfo>)
            type.GetField("instanceMethodMetadata", flags)!.GetValue(null)!;
        var setter = (typeof(FanProfile), "SetTemperature", 1);
        var getter = (typeof(FanProfile), "GetFanSpeed", 0);
        methods.TryRemove(setter, out _);
        methods.TryRemove(getter, out _);
        var cold = new FanProfile();
        Set("activeFanProfile", cold);
        setSample(cold, 99);
        Require(speed(cold) == 100 && State(cold, "tjLatch") is true &&
            cold.GetAverageTemperature() == 99, "first sample lost thermal trip");
        Require(!methods.ContainsKey(setter) && !methods.ContainsKey(getter),
            "first sample used generic HC dispatch");
        var sensor = IDevice.GetCurrent();
        var live = new FanProfile();
        Set("activeFanProfile", live);
        setSample(live, 82);
        Require(speed(live) < 100, "unexpected early trip");
        try
        {
            sensor.Tjmax = 81;
            Require(speed(live) == 100 && State(live, "tjLatch") is true, "cached trip threshold");
        }
        finally { sensor.Tjmax = 95; }
    }
    foreach (var width in new[]{0, 1, 2, 3, 4, 6})
    {
        FanProfile NewProfile() => new FanProfile([1,3,8,15,24,31,42,57,69,87,99], width)
            { fanMode = FanMode.Software, TjCooldown = TimeSpan.Zero, TjReleaseSamples = 3 };
        actual = NewProfile();
        reference = NewProfile();
        Set("activeFanProfile", actual);
        Require(speed(actual) == reference.GetFanSpeed(), "empty history differs");
        var rng = new Random(1527 + width);
        for (int i = 0; i < 512; i++)
        {
            var value = (i % 64) switch
            {
                < 8 => 99.75f, < 14 => 89f, < 24 => 48.5f,
                24 => -1f, 25 => 101f, _ => (float)(rng.NextDouble() * 100)
            };
            setSample(actual, value);
            reference.SetTemperature(value);
            var received = speed(actual);
            var expectedDuty = reference.GetFanSpeed();
            Require(BitConverter.DoubleToInt64Bits(received) == BitConverter.DoubleToInt64Bits(expectedDuty) &&
                State(actual, "tjLatch").Equals(State(reference, "tjLatch")) &&
                State(actual, "belowCount").Equals(State(reference, "belowCount")) &&
                actual.GetAverageTemperature() == reference.GetAverageTemperature(), $"window {width} mismatch at sample {i}");
        }
        var replacement = NewProfile();
        replacement.SetTemperature(97);
        historyField.SetValue(actual, historyField.GetValue(replacement));
        Require(speed(actual) == 100 && State(actual, "tjLatch") is true, "reader used stale history");
    }
    var derivedFan = new OtherFan();
    Set("activeFanProfile", derivedFan);
    derivedFan.SetTemperature(50);
    Require(speed(derivedFan) == derivedFan.GetFanSpeed(), "derived first call changed");
    derivedFan.SetTemperature(96);
    Require(speed(derivedFan) == 100, "derived fallback lost thermal latch");
    var moving = new FanProfile { fanMode = FanMode.Software, TjCooldown = TimeSpan.Zero };
    var baseline = new FanProfile { fanMode = FanMode.Software, TjCooldown = TimeSpan.Zero };
    Set("activeFanProfile", moving);
    double[] History(FanProfile p) => ((System.Collections.Generic.IEnumerable<double>)historyField.GetValue(p)!).ToArray();
    void CompareUpdate(float sample)
    {
        setSample(moving, sample);
        baseline.SetTemperature(sample);
        Require(History(moving).SequenceEqual(History(baseline)), "live history diverged at " + sample);
        Require(BitConverter.DoubleToInt64Bits(speed(moving)) == BitConverter.DoubleToInt64Bits(baseline.GetFanSpeed())
            && State(moving, "tjLatch").Equals(State(baseline, "tjLatch"))
            && State(moving, "belowCount").Equals(State(baseline, "belowCount")), "live protection diverged at " + sample);
    }
    CompareUpdate(35);
    CompareUpdate(97);
    var win5Writer = (Delegate)Get("fanTemperatureWriter");
    foreach (var width in new[]{4, 1, 3, 2, 4})
    {
        moving.SetAggressivity(width);
        baseline.SetAggressivity(width);
        foreach (var value in new[]{97f, 99f, 100f, 100f, 0f, 45f, 60f, 62f, 63f, -1f, 101f, float.PositiveInfinity})
            CompareUpdate(value);
    }
    var priorHistory = (System.Collections.Generic.IEnumerable<double>)historyField.GetValue(moving)!;
    var priorSamples = priorHistory.ToArray();
    historyField.SetValue(moving, historyField.GetValue(new FanProfile()));
    historyField.SetValue(baseline, historyField.GetValue(new FanProfile()));
    foreach (var value in new[]{98f, 99f, 65f, 63f, 55f, 52f, 45f, 41f, 39f}) CompareUpdate(value);
    Require(priorHistory.SequenceEqual(priorSamples), "replacement mutated retired history");
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_REQUIRE_REBIND") == "1")
    {
        var rotating = new FanProfile();
        Set("activeFanProfile", rotating);
        int setters = 0, readers = 0;
        Action<double> writeFallback = v => { setters++; rotating.SetTemperature(v); };
        Func<double> readFallback = () => { readers++; return rotating.GetFanSpeed(); };
        var push = (Action<double>)type.GetMethod("BindWin5Temperature", flags)!.Invoke(backend, [rotating, writeFallback])!;
        var pull = (Func<double>)type.GetMethod("BindWin5Average", flags)!.Invoke(backend, [rotating, readFallback])!;
        push(43);
        var retired = historyField.GetValue(rotating);
        foreach (var value in new[] {52d, 65d, 99d})
        {
            var fresh = new FanProfile();
            historyField.SetValue(rotating, historyField.GetValue(fresh));
            push(value);
            Require(History(fresh).SequenceEqual(new[]{value}) && pull() == fresh.GetFanSpeed(),
                "new history or protected duty diverged");
        }
        Require(((System.Collections.Generic.IEnumerable<double>)retired!).Single() == 43 &&
            State(rotating, "tjLatch") is true, "retired history changed or trip missing");
        Require(setters == 0 && readers == 0, $"valid swaps fell back to HC: setters={setters}, readers={readers}");
        var oversized = new FanProfile([1,3,8,15,24,31,42,57,69,87,99], 6);
        for (int i = 0; i < 6; i++) oversized.SetTemperature(71);
        historyField.SetValue(rotating, historyField.GetValue(oversized));
        push(73);
        Require(pull() == 100 && setters == 1 && readers == 1, "oversized replacement bypassed HC");
        Require(pull() == 100 && readers == 2, "oversized fallback was not retained");
        historyField.SetValue(rotating, historyField.GetValue(new FanProfile()));
        push(60);
        Require(pull() == 100 && setters == 1 && readers == 2 && State(rotating, "tjLatch") is true,
            "healthy replacement did not recover YMCC with the active thermal latch");
    }
    setSample(derivedFan, 73);
    Require(ReferenceEquals(((Delegate)Get("fanTemperatureWriter")).Target, derivedFan), "derived writer bypassed HC");
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_REQUIRE_INGEST") == "1")
    {
        Require(win5Writer.Method.Module.Assembly == host, "Win5 writer still enters the HC setter");
        var invalid = new FanProfile([1,3,8,15,24,31,42,57,69,87,99], 6);
        Set("activeFanProfile", invalid);
        setSample(invalid, 53);
        Require(ReferenceEquals(((Delegate)Get("fanTemperatureWriter")).Target, invalid), "unsupported width replaced HC");
    }
    Set("activeFanProfile", mock.Submitted.FanProfile);
}
Require(!AppDomain.CurrentDomain.GetAssemblies().Any(a => a.GetName().Name == "HandheldCompanion"), "unexpected HC assembly");
Console.WriteLine(JsonConvert.SerializeObject(new {ok = true, checks, hardwareCalls = 0, legacyCalls = manager.Calls}));

if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_AVERAGE_COST") == "1")
{
    using var proc = Process.GetCurrentProcess();
    var fresh = Activator.CreateInstance(type, flags, null, [options], null)!;
    void Field(string key,object value) => type.GetField(key, flags)!.SetValue(fresh, value);
    Field("assembly", typeof(PowerProfile).Assembly);
    Field("device", new GPDWin5());
    var firstFan = new FanProfile { fanMode = FanMode.Software };
    Field("activeFanProfile", firstFan);
    var insert = type.GetMethod("SetFanProfileTemperature", flags)!.CreateDelegate<Action<object, float>>(fresh);
    var readSpeed = type.GetMethod("ReadFanProfileSpeed", flags)!.CreateDelegate<Func<object, double>>(fresh);
    var beforeCold = GC.GetAllocatedBytesForCurrentThread();
    var coldStart = Stopwatch.GetTimestamp();
    insert(firstFan, 52);
    double firstDuty = readSpeed(firstFan);
    insert(firstFan, 53);
    double nextDuty = readSpeed(firstFan);
    var coldUs = Stopwatch.GetElapsedTime(coldStart).TotalMicroseconds;
    var coldBytes = GC.GetAllocatedBytesForCurrentThread()-beforeCold;
    if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_REQUIRE_INGEST") == "1")
        Require(((Delegate)type.GetField("fanTemperatureWriter",flags)!.GetValue(fresh)!).Method.Module.Assembly==host,
            "timed binding did not select YMCC");
    Console.WriteLine(JsonConvert.SerializeObject(new {coldUs,coldBytes,firstDuty,nextDuty}));
    Field("device", null);
    ((IDisposable)fresh).Dispose();
    foreach (int width in new[]{0, 1, 2, 3, 4})
    {
        var measured = new FanProfile { fanMode = FanMode.Software };
        if (width > 0) measured.SetAggressivity(width);
        Set("activeFanProfile", measured);
        double RunSamples(int n)
        {
            double checksum = 0;
            lock (gate)
            {
                for (var i=0;i<n;i++)
                {
                    setSample(measured, 35.25f + i % 48);
                    checksum += speed(measured);
                }
            }
            return checksum;
        }
        RunSamples(32768);
        const int n = 262144;
        var cpuStart = proc.TotalProcessorTime;
        var start = Stopwatch.GetTimestamp();
        var allocated = GC.GetAllocatedBytesForCurrentThread();
        var sum = RunSamples(n);
        var bytes = GC.GetAllocatedBytesForCurrentThread() - allocated;
        var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        var cpu = (proc.TotalProcessorTime - cpuStart).TotalMilliseconds;
        Console.WriteLine(JsonConvert.SerializeObject(new {width,n,sum,bytes,ms,cpu}));
    }
}

if (Environment.GetEnvironmentVariable("YMCC_TEST_WIN5_TRIP_COST") == "1")
{
    var protectedProfile = mock.Submitted.FanProfile;
    var plain = new FanProfile { fanMode = FanMode.Software };
    plain.SetTemperature(60);
    var expected = plain.GetFanSpeed();
    using var process = Process.GetCurrentProcess();
    void Measure(int pair, bool held, int n)
    {
        var profile = held ? protectedProfile : plain;
        var sum = 0d;
        var before = process.TotalProcessorTime;
        var t = Stopwatch.GetTimestamp();
        var bytes = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < n; i++) sum += speed(profile);
        bytes = GC.GetAllocatedBytesForCurrentThread() - bytes;
        var ms = Stopwatch.GetElapsedTime(t).TotalMilliseconds;
        var cpu = (process.TotalProcessorTime - before).TotalMilliseconds;
        Require(sum == n * (held ? 100 : expected), "benchmark duty mismatch");
        if (pair >= 0)
            Console.WriteLine(JsonConvert.SerializeObject(new { pair, held, n, bytes, cpu, ms, sum }));
    }
    Measure(-1, false, 20000);
    Measure(-1, true, 20000);
    for (var pair = 0; pair < 8; pair++)
    {
        Measure(pair, pair % 2 == 0, 65536);
        Measure(pair, pair % 2 != 0, 65536);
    }
}

sealed class OtherProfile : PowerProfile {}
sealed class OtherFan : FanProfile {}
