using System.Reflection;
using System.IO.MemoryMappedFiles;
using System.Linq.Expressions;
using System.Text.Json;

internal static class FanPublicPowerControlCases
{
    private const BindingFlags Flags = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
    private static object? Field(object target, string name) => target.GetType().GetField(name, Flags)!.GetValue(target);
    private static void Set(object target, string name, object? value) => target.GetType().GetField(name, Flags)!.SetValue(target, value);
    private static void SetProp(object target, string name, object value) => target.GetType().GetProperty(name, Flags)!.SetValue(target, value);
    private static object? Call(object target, string name, params object?[] values)
    {
        var method = target.GetType().GetMethods(Flags).Single(item => item.Name == name && !item.IsGenericMethod && item.GetParameters().Length >= values.Length && item.GetParameters().Skip(values.Length).All(item => item.IsOptional));
        try { return method.Invoke(target, values.Concat(Enumerable.Repeat<object?>(Type.Missing, method.GetParameters().Length - values.Length)).ToArray()); }
        catch (TargetInvocationException error) when (error.InnerException is not null) { throw error.InnerException; }
    }
    private static Exception? Error(Action action) { try { action(); return null; } catch (Exception error) { return error; } }
    private static string Code(Exception? error) => error?.GetType().GetProperty("Code", Flags)?.GetValue(error)?.ToString() ?? error?.GetType().Name ?? "none";

    internal static void Run(Assembly host, Func<object> create, Action<string, bool, string> check, Action<object> scenario, string selection)
    {
        if (selection is "control-ledger-membership" or "control-all")
        {
            RunLedgerMembership(host, check, scenario);
            if (selection == "control-ledger-membership") return;
        }
        if (selection is "control-steady-handoff" or "control-all")
        {
            RunSteadyHandoff(host, create, check, scenario);
            if (selection == "control-steady-handoff") return;
        }
        if (selection == "control-sealed-lease-intake")
        {
            RunSealedLeaseIntake(host, check, scenario);
            return;
        }
        if (selection == "control-queued-request-revocation")
        {
            RunQueuedRequestRevocation(host, check, scenario);
            return;
        }
        var cases = new[] { "control-hints-and-duty", "control-stale-producer", "control-native-write-child", "control-foreign-child", "control-oem-return-and-msi-source" };
        if (selection != "control-all" && !cases.Contains(selection, StringComparer.Ordinal)) throw new ArgumentException("Unknown explicit control power case");
        foreach (var name in cases.Where(name => selection == "control-all" || name == selection))
        {
            var backend = create();
            var source = FanPublicPowerScopePort.Create(host, name.Contains("child", StringComparison.Ordinal) ? 2U : 3U);
            FanPublicPowerScopePort? child = null;
            FanPublicPowerScopePort? replacement = null;
            object? parent = null;
            IDisposable? request = null;
            var writes = 0;
            var ok = true;
            var target = new object();
            void C(string text, bool value) { ok &= value; check(name + ": " + text, value, ""); }
            IDisposable Bind(FanPublicPowerScopePort scope) => (IDisposable)Call(backend, "BindImportedPowerForRequest", scope, scope.Purpose)!;
            void Adopt(object? resumeParent = null) => Call(backend, "AdoptCurrentWritePowerForControl", resumeParent, false);
            void Duty() => Call(backend, "WriteFanProfileDuty", 100d, null);
            try
            {
                Set(backend, "device", target);
                Set(backend, "fanDutyWriterDevice", target);
                Set(backend, "fanDutyWriter", new Action<double>(duty => { if (duty != 100d) throw new InvalidOperationException("actual delegate received changed duty"); writes++; }));
                if (name.Contains("child", StringComparison.Ordinal))
                {
                    using (Bind(source))
                    {
                        C("FanResume is not adopted as continuous FanWrite", Call(backend, "AdoptCurrentWritePowerForControl", null, false) is false);
                    }
                    // The first independent rejected-purpose request returned.
                    // Create the explicit parent for this separate child scenario.
                    C("independent non-upgraded resume request returned", source.Disposals == 1 && source.HandlesClosed);
                    source = FanPublicPowerScopePort.Create(host, 2);
                    parent = Activator.CreateInstance(host.GetType("YeManFanHost.FanRemotePowerScope", true)!, Flags, null, new[] { (object)source, source.Purpose }, null)!;
                    child = source.WriteChild(name == "control-foreign-child");
                    request = Bind(child);
                    var accepted = Error(() => Adopt(parent));
                    request.Dispose(); request = null;
                    if (name == "control-foreign-child")
                    {
                        C("foreign request cannot be a Native resume write child", Code(accepted) == "FAN_PUBLIC_POWER_SUPERSEDED" && Field(backend, "controlPublicPower") is null);
                        C("rejected child never reaches scalar writer", Code(Error(Duty)) == "FAN_PUBLIC_POWER_SUPERSEDED" && writes == 0);
                    }
                    else
                    {
                        C("same request cohort accepts explicit Native-issued child", accepted is null && Field(backend, "controlPublicPower") is not null);
                        ((IDisposable)parent).Dispose(); parent = null;
                        C("child retains resume parent beyond caller return", source.Disposals == 0 && child.Disposals == 0);
                        Duty();
                        C("child reaches existing duty delegate", writes == 1 && child.CurrentCalls > 0);
                    }
                }
                else
                {
                    request = Bind(source); Adopt(); request.Dispose(); request = null;
                    C("control retains imported write grant after request", source.Disposals == 0 && Field(backend, "controlPublicPower") is not null);
                    var producer = Call(backend, "CaptureFanDispatchOwner")!;
                    if (name == "control-hints-and-duty")
                    {
                        var before = source.CurrentCalls;
                        var healthy = true;
                        for (var i = 0; i < 1000; i++)
                            healthy &= !(bool)backend.GetType().GetProperty("TemperatureWritesBlockedForSelfTest", Flags)!.GetValue(backend)! &&
                                Call(backend, "IsFanDispatchOwnerCurrent", producer, false) is true;
                        C("early hints do not call remote Current", healthy && source.CurrentCalls == before);
                        Duty();
                        C("actual duty leaf still rereads current authority", writes == 1 && source.CurrentCalls > before);
                        source.Revoke();
                        C("sticky revoke blocks the next duty action", Code(Error(Duty)) == "FAN_PUBLIC_POWER_SUPERSEDED" && writes == 1);
                        C("revoked hints remain blocked", backend.GetType().GetProperty("TemperatureWritesBlockedForSelfTest", Flags)!.GetValue(backend) is true);
                    }
                    else if (name == "control-stale-producer")
                    {
                        replacement = FanPublicPowerScopePort.Create(host);
                        using (Bind(replacement)) Adopt();
                        C("old producer never borrows replacement grant", Call(backend, "IsFanDispatchOwnerCurrent", producer, false) is false && source.Disposals == 1);
                        Duty(); C("new legitimate grant still controls", writes == 1);
                    }
                    else
                    {
                        source.Revoke();
                        SetProp(backend, "IsOpen", true);
                        C("MSI command predicate requires public current", Code(Error(() => Call(backend, "MsiCurveCommandStillCurrentForSelfTest", (long)Field(backend, "suspendGateEpoch")!))) == "FAN_PUBLIC_POWER_SUPERSEDED");
                        C("source scalar entry rejects before missing session access", Code(Error(() => Call(backend, "WritePinnedSourceDuty", 100d, null))) == "FAN_PUBLIC_POWER_SUPERSEDED");
                        var boundary = Activator.CreateInstance(host.GetType("YeManFanHost.RealHcBackend+SelfTestHcBoundary", true)!, true)!;
                        Call(backend, "InstallHcBoundaryForSelfTest", boundary);
                        var profile = Call(boundary, "BuildProfile", Array.Empty<double>(), false)!;
                        var release = Error(() => Call(backend, "ApplyPowerProfile", profile));
                        C("OEM callback return remains reachable after public cancel", release is null && Convert.ToInt32(boundary.GetType().GetProperty("CallbackInvocationCount")!.GetValue(boundary)) == 1);
                    }
                }
            }
            catch (Exception error) { ok = false; check(name + ": original scenario completed", false, error.ToString()); }
            finally
            {
                request?.Dispose();
                SetProp(backend, "IsOpen", false);
                Set(backend, "device", null);
                Call(backend, "ReleaseRetiredControlPublicPower");
                if (parent is IDisposable held) held.Dispose();
                C("declared no SDK resources releases local child and parent", source.Disposals == 1 && source.HandlesClosed && (child is null || child.Disposals == 1 && child.HandlesClosed));
                if (replacement is not null) C("replacement control import returned by owner", replacement.Disposals == 1 && replacement.HandlesClosed);
                C("no hint or disposal synthesizes remote ACK", source.Settlements == 0 && (child?.Settlements ?? 0) == 0);
                Call(backend, "Dispose");
                source.Dispose(); child?.Dispose(); replacement?.Dispose();
            }
            scenario(new { name, ok, writes, actualDutyDelegate = true, NativeAuthorityAndProcessAndSdkArePorts = true, physicalWrites = 0 });
            if (!ok) return;
        }
    }

    private sealed class SampleDevice
    {
        public bool IsOpen => true;
        public int Writes;
        public double Duty;
        public void SetFanDuty(double value) { Writes++; Duty = value; }
    }

    private sealed class SampleProfile
    {
        private double temperature;
        public int Samples, Evaluations;
        public void SetTemperature(double value) { Samples++; temperature = value; }
        public double GetFanSpeed() { Evaluations++; return temperature; }
    }

    private static void RunSteadyHandoff(Assembly host, Func<object> create, Action<string, bool, string> check, Action<object> scenario)
    {
        const string name = "control-steady-handoff";
        var ok = true;
        void C(string reason, bool value) { ok &= value; check(name + ": " + reason, value, ""); }
        using var backend = (IDisposable)create();
        using var monitor = (IDisposable)Activator.CreateInstance(host.GetType("YeManFanHost.HWiNFOTemperatureMonitor", true)!, true)!;
        using var resume = FanPublicPowerScopePort.Create(host, 2);
        using var first = resume.WriteChild();
        using var second = resume.WriteChild(true, 231);
        using var third = resume.WriteChild(true, 331);
        var device = new SampleDevice();
        var route = backend.GetType().GetMethod("ResolveRouteForSelfTest", Flags)!.Invoke(null, ["HandheldCompanion.Devices.GPDWin5"]);
        var mapping = @"Local\YMCC-Fan-Control-" + Guid.NewGuid().ToString("N");
        using var map = MemoryMappedFile.CreateNew(mapping, 1024);
        using var writer = map.CreateViewAccessor();
        writer.Write(0, 0x53695748U); writer.Write(4, 2U); writer.Write(8, 1U);
        writer.Write(20, 48U); writer.Write(24, 392U); writer.Write(32, 64U);
        writer.Write(36, 316U); writer.Write(40, 2U); writer.Write(44, 3000U);
        var label = System.Text.Encoding.ASCII.GetBytes("CPU Package");
        writer.WriteArray(76, label, 0, label.Length);
        writer.Write(348, 61d);
        void Poll()
        {
            writer.Write(12, (ulong)DateTimeOffset.UtcNow.ToUnixTimeSeconds());
            Call(monitor, "Poll", (object?)null);
        }
        IDisposable Bind(FanPublicPowerScopePort port) => (IDisposable)Call(backend, "BindImportedPowerForRequest", port, port.Purpose)!;
        void Adopt() => C("adopt current write grant", Call(backend, "AdoptCurrentWritePowerForControl", null, false) is true);
        bool swap = false;
        bool crossWake = false;
        bool finishWake = false;
        long Epoch() => (long)Field(backend, "suspendGateEpoch")!;
        bool Resume(long epoch) => Call(backend, "TryAllowWritesAfterResume", epoch) is true;
        int changed = 0;
        var names = (string[])monitor.GetType().GetField("SharedMemoryNames",
            BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var originalNames = names.ToArray();
        try
        {
            // A missing sample must never fall through to a machine-wide mapping.
            Array.Fill(names, mapping);
            Call(backend, "InstallSelfTestRouteSessionForSelfTest", device, route, true);
            Set(backend, "activeCurveDuties", new double[11]);
            var profile = new SampleProfile();
            Set(backend, "activeFanProfile", profile);
            Set(backend, "cpuTemperatureMonitor", monitor);
            Set(monitor, "lastMappingName", mapping);
            Set(monitor, "healthySampleReceived", (Action)(() =>
            {
                if (finishWake)
                {
                    finishWake = false;
                    C("release while first reading is pending", Resume(Epoch()));
                }
                Call(backend, "OnTemperatureMonitorSampled", monitor);
                if (crossWake)
                {
                    crossWake = false;
                    Call(backend, "BlockWritesForSuspend");
                    C("wake after read accepted", Resume(Epoch()));
                }
                if (!swap) return;
                swap = false;
                using (Bind(third)) Adopt();
            }));
            Set(monitor, "sampleReceived", (Action<float?>)(v => { changed++; Call(backend, "OnTemperatureMonitorChanged", monitor, v); }));
            using (Bind(resume))
            {
                C("resume authority alone cannot take control", Call(backend, "AdoptCurrentWritePowerForControl", null, false) is false);
                Poll();
                C("early sample waits for the write child", device.Writes == 0 && changed == 0 && Field(monitor, "lastPublishedTemperature") is null);
                var context = backend.GetType().GetProperty("SharedPowerContext", Flags)!.GetValue(backend)!;
                var parent = context.GetType().GetProperty("Borrowed", Flags)!.GetValue(context)!;
                using (Bind(first))
                {
                    C("matching write child admitted", Call(backend, "AdoptCurrentWritePowerForControl", parent, false) is true);
                    Poll(); Adopt(); Poll();
                }
                C("same authority and stable temperature write once", device.Writes == 1 && device.Duty == 61 && changed == 1);
            }
            var prior = Call(backend, "MonitorTargetForRead");
            first.Revoke();
            Poll();
            C("revoked grant cannot refresh or write", prior is not null && Call(backend, "MonitorTargetForRead") is null && device.Writes == 1);
            using (Bind(second)) Adopt();
            C("no inline write or stale receipt", first.HandlesClosed && device.Writes == 1 && Call(backend, "MonitorTargetForRead") is null);
            int before = second.CurrentCalls;
            Poll();
            C("replacement confirms twice and receives one fresh target", second.CurrentCalls == before + 2 &&
                device.Writes == 2 && Call(backend, "MonitorTargetForRead") is { } target && !ReferenceEquals(prior, target));
            before = second.CurrentCalls;
            for (var i = 0; i < 120; i++) Poll();
            C("stable polls avoid further remote checks and writes", changed == 2 && device.Writes == 2 && second.CurrentCalls == before);
            swap = true;
            Poll(); Poll();
            C("handoff after healthy callback delivers once under new authority", second.HandlesClosed &&
                second.CurrentCalls == before && device.Writes == 3 && changed == 3 && Call(backend, "MonitorTargetForRead") is not null);
            var oldEpoch = Epoch();
            var writes = device.Writes;
            before = third.CurrentCalls;
            Call(backend, "BlockWritesForSuspend");
            Poll();
            C("old wake cannot release a later sleep", !Resume(oldEpoch));
            Poll();
            C("suspend leaves no live target or writes", device.Writes == writes && third.CurrentCalls == before &&
                Call(backend, "MonitorTargetForRead") is null);
            C("current wake accepted without inline write", Resume(Epoch()) && device.Writes == writes);
            Poll();
            C("same profile and same temperature still refresh once after wake", device.Writes == writes + 1 &&
                device.Duty == 61 && third.CurrentCalls == before + 2 && Call(backend, "MonitorTargetForRead") is not null);
            writes = device.Writes;
            before = third.CurrentCalls;
            C("duplicate wake remains accepted", Resume(Epoch()));
            for (var i = 0; i < 120; i++) Poll();
            C("stable wake does not repeat checks or writes", device.Writes == writes && third.CurrentCalls == before);
            writer.Write(348, 79d);
            crossWake = true;
            Poll();
            C("sample acquired before sleep cannot cross into the new wake", !crossWake && device.Writes == writes &&
                third.CurrentCalls == before && Field(monitor, "lastPublishedTemperature") is 61f);
            writer.Write(348, 83d);
            Poll(); Poll();
            C("new reading wins over stale sample exactly once", device.Writes == writes + 1 && device.Duty == 83 &&
                third.CurrentCalls == before + 2 && Field(monitor, "lastPublishedTemperature") is 83f);
            foreach (var edge in new[] { 1, 2 })
            {
                var samples = profile.Samples;
                var evaluations = profile.Evaluations;
                var calls = 0;
                writes = device.Writes;
                third.BeforeCurrent = () =>
                {
                    if (++calls == edge) Call(backend, "BlockWritesForSuspend");
                };
                writer.Write(348, 72d + edge);
                try { Poll(); }
                finally { third.BeforeCurrent = null; }
                C($"suspend during Current {edge} stops the stale duty", calls == edge && device.Writes == writes &&
                    Call(backend, "MonitorTargetForRead") is null);
                if (edge == 1)
                    C("suspend during admission leaves history and protection untouched",
                        profile.Samples == samples && profile.Evaluations == evaluations);
                Poll();
                C($"held gate after Current {edge} stays quiet", device.Writes == writes);
                C($"valid wake after Current {edge}", Resume(Epoch()));
                writer.Write(348, 64d + edge);
                Poll(); Poll();
                C($"fresh reading after Current {edge} delivered once", device.Writes == writes + 1 &&
                    device.Duty == 64 + edge && Call(backend, "MonitorTargetForRead") is not null);
            }
            writes = device.Writes;
            before = third.CurrentCalls;
            Call(backend, "BlockWritesForSuspend");
            // Pause resume between retiring old samples and admitting writes.
            Call(monitor, "RetirePendingSample", Epoch());
            writer.Write(348, 77d);
            finishWake = true;
            Poll();
            C("reading begun inside release cannot reach the curve", !finishWake &&
                device.Writes == writes && third.CurrentCalls == before &&
                Field(monitor, "lastPublishedTemperature") is 66f);
            writer.Write(348, 69d);
            Poll(); Poll();
            C("first post-release reading wins once", device.Writes == writes + 1 &&
                device.Duty == 69 && third.CurrentCalls == before + 2);
            var completed = Epoch();
            Call(backend, "BlockWritesForSuspend");
            Call(monitor, "RetirePendingSample", Epoch());
            Call(monitor, "CompleteSampleRelease", completed);
            C("stale completion cannot admit a pending generation",
                !Resume(completed) && Resume(Epoch()));
            Poll();
            C("latest wake reasserts current duty", device.Writes == writes + 2 && device.Duty == 69);
            Call(monitor, "RetirePendingSample", completed);
            Call(monitor, "CompleteSampleRelease", completed);
            Poll();
            C("late retirement cannot replay duty", device.Writes == writes + 2);
            writer.Write(348, 70d);
            Poll();
            C("late retirement cannot strand the new generation", device.Writes == writes + 3 && device.Duty == 70);
            writes = device.Writes;
            Call(backend, "BlockWritesForSuspend");
            var other = System.Text.Encoding.ASCII.GetBytes("GPU Package");
            writer.WriteArray(76, other, 0, other.Length);
            writer.WriteArray(392, label, 0, label.Length);
            writer.Write(348, 38d);
            writer.Write(664, 86d);
            C("resume after label reorder", Resume(Epoch()));
            Poll();
            C("same layout wake reads relocated CPU, not old GPU slot",
                device.Writes == writes + 1 && device.Duty == 86);
            var cache = Field(monitor, "labelCacheTemperatureIndices");
            writer.Write(348, 39d);
            Poll();
            C("steady wake reuses classification and ignores unrelated changes",
                ReferenceEquals(cache, Field(monitor, "labelCacheTemperatureIndices")) && device.Writes == writes + 1);
            writer.WriteArray(76, label, 0, label.Length);
            writer.WriteArray(392, other, 0, other.Length);
            writer.Write(348, 91d);
            writer.Write(664, 41d);
            Poll();
            C("running producer can relocate CPU without a wake",
                device.Writes == writes + 2 && device.Duty == 91);
            var relocated = Field(monitor, "labelCacheTemperatureIndices");
            writer.Write(664, 42d);
            Poll();
            C("relocated CPU stays cached and ignores GPU",
                !ReferenceEquals(cache, relocated) && ReferenceEquals(relocated, Field(monitor, "labelCacheTemperatureIndices")) &&
                device.Writes == writes + 2);
            writer.Write(348, double.NaN);
            writer.WriteArray(392, label, 0, label.Length);
            writer.Write(664, 88d);
            Poll();
            C("invalid CPU with unchanged label finds a newly available CPU slot",
                device.Writes == writes + 3 && device.Duty == 88);
            writes = device.Writes;
            writer.Write(664, 0d);
            Poll();
            C("all invalid temperatures cannot write a duty", device.Writes == writes);
            writer.Write(348, 81d);
            Poll();
            C("original CPU slot can recover without a wake", device.Writes == writes + 1 && device.Duty == 81);
            writes = device.Writes;
            Call(backend, "BlockWritesForClose");
            writer.Write(348, 84d);
            C("late resume cannot reopen Close", !Resume(Epoch()));
            Poll();
            C("closed monitor does not restore control", device.Writes == writes && Call(backend, "MonitorTargetForRead") is null);
            C("no hidden poll errors", Field(monitor, "pollErrorCount") is 0L);
        }
        finally
        {
            originalNames.CopyTo(names, 0);
            Set(backend, "cpuTemperatureMonitor", null);
            Set(backend, "activeFanProfile", null);
            Set(backend, "activeCurveDuties", null);
            Set(backend, "device", null);
            Set(backend, "sessionDeviceReference", null);
            SetProp(backend, "IsOpen", false);
            Set(backend, "openAttempted", false);
            Call(backend, "ReleaseRetiredControlPublicPower");
        }
        C("all local scopes returned without synthetic settlement", resume.HandlesClosed && first.HandlesClosed && second.HandlesClosed && third.HandlesClosed &&
            resume.Settlements + first.Settlements + second.Settlements + third.Settlements == 0);
        scenario(new { name, ok, changed, device.Writes, physicalWrites = 0, actualPoll = true });
    }

    private static void RunLedgerMembership(Assembly host, Action<string, bool, string> check, Action<object> scenario)
    {
        const string name = "control-ledger-membership";
        Type T(string n) => host.GetType("YeManFanHost." + n, true)!;
        Type R(string n) => host.GetType("YeManCC.SharedSleepPower." + n, true)!;
        var options = T("HostOptions").GetMethod("Parse", Flags)!.Invoke(null,
            [new[] { "--mock-handshake", "--mock-zero-hardware-evidence" }]);
        using var engine = (IDisposable)Activator.CreateInstance(T("FanHostEngine"), Flags, null, [options, null], null)!;
        var intakeGate = Field(engine, "remoteIntakeGate")!;
        var sends = new List<ulong>();
        var ok = true;
        void C(string reason, bool pass) { ok &= pass; check(name + ": " + reason, pass, ""); }
        void Drain() => Call(engine, "DrainRemotePowerReturns");
        object? Resolve(object child) => Call(engine, "ResolveAuthenticatedResumeParent", child);
        void Key(FanPublicPowerScopePort port, string key, string half, ulong value)
        {
            var part = Field(port.Binding, key)!;
            Set(part, half, value);
            Set(port.Binding, key, part);
        }
        Action? onSend = null;
        Action<object> observe = receipt =>
        {
            C("settlement outside intake lock", !Monitor.IsEntered(intakeGate));
            sends.Add((ulong)Field(Field(receipt, "Scope")!, "Low")!);
            var hook = onSend;
            onSend = null;
            hook?.Invoke();
        };
        var input = Expression.Parameter(R("RemotePowerSettlementV1"));
        var delivery = R("RemoteSettlementDelivery");
        var sender = Expression.Lambda(typeof(Func<,>).MakeGenericType(input.Type, delivery),
            Expression.Block(Expression.Invoke(Expression.Constant(observe), Expression.Convert(input, typeof(object))),
                Expression.Constant(Enum.Parse(delivery, "Unknown"), delivery)), input).Compile();
        object Register(FanPublicPowerScopePort port, bool hold = true)
        {
            port.AllowSettlement = true;
            var offer = Activator.CreateInstance(R("RemotePowerOfferV1"), "fixture", port.Binding)!;
            lock (intakeGate)
            {
                var scope = Field(Call(engine, "RegisterImportedPower", offer, port, sender)!, "Scope")!;
                if (hold) Call(scope, "OweLease", "held");
                return scope;
            }
        }
        using var first = FanPublicPowerScopePort.Create(host, 2);
        using var child = first.WriteChild();
        using var newer = FanPublicPowerScopePort.Create(host, 2);
        Key(newer, "Scope", "Low", 41);
        Drain();
        var write = Register(child);
        Drain();
        C("initial independent request has no parent", Resolve(write) is null && sends.Count == 0);
        var parent = Register(first);
        C("new parent replaces prior miss", ReferenceEquals(Resolve(write), parent));
        int beforeParent = first.CurrentCalls, beforeChild = child.CurrentCalls;
        for (int i = 0; i < 16; i++) { C("current parent matches", ReferenceEquals(Resolve(write), parent)); Drain(); }
        C("every match reconfirms both ports", first.CurrentCalls == beforeParent + 16 && child.CurrentCalls == beforeChild + 16);
        var next = Register(newer);
        C("latest matching parent wins", ReferenceEquals(Resolve(write), next));
        newer.Revoke();
        C("revoked newest no longer qualifies", ReferenceEquals(Resolve(write), parent));
        Call(next, "ReturnLease", "held");
        Call(parent, "ReturnLease", "held");
        C("only finalized matches reject instead of becoming manual", Code(Error(() => Resolve(write))) == "FAN_PUBLIC_POWER_SUPERSEDED");
        C("finalized matching entries delivered once", sends.SequenceEqual(new ulong[] { 41, 31 }));
        using var other = FanPublicPowerScopePort.Create(host, 2);
        Key(other, "Scope", "Low", 51);
        Key(other, "Request", "High", 1);
        using var otherChild = other.WriteChild(scopeLow: 151);
        var otherParent = Register(other);
        var otherWrite = Register(otherChild);
        C("request high half selects the new cohort", ReferenceEquals(Resolve(otherWrite), otherParent));
        C("previous cohort still denied", Code(Error(() => Resolve(write))) == "FAN_PUBLIC_POWER_SUPERSEDED");
        C("child holds parent through send", Call(otherWrite, "TryRetainResumeParent", otherParent) is true);
        Call(otherParent, "ReturnLease", "held");
        Drain();
        C("live child prevents premature return", sends.Count == 2 && !other.HandlesClosed);
        using var late = first.WriteChild(true, 251);
        onSend = () =>
        {
            Register(late, hold: false);
            Drain();
            C("reentrant drain leaves current send in ownership", sends.Count == 3 && !other.HandlesClosed);
        };
        Call(otherWrite, "ReturnLease", "held");
        Call(write, "ReturnLease", "held");
        Drain(); Drain();
        C("child before parent, reentrant arrival settled, no replay", sends.SequenceEqual(new ulong[] { 41, 31, 151, 51, 251, 131 }));
        C("all local imports returned", new[] { first, newer, child, other, otherChild, late }
            .All(port => port.HandlesClosed && port.Disposals == 1 && port.Settlements == 1));
        scenario(new { name, ok, sends, hardwareCalls = 0, realHostLedger = true, nativeFacts = "port" });
    }

    private static void RunSealedLeaseIntake(Assembly host, Action<string, bool, string> check, Action<object> scenario)
    {
        Type T(string name) => host.GetType("YeManFanHost." + name, true)!;
        Type R(string name) => host.GetType("YeManCC.SharedSleepPower." + name, true)!;
        var options = T("HostOptions").GetMethod("Parse", Flags)!.Invoke(null,
            new object[] { new[] { "--mock-handshake", "--mock-zero-hardware-evidence" } })!;
        var engine = Activator.CreateInstance(T("FanHostEngine"), Flags, null, new object?[] { options, null }, null)!;
        using var source = FanPublicPowerScopePort.Create(host);
        var bound = source.Binding;
        var provider = bound.GetType().GetField("Provider")!.GetValue(bound);
        object Offer(string pipe) => Activator.CreateInstance(R("RemotePowerOfferV1"), pipe, bound)!;
        var offer = Offer("fixture");
        IDisposable Enter(object value) => (IDisposable)Call(engine, "EnterAuthenticatedPower", value, provider, "fixture", source.Purpose)!;
        bool Marked(Exception? e)
        {
            var details = e?.GetType().GetProperty("Details", Flags)?.GetValue(e);
            return Code(e) == "FAN_PUBLIC_POWER_SUPERSEDED" &&
                details?.GetType().GetProperty("offerFinalized")?.GetValue(details) is true;
        }
        var sends = 0;
        Exception? inflight = null, mismatch = null;
        Action duringSend = () =>
        {
            sends++;
            inflight = Error(() => { using var request = Enter(offer); });
            mismatch = Error(() => { using var request = Enter(Offer("mismatch")); });
        };
        var invoke = Expression.Parameter(R("RemotePowerSettlementV1"));
        var delivery = R("RemoteSettlementDelivery");
        var sender = Expression.Lambda(typeof(Func<,>).MakeGenericType(invoke.Type, delivery),
            Expression.Block(Expression.Invoke(Expression.Constant(duringSend)), Expression.Constant(Enum.Parse(delivery, "Unknown"), delivery)), invoke).Compile();
        var entry = Call(engine, "RegisterImportedPower", offer, source, sender)!;
        var scope = Field(entry, "Scope")!;
        using (Enter(offer))
        {
            Call(scope, "OweLease", "old-lease");
            check("sealed lease: live exact offer enters without preparing a return", sends == 0, "");
        }
        source.Revoke();
        var revoked = Error(() => { using var request = Enter(offer); });
        check("sealed lease: ordinary revoked offer has no finalization marker", Code(revoked) == "FAN_PUBLIC_POWER_SUPERSEDED" && !Marked(revoked), "");
        source.AllowSettlement = true;
        Call(scope, "ReturnLease", "old-lease");
        check("sealed lease: exact offer is marked before the return exchange completes", sends == 1 && Marked(inflight), Code(inflight));
        check("sealed lease: mismatched offer is never marked", Code(mismatch) == "FAN_PUBLIC_POWER_SUPERSEDED" && !Marked(mismatch), "");
        var terminal = Error(() => { using var request = Enter(offer); });
        Call(engine, "DrainRemotePowerReturns");
        check("sealed lease: unknown delivery remains terminal with no repeated settlement", Marked(terminal) && sends == 1 && source.Disposals == 1 && source.HandlesClosed, Code(terminal));
        scenario(new { name = "control-sealed-lease-intake", sends, hardwareCalls = 0, actualHostIntake = true, delivery = "Unknown" });
    }

    private static void RunQueuedRequestRevocation(Assembly host, Action<string, bool, string> check, Action<object> scenario)
    {
        Type T(string name) => host.GetType("YeManFanHost." + name, true)!;
        foreach (var enable in new[] { false, true })
        {
            var name = enable ? "control-queued-enable" : "control-queued-acquire";
            var options = T("HostOptions").GetMethod("Parse", Flags)!.Invoke(null,
                new object[] { new[] { "--mock-handshake", "--mock-zero-hardware-evidence" } })!;
            var engine = Activator.CreateInstance(T("FanHostEngine"), Flags, null, new object?[] { options, null }, null)!;
            var gate = Field(engine, "gate")!;
            var state = Field(engine, "state")!;
            object? State(string property) => state.GetType().GetProperty(property, Flags)!.GetValue(state);
            IDisposable Bind(FanPublicPowerScopePort port) => (IDisposable)Call(engine, "BindImportedPowerForRequest", port, port.Purpose)!;
            var ok = true;
            void C(string text, bool value, string detail = "") { ok &= value; check(name + ": " + text, value, detail); }
            using var old = FanPublicPowerScopePort.Create(host);
            using var fresh = FanPublicPowerScopePort.Create(host);
            using var imported = new ManualResetEventSlim();
            Exception? retired = null;
            Thread? worker = null;
            try
            {
                object? initialLease = null;
                JsonElement body = default;
                if (enable)
                {
                    using var seed = FanPublicPowerScopePort.Create(host);
                    using var seedRequest = Bind(seed);
                    initialLease = Call(engine, "AcquireControl")!;
                    var leaseId = initialLease.GetType().GetProperty("LeaseId", Flags)!.GetValue(initialLease);
                    var nodes = new[] { 0, 30, 60, 90 }.Select(tempC => new { tempC, dutyPercent = tempC });
                    body = JsonSerializer.SerializeToElement(new { leaseId, nodes });
                }
                void Execute() { if (enable) Call(engine, "Enable", body); else Call(engine, "AcquireControl"); }
                lock (gate)
                {
                    worker = new Thread(() => retired = Error(() =>
                    {
                        using var oldRequest = Bind(old);
                        imported.Set();
                        Execute();
                    })) { IsBackground = true };
                    worker.Start();
                    C("imported original request is waiting inside engine call", imported.Wait(2000) &&
                        SpinWait.SpinUntil(() => (worker.ThreadState & ThreadState.WaitSleepJoin) != 0, 2000));
                    old.Revoke();
                }
                if (!worker.Join(2000)) throw new TimeoutException("Host control request did not return");
                C("rejects retired request at commit boundary", Code(retired) == "FAN_PUBLIC_POWER_SUPERSEDED", Code(retired));
                C("old request leaves lease and curve state unchanged", ReferenceEquals(State("Lease"), initialLease) &&
                    State("HardwareWritesEnabled") is false);
                using (Bind(fresh))
                {
                    var current = Error(Execute);
                    C("new request with its own current grant succeeds", current is null &&
                        (enable ? State("HardwareWritesEnabled") is true : State("Lease") is not null), Code(current));
                }
                C("old request returns only its own import", old.Disposals == 1 && old.HandlesClosed && old.Settlements == 0);
            }
            catch (Exception error) { C("original engine scenario completed", false, error.ToString()); }
            finally { if (worker is null || !worker.IsAlive) Call(engine, "Dispose"); }
            scenario(new { name, ok, actualEngine = true, physicalWrites = 0 });
        }
    }
}
