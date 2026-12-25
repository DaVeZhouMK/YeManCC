using System.IO;
using System.Collections;
using System.Reflection;
using System.Threading;
using YeManFanBackend.Capabilities;
using YeManFanHost;

// Inject only System.Management-shaped objects. Catalog ownership, packed EC
// arguments, return debt and retirement execute the original production code.
internal static class PinnedBankedWmiChecks
{
    private const string Token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    private static readonly AsyncLocal<World?> Active = new();
    private static World Current => Active.Value ?? throw new InvalidOperationException("No banked WMI fixture world");
    private static IEnumerable<PinnedFanDescriptor> Sources => new[] {
        "HandheldCompanion.Devices.OneXPlayerX2", "HandheldCompanion.Devices.OneXPlayer3"
    }.Select(name => FanCapabilityCatalog.FindPinnedFanSource(name)
        ?? throw new InvalidOperationException("Registered banked source missing: " + name));

    internal static IReadOnlyList<(string Name, Action Run)> Cases(Action<bool,string> check, string directory) =>
        new (string,Action)[] {
            ("banked-dormant-endpoint-schema-packing", () => DormantAndPacking(check)),
            ("banked-apex-air-field-read-replies", () => ApexAirFieldReads(check)),
            ("banked-derived-dispose-return-debt", () => DerivedDisposeDebt(check)),
            ("banked-ambiguous-endpoint-cleanup", () => AmbiguousCleanup(check)),
            ("banked-enumerator-dispose-debt", () => EnumeratorDebt(check)),
            ("banked-pending-invoke-stop-generation", () => PendingInvoke(check)),
            ("banked-host-curve-and-close", () => HostCurve(check,directory))
        };

    internal sealed record Call(string Method, uint Input, FakeRow Row);
    internal sealed class World : IDisposable
    {
        private readonly World? previous = Active.Value;
        private readonly object gate = new();
        private readonly List<FakeResource> resources = new();
        private readonly List<Call> calls = new();
        private readonly Dictionary<ushort,byte> values = new() { [0x044A]=0, [0x044B]=0, [0x0470]=50 };
        internal int RowCount = 1, EnumeratorFailures, Searchers;
        internal bool MissingInvoke;
        internal string? EndpointPath = "fixture:SuRwECRegInterface.InstanceName=onex_0";
        internal string? Namespace, Query;
        internal TimeSpan? Timeout;
        internal Action<Call>? BeforeInvoke;
        internal Func<ushort,string>? ReadReply;
        internal World() => Active.Value = this;
        internal FakeResource[] Resources { get { lock(gate) return resources.ToArray(); } }
        internal Call[] Calls { get { lock(gate) return calls.ToArray(); } }
        internal Call[] Writes => Calls.Where(call => call.Method == "WriteECReg").ToArray();
        internal FakeRow Row => Resources.OfType<FakeRow>().Single();
        internal void Track(FakeResource value) { lock(gate) resources.Add(value); }
        internal void Record(Call call) { lock(gate) calls.Add(call); }
        internal byte Read(ushort register) { lock(gate) return values[register]; }
        internal void Write(ushort register, byte value) { lock(gate) values[register]=value; }
        internal PinnedWmiFanTransport Transport() => new(new ReflectionFanWmiMethod(typeof(FakeSearcher)));
        internal PinnedSourceFanSession Own(PinnedFanDescriptor source, PinnedWmiFanTransport transport) =>
            FanCapabilityCatalog.AcquirePinnedFanSource(source,Token,() => true,() => transport);
        internal void ClearFaults()
        {
            BeforeInvoke=null;
            foreach(var resource in Resources) resource.FailuresRemaining=0;
        }
        internal void CheckClosed(Action<bool,string> check,string name)
        {
            var owned=Resources;
            check(owned.Length>0 && owned.All(resource => resource.Closed && resource.PublicCloses==1 && resource.InterfaceDisposals==0),
                "banked:"+name+"-all-exact-public-resource-releases");
        }
        public void Dispose() => Active.Value=previous;
    }
    // Mirrors Component's nonvirtual IDisposable map. Calling the interface
    // cannot reach the hidden public WMI release and must fail these assertions.
    public abstract class FakeResource : IDisposable
    {
        private protected readonly World World;
        internal bool Closed;
        internal int PublicAttempts, PublicCloses, InterfaceDisposals, FailuresRemaining;
        private protected FakeResource(World world) { World=world;world.Track(this); }
        public void Dispose() => InterfaceDisposals++;
        protected void Release()
        {
            PublicAttempts++;
            if(FailuresRemaining>0) { FailuresRemaining--;throw new IOException("injected banked public Dispose failure"); }
            if(Closed) throw new IOException("duplicate banked resource release");
            Closed=true;PublicCloses++;
        }
    }
    public sealed class FakeOptions
    {
        private readonly World world;
        private TimeSpan timeout;
        internal FakeOptions(World world) => this.world=world;
        public TimeSpan Timeout { get => timeout; set { timeout=value;world.Timeout=value; } }
    }
    public sealed class FakeSearcher : FakeResource
    {
        public FakeSearcher(string scope,string query) : base(Current)
        { World.Searchers++;World.Namespace=scope;World.Query=query;Options=new FakeOptions(World); }
        public FakeOptions Options { get; }
        public FakeCollection Get() => new(World);
        public new void Dispose() => Release();
    }
    public sealed class FakeCollection : FakeResource, IEnumerable
    {
        private readonly object[] rows;
        internal FakeCollection(World world) : base(world) => rows=Enumerable.Range(0,world.RowCount)
            .Select(_ => world.MissingInvoke ? (object)new NoInvokeRow(world) : new FakeRow(world)).ToArray();
        public IEnumerator GetEnumerator() => new FakeEnumerator(World,rows);
        public new void Dispose() => Release();
    }
    public sealed class FakeEnumerator : FakeResource, IEnumerator
    {
        private readonly object[] rows;
        private int index=-1;
        internal FakeEnumerator(World world,object[] rows) : base(world)
        { this.rows=rows;FailuresRemaining=world.EnumeratorFailures; }
        public object Current => rows[index];
        public bool MoveNext() => ++index<rows.Length;
        public void Reset() => throw new NotSupportedException();
        public new void Dispose() => Release();
    }
    public sealed class FakePath
    {
        public string? Path { get; }
        internal FakePath(string? path) => Path=path;
    }
    public sealed class NoInvokeRow : FakeResource
    {
        internal NoInvokeRow(World world) : base(world) { }
        public FakePath Path => new(World.EndpointPath);
        public new void Dispose() => Release();
    }
    public sealed class FakeRow : FakeResource
    {
        internal FakeRow(World world) : base(world) { }
        public FakePath Path => new(World.EndpointPath);
        public object InvokeMethod(string method,object[] arguments)
        {
            if(Closed || arguments.Length!=2 || arguments[0] is not uint input)
                throw new IOException("banked invocation schema changed");
            var call=new Call(method,input,this);World.Record(call);World.BeforeInvoke?.Invoke(call);
            var register=checked((ushort)(((input&0xff)<<8)|((input>>8)&0xff)));
            if(method=="ReadECReg") arguments[1]=World.ReadReply?.Invoke(register) ?? ("00,"+World.Read(register).ToString("X2"));
            else if(method=="WriteECReg")
            { World.Write(register,checked((byte)(input>>16)));arguments[1]="00"; }
            else throw new IOException("unexpected banked WMI method");
            return null!;
        }
        public new void Dispose() => Release();
    }
    private static object? Retained(ReflectionFanWmiMethod method,string field) => typeof(ReflectionFanWmiMethod)
        .GetField(field,BindingFlags.Instance|BindingFlags.NonPublic)?.GetValue(method);
    private static void Reject(Action action,Action<bool,string> check,string name)
    {
        bool rejected=false;
        try { action(); }
        catch(Exception error) when(error is IOException or InvalidOperationException or FanApiException) { rejected=true; }
        check(rejected,"banked:"+name);
    }
    private static void DenySuccessor(World world,PinnedFanDescriptor source,Action<bool,string> check,string name) =>
        Reject(() => { using var unexpected=world.Own(source,world.Transport());unexpected.Open(); },check,name);
    private static void Cleanup(World world,PinnedSourceFanSession owner)
    {
        world.ClearFaults();
        if(!owner.TryStop()) throw new InvalidOperationException("banked fixture owner cleanup failed: "+owner.LastFailure);
    }
    private static void ApexAirFieldReads(Action<bool,string> check)
    {
        using var world=new World();
        world.ReadReply=register => register switch {
            0x044A => "0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00",
            0x044B => "0x00,0x25,0x00,0x00,0x00,0x00,0x00,0x00",
            _ => throw new IOException("Unexpected AIR field register")
        };
        using(var transport=world.Transport())
        {
            transport.Initialize();
            check(transport.ReadByte(0x044A)==0 && transport.ReadByte(0x044B)==37,"banked:air-field-values");
            check(world.Calls.All(call => call.Method=="ReadECReg") &&
                world.Calls.Select(call => call.Input).SequenceEqual(new uint[]{0x4A04,0x4B04}),"banked:air-field-read-only-packed-inputs");
        }
        world.CheckClosed(check,"air-field-reads");
    }
    private static void DormantAndPacking(Action<bool,string> check)
    {
        foreach(var source in Sources)
        {
            using(var world=new World())
            {
                var method=new ReflectionFanWmiMethod(typeof(FakeSearcher));
                var transport=new PinnedWmiFanTransport(method);var owner=world.Own(source,transport);
                try
                {
                    check(source.Transport==PinnedFanTransportKind.WmiBankedEc && source.Maximum==184 &&
                        world.Searchers==0 && !transport.IsReady,"banked:dormant-registered-184-"+source.DeviceId);
                    Reject(() => transport.ReadByte(0x044A),check,"read-before-open-"+source.DeviceId);
                    owner.Open();
                    check(world.Searchers==1 && world.Namespace=="root\\WMI" && world.Query=="SELECT * FROM SuRwECRegInterface" &&
                        world.Timeout==TimeSpan.FromSeconds(3) && method.DevicePath==world.EndpointPath,
                        "banked:actual-query-timeout-and-path-"+source.DeviceId);
                    check(world.Resources.Where(r => r is not FakeRow).All(r => r.Closed && r.PublicCloses==1 && r.InterfaceDisposals==0) &&
                        !world.Row.Closed,"banked:enumerator-and-query-resources-retired-row-retained-"+source.DeviceId);
                    var receipt=owner.ApplyPercent(50);
                    check(receipt.RegisterValue==92 && world.Writes.Select(call => call.Input).SequenceEqual(new uint[]{0x00014A04,0x005C4B04}) &&
                        world.Calls[0].Input==0x4A04 && world.Calls.All(call => ReferenceEquals(call.Row,world.Row)),
                        "banked:actual-bank-packing-and-byte-shift-"+source.DeviceId);
                    check(owner.ReadDutyRegister()==92 && owner.ReadTemperature()==50 &&
                        world.Calls.Last().Input==0x7004,"banked:actual-duty-and-temperature-read-packing-"+source.DeviceId);
                    check(owner.TryStop() && owner.AutomaticReturnObserved && owner.Phase==PinnedFanPhase.Closed &&
                        world.Writes.Last().Input==0x4A04 && !transport.IsReady,"banked:observed-auto-and-successful-terminal-close-"+source.DeviceId);
                    world.CheckClosed(check,source.DeviceId);
                    Reject(() => owner.ApplyPercent(50),check,"closed-generation-rejected-"+source.DeviceId);
                }
                finally { Cleanup(world,owner); }
            }
            if(source.DeviceId=="ymcc.device.OneXPlayer3")
            foreach(var edge in new[]{"foreign","busy","canceled","takeover-dropped","return-dropped","lost","changed","floor"})
            {
                using var sim=new World();
                var gated=sim.Own(source,sim.Transport());
                var name="banked:op3-gate-"+edge;
                try
                {
                    sim.Write(0x04EB,edge=="foreign"?(byte)0x42:edge=="busy"?(byte)0x66:(byte)2);
                    gated.UseOp3G3eGate();gated.Open();
                    bool current=true;
                    sim.BeforeInvoke=c=>{
                        if(c.Method=="WriteECReg" && c.Input==0x0066EB04 && edge=="canceled")current=false;
                    };
                    if(edge=="takeover-dropped")sim.ReadReply=r=>r==0x04EB?"00,02":null!;
                    if(edge is "foreign" or "busy" or "canceled" or "takeover-dropped")
                    {
                        Reject(()=>gated.ApplyPercent(100,()=>current),check,name);
                        sim.ReadReply=null;
                        check(gated.TryStop() && sim.Writes.All(c=>(c.Input&0xffff)==0xEB04) &&
                            (edge is "foreign" or "busy"?sim.Writes.Length==0:sim.Read(0x04EB)==2),name+"-no-pwm");
                    }
                    else
                    {
                        var result=gated.ApplyPercent(0);
                        check(result.RegisterValue==9 && sim.Read(source.DutyRegister)==9,name+"-spin-floor");
                        if(edge=="lost")
                        {
                            sim.Write(0x04EB,2);
                            Reject(()=>gated.VerifyBankedTarget(100,()=>true,true),check,name+"-lost");
                            check(sim.Writes.Length==3,name+"-no-reclaim");
                        }
                        if(edge is "return-dropped" or "changed")
                        {
                            if(edge=="changed")sim.Write(0x04EB,0x42);
                            else sim.ReadReply=r=>r==0x04EB?"00,66":null!;
                            check(!gated.TryStop() && !gated.AutomaticReturnObserved && sim.Read(source.ControlRegister)==1 &&
                                (edge!="changed"||sim.Writes.Length==3),name+"-pending");
                            sim.ReadReply=null;sim.Write(0x04EB,2);
                        }
                        check(gated.TryStop() && gated.AutomaticReturnObserved && sim.Read(0x04EB)==2 &&
                            sim.Read(source.ControlRegister)==0,name+"-return");
                    }
                }
                finally { sim.ReadReply=null;Cleanup(sim,gated); }
            }
            // Counterexamples to the clean OP3 trace: gate loss between PWM and
            // duty, or an old-style 37 readback stuck against a 184 target.
            if(source.DeviceId=="ymcc.device.OneXPlayer3")
            foreach(bool loseGate in new[]{true,false})
            {
                using var sim=new World();
                sim.Write(0x04EB,2);
                var gated=sim.Own(source,sim.Transport());
                try
                {
                    gated.UseOp3G3eGate();gated.Open();
                    if(loseGate)
                    {
                        sim.BeforeInvoke=c=>{
                            if(c.Method=="WriteECReg" && c.Input==0x00014A04)sim.Write(0x04EB,2);
                        };
                        Reject(()=>gated.ApplyPercent(100),check,"op3-gate-lost-before-duty");
                        check(sim.Writes.Select(c=>c.Input).SequenceEqual(new uint[]{0x0066EB04,0x00014A04}),
                            "banked:op3-no-duty-or-reclaim-after-gate-loss");
                    }
                    else
                    {
                        gated.ApplyPercent(100);
                        sim.ReadReply=r=>r==source.DutyRegister?"00,25":null!;
                        Reject(()=>gated.VerifyBankedTarget(100,()=>true,true),check,"op3-stuck-37-not-success");
                        check(sim.Writes.Select(c=>c.Input).SequenceEqual(new uint[]{0x0066EB04,0x00014A04,0x00B84B04,0x00B84B04}),
                            "banked:op3-stuck-37-one-repair-only");
                    }
                    sim.ReadReply=null;sim.ClearFaults();
                    check(gated.TryStop() && gated.AutomaticReturnObserved && sim.Read(0x04EB)==2 &&
                        sim.Read(0x044A)==0,"banked:op3-fault-retired-"+loseGate);
                }
                finally { sim.ReadReply=null;Cleanup(sim,gated); }
            }
            foreach(var scenario in new[]{"clean","zero","lost","lost-late","cancel","higher","repeat","stuck"})
            {
                using var live=new World();
                var held=live.Own(source,live.Transport());
                try
                {
                    held.Open();held.ApplyPercent(50);
                    int modes=0;bool current=true;
                    var tag="banked:hold-"+scenario+"-"+source.DeviceId;
                    live.Write(source.DutyRegister,scenario=="higher"?(byte)120:scenario=="clean"?(byte)92:(byte)37);
                    live.ReadReply=reg=>{
                        if(reg==source.ControlRegister)
                        {
                            modes++;
                            if(scenario=="lost" || (scenario=="zero" && modes==1) || (scenario=="lost-late" && modes>=2))return "00,00";
                            if(scenario=="cancel" && modes==2)current=false;
                        }
                        if(reg==source.DutyRegister && scenario=="stuck")return "00,25";
                        return null!;
                    };
                    if(scenario is "lost" or "lost-late" or "higher" or "stuck")
                        Reject(()=>held.VerifyBankedTarget(50,()=>current),check,tag);
                    else
                    {
                        var result=held.VerifyBankedTarget(50,()=>current);
                        check(scenario=="cancel"?result is null:result?.After==92,tag+"-receipt");
                        if(scenario=="repeat")
                        {
                            live.Write(source.DutyRegister,37);
                            Reject(()=>held.VerifyBankedTarget(50,()=>true),check,tag+"-refused");
                        }
                    }
                    check(live.Writes.Length==(scenario is "zero" or "repeat" or "stuck"?3:2) &&
                        live.Writes.Skip(1).All(c=>c.Input==0x005C4B04),tag+"-writes");
                }
                finally { live.ReadReply=null;Cleanup(live,held); }
            }
            foreach(var scenario in new[]{"repeat","changed","different-low","lost","cancel","stuck","recovered","higher"})
            {
                using var live=new World();
                var held=live.Own(source,live.Transport());
                try
                {
                    var tag="banked:paced-floor-"+scenario+"-"+source.DeviceId;
                    held.Open();held.ApplyPercent(50);
                    live.Write(source.DutyRegister,37);
                    check(held.VerifyBankedTarget(50,()=>true,true)?.After==92,tag+"-first");
                    live.Write(source.DutyRegister,scenario=="different-low"?(byte)35:scenario=="higher"?(byte)150:(byte)37);
                    int modes=0,reads=0;bool current=true;
                    live.ReadReply=reg=>{
                        if(reg==source.ControlRegister && ++modes>=3 && scenario=="lost")return "00,00";
                        if(reg==source.DutyRegister && ++reads>=2)
                        {
                            if(scenario=="cancel")current=false;
                            if(scenario=="changed")return "00,96";
                            if(scenario=="recovered")return "00,5C";
                            if(scenario=="stuck")return "00,25";
                        }
                        return null!;
                    };
                    var op3=source.DeviceId=="ymcc.device.OneXPlayer3";
                    if(op3 && scenario is "repeat" or "recovered")
                        check(held.VerifyBankedTarget(50,()=>current,true)?.After==92,tag);
                    else if(op3 && scenario=="cancel")
                        check(held.VerifyBankedTarget(50,()=>current,true) is null,tag);
                    else Reject(()=>held.VerifyBankedTarget(50,()=>current,true),check,tag);
                    check(live.Writes.Length==(op3 && scenario is "repeat" or "stuck"?4:3) &&
                        live.Writes.Skip(1).All(c=>c.Input==0x005C4B04),tag+"-bounded-writes");
                }
                finally { live.ReadReply=null;Cleanup(live,held); }
            }
            foreach(var scenario in new[]{"ok","dropped","stuck","lost","revoked","invalid","read-error"})
            {
                using var world=new World();
                var owner=world.Own(source,world.Transport());
                try
                {
                    owner.Open();int reads=0;
                    world.ReadReply=register=>{
                        if(register!=source.DutyRegister)return null!;
                        reads++;
                        if(scenario=="revoked")owner.Revoke();
                        if(scenario=="lost")world.Write(source.ControlRegister,source.ControlOff);
                        if(scenario=="read-error")throw new IOException("read failed");
                        if(scenario=="invalid")return "00,FF";
                        return scenario=="ok" || (scenario=="dropped" && reads==2) ? null! : "00,25";
                    };
                    var tag="banked:max-"+scenario+"-"+source.DeviceId;
                    if(scenario is "ok" or "dropped")
                    {
                        var result=owner.ApplyPercent(100);
                        check(result.InitialDutyReadback==(scenario=="ok"?184:37) &&
                            result.FinalDutyReadback==184 && !result.PhysicalEffectVerified,tag+"-receipt");
                    }
                    else
                    {
                        Reject(()=>owner.ApplyPercent(100),check,tag);
                        check(owner.Phase==PinnedFanPhase.Retiring && owner.ControlWasAttempted,tag+"-debt");
                        if(scenario=="stuck")check(owner.LastFailure!.Contains("PINNED_FAN_DUTY_MISMATCH"),tag+"-reason");
                    }
                    int expected=scenario is "dropped" or "stuck"?2:1;
                    check(world.Writes.Length==expected+1 && world.Writes[0].Input==0x14A04 &&
                        world.Writes.Skip(1).All(c=>c.Input==0xB84B04) && reads==expected,tag+"-bounded");
                    world.ReadReply=null;
                    check(owner.TryStop() && owner.AutomaticReturnObserved,tag+"-return");
                }
                finally { world.ReadReply=null;Cleanup(world,owner); }
            }
            foreach(var invalid in new[]{"empty","missing-invoke","missing-path"})
            {
                using var world=new World { RowCount=invalid=="empty" ? 0 : 1,
                    MissingInvoke=invalid=="missing-invoke",EndpointPath=invalid=="missing-path" ? "" : "fixture:valid" };
                var owner=world.Own(source,world.Transport());
                try
                {
                    Reject(owner.Open,check,"endpoint-schema-refused-"+invalid+"-"+source.DeviceId);
                    check(world.Calls.Length==0 && !owner.ControlWasAttempted,"banked:failed-admission-has-no-io-"+invalid);
                    check(owner.TryStop(),"banked:failed-admission-resources-settled-"+invalid);
                    world.CheckClosed(check,invalid+"-"+source.DeviceId);
                }
                finally { Cleanup(world,owner); }
            }
        }
    }
    private static void DerivedDisposeDebt(Action<bool,string> check)
    {
        foreach(var source in Sources)
        {
            using var world=new World();var method=new ReflectionFanWmiMethod(typeof(FakeSearcher));
            var owner=world.Own(source,new PinnedWmiFanTransport(method));
            try
            {
                owner.Open();owner.ApplyPercent(50);var row=world.Row;row.FailuresRemaining=1;
                check(!owner.TryStop() && owner.AutomaticReturnObserved && owner.Phase==PinnedFanPhase.Retiring &&
                    ReferenceEquals(Retained(method,"instance"),row) && !row.Closed && row.PublicAttempts==1 && row.InterfaceDisposals==0,
                    "banked:hidden-row-dispose-failure-retains-exact-return-debt-"+source.DeviceId);
                DenySuccessor(world,source,check,"row-dispose-debt-denies-new-generation-"+source.DeviceId);
                check(owner.TryStop() && row.PublicAttempts==2 && row.PublicCloses==1 && Retained(method,"instance") is null &&
                    world.Writes.Count(call => call.Input==0x4A04)==1,"banked:retry-closes-same-row-without-replaying-auto-"+source.DeviceId);
                world.CheckClosed(check,"row-retry-"+source.DeviceId);
                using var nextWorld=new World();using var successor=nextWorld.Own(source,nextWorld.Transport());successor.Open();
                int count=nextWorld.Calls.Length;
                Reject(() => owner.ApplyPercent(80),check,"old-generation-cannot-write-successor-"+source.DeviceId);
                check(successor.Generation>owner.Generation && nextWorld.Calls.Length==count,
                    "banked:only-completed-retirement-allows-new-generation-"+source.DeviceId);
                check(successor.TryStop(),"banked:successor-close-"+source.DeviceId);nextWorld.CheckClosed(check,"successor-"+source.DeviceId);
            }
            finally { Cleanup(world,owner); }
        }
    }
    private static void AmbiguousCleanup(Action<bool,string> check)
    {
        foreach(var source in Sources)
        {
            using var world=new World { RowCount=2 };var method=new ReflectionFanWmiMethod(typeof(FakeSearcher));
            var owner=world.Own(source,new PinnedWmiFanTransport(method));
            try
            {
                Reject(owner.Open,check,"ambiguous-selection-"+source.DeviceId);
                var rows=world.Resources.OfType<FakeRow>().ToArray();rows[1].FailuresRemaining=1;
                check(rows.Length==2 && world.Calls.Length==0 && !owner.ControlWasAttempted,"banked:ambiguous-no-io-"+source.DeviceId);
                check(!owner.TryStop() && !rows[1].Closed && rows[1].PublicAttempts==1 && rows[1].InterfaceDisposals==0 &&
                    Retained(method,"extras") is ICollection extras && extras.Count==1,
                    "banked:ambiguous-extra-hidden-dispose-debt-retained-"+source.DeviceId);
                DenySuccessor(world,source,check,"ambiguous-debt-denies-successor-"+source.DeviceId);
                check(owner.TryStop() && rows[1].PublicAttempts==2 && world.Writes.Length==0,
                    "banked:ambiguous-retry-retire-all-without-control-"+source.DeviceId);
                world.CheckClosed(check,"ambiguous-"+source.DeviceId);
            }
            finally { Cleanup(world,owner); }
        }
    }
    private static void EnumeratorDebt(Action<bool,string> check)
    {
        foreach(var source in Sources)
        {
            using var world=new World { EnumeratorFailures=2 };var method=new ReflectionFanWmiMethod(typeof(FakeSearcher));
            var transport=new PinnedWmiFanTransport(method);var owner=world.Own(source,transport);
            try
            {
                Reject(owner.Open,check,"enumerator-release-fails-admission-"+source.DeviceId);
                var enumerator=world.Resources.OfType<FakeEnumerator>().Single();
                check(ReferenceEquals(Retained(method,"enumerator"),enumerator) && enumerator.PublicAttempts==1 &&
                    !enumerator.Closed && world.Calls.Length==0 && !transport.IsReady,
                    "banked:actual-enumerator-failure-keeps-reference-"+source.DeviceId);
                Reject(transport.Initialize,check,"enumerator-debt-cannot-reinitialize-"+source.DeviceId);
                check(world.Searchers==1 && !owner.TryStop() && ReferenceEquals(Retained(method,"enumerator"),enumerator) &&
                    enumerator.PublicAttempts==2 && !enumerator.Closed,"banked:stop-retains-repeated-enumerator-failure-"+source.DeviceId);
                DenySuccessor(world,source,check,"enumerator-debt-denies-successor-"+source.DeviceId);
                check(owner.TryStop() && enumerator.PublicAttempts==3 && Retained(method,"enumerator") is null &&
                    world.Resources.OfType<FakeRow>().Single().PublicCloses==1,"banked:enumerator-retry-no-double-row-release-"+source.DeviceId);
                world.CheckClosed(check,"enumerator-"+source.DeviceId);
            }
            finally { Cleanup(world,owner); }
        }
    }
    private static void PendingInvoke(Action<bool,string> check)
    {
        foreach(var source in Sources)
        {
            using var world=new World();using var entered=new ManualResetEventSlim();using var finish=new ManualResetEventSlim();
            var owner=world.Own(source,world.Transport());Task<bool>? apply=null;
            try
            {
                owner.Open();
                world.BeforeInvoke=call => {
                    if(call.Method=="WriteECReg" && call.Input==0x00014A04)
                    { entered.Set();if(!finish.Wait(5000))throw new IOException("banked Invoke barrier timeout"); }
                };
                apply=Task.Run(() => { try { owner.ApplyPercent(70);return false; } catch(InvalidOperationException) { return true; } });
                check(entered.Wait(1500) && owner.PendingIo,"banked:actual-reflected-invoke-is-pending-"+source.DeviceId);
                owner.Revoke();var stop=Task.Run(owner.TryStop);
                check(stop.Wait(1000) && !stop.Result,"banked:pending-invoke-stop-is-bounded-and-incomplete-"+source.DeviceId);
                DenySuccessor(world,source,check,"pending-invoke-denies-new-generation-"+source.DeviceId);
                finish.Set();check(apply.Wait(1500) && apply.Result && world.Writes.Length==1 && world.Writes[0].Input==0x00014A04,
                    "banked:late-control-return-cannot-issue-following-duty-"+source.DeviceId);
                world.BeforeInvoke=null;
                check(owner.TryStop() && owner.AutomaticReturnObserved && world.Writes.Length==2 && world.Writes[1].Input==0x4A04,
                    "banked:pending-control-followed-only-by-owned-auto-return-"+source.DeviceId);
                world.CheckClosed(check,"pending-"+source.DeviceId);
                using var nextWorld=new World();using var successor=nextWorld.Own(source,nextWorld.Transport());successor.Open();
                int count=nextWorld.Calls.Length;
                Reject(() => owner.ApplyPercent(70),check,"late-owner-cannot-write-new-session-"+source.DeviceId);
                check(successor.Generation>owner.Generation && nextWorld.Calls.Length==count,"banked:pending-retired-generation-is-inert-"+source.DeviceId);
                check(successor.TryStop(),"banked:pending-successor-retires-"+source.DeviceId);nextWorld.CheckClosed(check,"pending-successor-"+source.DeviceId);
            }
            finally
            {
                finish.Set();
                if(apply is not null && !apply.Wait(2000))throw new IOException("banked Invoke worker did not retire");
                Cleanup(world,owner);
            }
        }
    }
    // 2026-12-24 OP3 212557: replay two separate generation-1 owners.
    // Only the register sequence is from the device. Curves, temperature,
    // verification deadlines and WMI are synthetic; no RPM claim.
    private static void Op3FieldSession(Action<bool,string> check,string authorization,
        string tag,byte[] duties,int[] verifyAfter)
    {
        using var sim=new World();
        sim.Write(0x04EB,2);
        using var host=new RealHcBackend(HostOptions.Parse(Array.Empty<string>()) with {
            AllowHardwareWrites=true,AuthorizationPath=authorization,Confirmation=Token,SessionToken=Token });
        host.InstallPinnedSourceConsumerForSelfTest("ONE-NETBOOK","ONEXPLAYER 3",sim.Transport,
            "ONEXPLAYER 3","INTEL(R) ARC(TM) G3 EXTREME");
        var events=new List<string>();
        host.Diagnostic=(name,_)=>events.Add(name);
        var expected=new List<uint>{0x0066EB04,0x00014A04};
        host.LoadAndHandshake();host.Open();host.OpenEvents();
        var generation=host.SourceGeneration;
        try
        {
            check(generation>0 && sim.Writes.Length==0,tag+"-no-write-before-curve");
            for(int i=0;i<duties.Length;i++)
            {
                var raw=duties[i];
                double pct=raw*100d/184;
                host.ApplyCurve(new[]{new FanNode(0,pct),new FanNode(30,pct),
                    new FanNode(70,pct),new FanNode(100,100)});
                if(raw!=184)host.DeliverPinnedSourceTemperatureForSelfTest(50);
                expected.Add(((uint)raw<<16)|0x4B04u);
                check(host.SourceGeneration==generation && sim.Read(0x04EB)==0x66 &&
                    sim.Read(0x044A)==1 && sim.Read(0x044B)==raw &&
                    sim.Writes.Select(c=>c.Input).SequenceEqual(expected),tag+"-duty-"+i);
                for(int beat=0;beat<verifyAfter.Count(index=>index==i+1);beat++)
                {
                    // Move only the fixture deadline, not the shared lease or production cadence.
                    typeof(RealHcBackend).GetField("bankedNextCheck",BindingFlags.Instance|BindingFlags.NonPublic)!
                        .SetValue(host,0L);
                    int before=sim.Calls.Length;
                    host.VerifyLeasedCurveSession(Environment.TickCount64+15000,host.SuspendGateEpochForResume);
                    check(sim.Calls.Skip(before).Where(c=>c.Method=="ReadECReg").Select(c=>c.Input)
                        .SequenceEqual(new uint[]{0x4A04,0xEB04,0x4B04}) && sim.Writes.Length==expected.Count,
                        tag+"-held-without-repair-"+i+"-"+beat);
                }
            }
            check(events.Count(e=>e=="source.op3-gate.observed")==1 &&
                events.Count(e=>e=="source.banked-maximum.observed")==1 &&
                events.Count(e=>e=="source.banked-hold.observed")==1 &&
                !events.Any(e=>e is "source.banked-hold.repaired" or "source.banked-hold.failed" or "source.banked-maximum.failed"),
                tag+"-one-gate-no-drift");
        }
        finally { host.BlockWritesForClose();host.Close(); }
        expected.AddRange(new uint[]{0x0002EB04,0x4A04});
        check(host.SourceAutomaticReturnObserved && host.SourceTransportCloseConfirmed &&
            sim.Writes.Select(c=>c.Input).SequenceEqual(expected) && sim.Read(0x04EB)==2 && sim.Read(0x044A)==0,
            tag+"-ordered-auto-return");
        int retired=sim.Calls.Length;host.Close();
        check(sim.Calls.Length==retired,tag+"-no-duplicate-close");
        sim.CheckClosed(check,tag.Substring("banked:".Length));
    }
    private static void HostCurve(Action<bool,string> check,string evidenceRoot)
    {
        var directory=Path.Combine(evidenceRoot,"banked-host-consumer");Directory.CreateDirectory(directory);
        foreach(var source in Sources)
        {
            var authorization=Path.Combine(directory,source.DeviceId+"-auth.txt");
            File.WriteAllText(authorization,"hardwareWriteAuthorizationGranted: true\nallMappedFanRoutesAuthorized: true\n");
            if(source.DeviceId=="ymcc.device.OneXPlayer3")
            {
                // Four logged Ready heartbeats after writes 4/22/26/26. A commanded
                // 37 (20%) is not the old failure of reading 37 against a target of 184.
                Op3FieldSession(check,authorization,"banked:op3-201429",
                    new byte[]{184,184,151,110,111,109,86,68,52,49,49,49,42,42,40,38,184,79,184,85,38,37,39,37,38,37,36,37},
                    new[]{4,22,26,26});
                // Only three checkpoints survived for this separate Host; Close below is synthetic.
                Op3FieldSession(check,authorization,"banked:op3-212527",new byte[]{50,52,184},new[]{2});
            }
            using var world=new World();
            using var host=new RealHcBackend(HostOptions.Parse(Array.Empty<string>()) with {
                AllowHardwareWrites=true,AuthorizationPath=authorization,Confirmation=Token,SessionToken=Token });
            host.InstallPinnedSourceConsumerForSelfTest(source.Manufacturers[0],source.Products[0],world.Transport);
            try
            {
                var handshake=host.LoadAndHandshake();
                check(handshake.Supported && handshake.FactoryType is null && handshake.SourceModelClass==source.ModelClass &&
                    world.Searchers==0,"banked:actual-host-source-handshake-is-dormant-"+source.DeviceId);
                host.Open();host.OpenEvents();
                var curve=new[]{new FanNode(0,0),new FanNode(30,20),new FanNode(70,70),new FanNode(100,100)};
                check(host.ApplyCurve(curve) && world.Writes.Length==0,"banked:actual-host-arms-without-invented-temperature-"+source.DeviceId);
                host.DeliverPinnedSourceTemperatureForSelfTest(50);
                check(world.Writes.Select(call => call.Input).SequenceEqual(new uint[]{0x00014A04,0x00534B04}) &&
                    host.SourceWritesObserved,"banked:actual-host-curve-to-184-packing-"+source.DeviceId);
                int count=world.Calls.Length;host.DeliverPinnedSourceTemperatureForSelfTest(50);
                host.DeliverPinnedSourceTemperatureForSelfTest(65,foreignMonitor:true);
                check(world.Calls.Length==count,"banked:actual-host-duplicate-and-foreign-sensor-guards-"+source.DeviceId);
                world.Write(source.DutyRegister,37);
                host.VerifyLeasedCurveSession(Environment.TickCount64+15000,host.SuspendGateEpochForResume);
                check(world.Read(source.DutyRegister)==83,"banked:held-fresh-temperature-duty-"+source.DeviceId);
                host.DeliverPinnedSourceTemperatureForSelfTest(95);
                check(world.Writes.Last().Input==0x00B84B04,"banked:actual-host-thermal-trip-max184-"+source.DeviceId);
                host.ApplyCurve(curve);host.DeliverPinnedSourceTemperatureForSelfTest(85);
                check(world.Writes.Last().Input==0x00B84B04,"banked:actual-host-curve-edit-preserves-thermal-latch-"+source.DeviceId);
                var oldCallback=host.CapturePinnedSourceTemperatureForSelfTest();host.BlockWritesForClose();host.Close();
                check(host.SourceTransportCloseConfirmed && host.SourceAutomaticReturnObserved && !host.IsOpen &&
                    world.Writes.Last().Input==0x4A04 && !host.HcVirtualCloseReturned,
                    "banked:actual-host-return-and-hidden-row-disposal-"+source.DeviceId);
                count=world.Calls.Length;host.Close();oldCallback(100);
                check(world.Calls.Length==count,"banked:closed-host-callback-and-duplicate-close-inert-"+source.DeviceId);
                world.CheckClosed(check,"host-"+source.DeviceId);
            }
            finally { world.ClearFaults();host.Close(); }
            foreach(var chip in new[]{"Intel(R) Arc(TM) G3 Extreme  ","AMD Ryzen AI",""})
            {
                using var sim=new World();
                sim.Write(0x04EB,2);
                using var ctl=new RealHcBackend(HostOptions.Parse(Array.Empty<string>()) with {
                    AllowHardwareWrites=true,AuthorizationPath=authorization,Confirmation=Token,SessionToken=Token });
                ctl.InstallPinnedSourceConsumerForSelfTest(source.Manufacturers[0],source.Products[0],sim.Transport,
                    "ONEXPLAYER 3",chip);
                var gated=chip.StartsWith("Intel",StringComparison.Ordinal)&&source.DeviceId=="ymcc.device.OneXPlayer3";
                var name="banked:g3e-"+source.DeviceId+"-"+chip;
                ctl.LoadAndHandshake();ctl.Open();ctl.OpenEvents();
                try
                {
                    check(sim.Writes.Length==0,name+"-dormant");
                    ctl.ApplyCurve(new[]{new FanNode(0,100),new FanNode(30,100),new FanNode(70,100),new FanNode(100,100)});
                    // Model the field reset when only the PWM bit was set.
                    if(gated && sim.Read(0x04EB)!=0x66)sim.Write(source.DutyRegister,37);
                    ctl.VerifyLeasedCurveSession(Environment.TickCount64+15000,ctl.SuspendGateEpochForResume);
                    check(sim.Writes.Select(c=>c.Input).SequenceEqual(gated ?
                        new uint[]{0x0066EB04,0x00014A04,0x00B84B04}:new uint[]{0x00014A04,0x00B84B04}),name+"-takeover");
                }
                finally { ctl.BlockWritesForClose();ctl.Close(); }
                check(sim.Read(0x04EB)==2 && ctl.SourceAutomaticReturnObserved &&
                    (!gated || sim.Writes.TakeLast(2).Select(c=>c.Input).SequenceEqual(new uint[]{0x0002EB04,0x4A04})),name+"-ordered-return");
                check(gated || !sim.Calls.Any(c=>(c.Input&0xffff)==0xEB04),name+"-no-cross-device");
            }
            foreach(bool stuck in new[]{false,true})
            {
                using var live=new World();
                using var controller=new RealHcBackend(HostOptions.Parse(Array.Empty<string>()) with {
                    AllowHardwareWrites=true,AuthorizationPath=authorization,Confirmation=Token,SessionToken=Token });
                controller.InstallPinnedSourceConsumerForSelfTest(source.Manufacturers[0],source.Products[0],live.Transport);
                var events=new List<string>();
                controller.Diagnostic=(name,_)=>events.Add(name);
                controller.LoadAndHandshake();controller.Open();controller.OpenEvents();
                var maximum=new[]{new FanNode(0,100),new FanNode(30,100),new FanNode(70,100),new FanNode(100,100)};
                live.ReadReply=reg=>stuck && reg==source.DutyRegister?"00,25":null!;
                try
                {
                    if(stuck)
                    {
                        Reject(()=>controller.ApplyCurve(maximum),check,"host-stuck-"+source.DeviceId);
                        check(controller.LastDutyPercent==null && events.Contains("source.banked-maximum.failed") &&
                            !events.Contains("fan.maximum-duty-submitted"),"banked:host-no-false-maximum-"+source.DeviceId);
                    }
                    else
                    {
                        check(controller.ApplyCurve(maximum) && controller.ApplyCurve(maximum) &&
                            controller.LastDutyPercent==100 && events.Count(n=>n=="source.banked-maximum.observed")==1,
                            "banked:host-constant-maximum-no-sensor-once-"+source.DeviceId);
                        live.Write(source.DutyRegister,37);
                        int before=live.Calls.Length;
                        controller.VerifyActiveCurveSession();
                        check(live.Calls.Length==before,"banked:no-unleased-replay-"+source.DeviceId);
                        void Beat()=>controller.VerifyLeasedCurveSession(Environment.TickCount64+15000,controller.SuspendGateEpochForResume);
                        Beat();
                        check(live.Read(source.DutyRegister)==184 && events.Contains("source.banked-hold.repaired") &&
                            live.Writes.Last().Input==0x00B84B04,"banked:held-maximum-repair-"+source.DeviceId);
                        before=live.Calls.Length;Beat();
                        check(live.Calls.Length==before,"banked:heartbeat-rate-bound-"+source.DeviceId);
                        if(source.DeviceId=="ymcc.device.OneXPlayer3")
                        {
                            // Replay the Dec 23 OP3 trace without sleeping or touching hardware.
                            var due=typeof(RealHcBackend).GetField("bankedNextCheck",
                                System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic)!;
                            for(int i=0;i<3;i++)
                            {
                                live.Write(source.DutyRegister,37);
                                var writes=live.Writes.Length;
                                due.SetValue(controller,0L);Beat();
                                check(live.Writes.Length==writes+1 && live.Writes.Last().Input==0x00B84B04 &&
                                    live.Read(source.DutyRegister)==184,"banked:op3-recurrent-20pct-"+i);
                                before=live.Calls.Length;Beat();
                                check(live.Calls.Length==before,"banked:op3-rate-bound-"+i);
                            }
                        }
                    }
                }
                finally { live.ReadReply=null;controller.BlockWritesForClose();controller.Close(); }
                check(controller.SourceAutomaticReturnObserved && live.Writes.Last().Input==0x4A04,
                    "banked:host-maximum-auto-return-"+stuck+"-"+source.DeviceId);
            }
        }
    }
}
