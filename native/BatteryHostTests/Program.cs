using System.Text.Json;
using YeManBatteryHost;

internal sealed class MemoryStore() : Store("unused-by-mock")
{
    public readonly Dictionary<string,string> Data=[];
    public string? FailSave;
    public bool FailClear;
    public override T? Load<T>(string name) where T:default => Data.TryGetValue(name,out var value)?JsonSerializer.Deserialize<T>(value,Policy.Json):default;
    public Action<string>? BeforeCommit;
    public override void Save<T>(string name,T value,Action? requireCommit=null){if(FailSave==name)throw new IOException("mock disk full");BeforeCommit?.Invoke(name);requireCommit?.Invoke();Data[name]=JsonSerializer.Serialize(value,Policy.Json);}
    public override void Clear(string name,Action? requireCommit=null){if(FailClear)throw new IOException("mock clear failed");BeforeCommit?.Invoke(name);requireCommit?.Invoke();Data.Remove(name);}
}
internal sealed class Fake(Route route) : IChargeProvider
{
    public int Raw=route.Software?(route.RouteId=="ayaneo-ceii-bypass"?0x65:0xaa):100;
    public int Writes,Reads;
    public bool FailRead,ThrowAfterWrite,IgnoreWrite;
    public bool CanReadLimit=>route.RouteId!="asus-ally-acpi"&&!route.Software;
    public Reading Read(){Reads++;if(FailRead)throw new IOException("mock read failed");return new(CanReadLimit?(route.Fixed?(Raw==1?80:100):Raw):null,route.RouteId=="asus-ally-acpi"?null:Raw,route.Software?Raw==(route.RouteId=="ayaneo-ceii-bypass"?1:0x55):null);}
    public void Write(int value,Reading before){Writes++;if(!IgnoreWrite)Raw=route.Software?(value==1?(route.RouteId=="ayaneo-ceii-bypass"?1:0x55):(route.RouteId=="ayaneo-ceii-bypass"?0x65:0xaa)):route.Fixed?(value==80?1:0):value;if(ThrowAfterWrite)throw new IOException("mock acknowledgement lost");}
    public void Dispose(){}
}
internal sealed class Ports(ushort expected,byte initial) : IEcAccess
{
    public byte Value=initial;
    public int Writes;
    public bool IgnoreWrite;
    public Action? BeforeRead;
    public byte Read(ushort register){if(register!=expected)throw new Exception("wrong EC address space");BeforeRead?.Invoke();return Value;}
    public void Write(ushort register,byte value){if(register!=expected)throw new Exception("write outside reviewed EC address");Writes++;if(!IgnoreWrite)Value=value;}
    public void Dispose(){}
}
internal sealed class Oxp3WmiFixture : IOxp3WmiEc
{
    public byte Limit=80;
    public int Reads,Writes;
    public bool FailRead,FailWrite,IgnoreWrite;
    public readonly List<(ushort Register,byte Value)> Log=[];
    public byte ReadByte(ushort register)
    {
        Reads++;if(FailRead)throw new IOException("mock OXP3 WMI read failed");
        if(register==Oxp3WmiProvider.BypassRegister)return 0;
        if(register!=Oxp3WmiProvider.LimitRegister)throw new Exception("wrong OXP3 WMI register");
        return Limit;
    }
    public void WriteByte(ushort register,byte value)
    {
        Writes++;Log.Add((register,value));if(FailWrite)throw new IOException("mock OXP3 WMI write failed");
        if(!IgnoreWrite&&register==Oxp3WmiProvider.LimitRegister)Limit=value;
    }
    public void Dispose(){}
}
internal sealed class Oxp3WmiMethodFixture : IOxp3WmiMethod
{
    public byte Limit=80;
    public int Reads,Writes,DisposeCalls;
    public bool FailRead,FailWrite,NullRead,NullWrite,ThrowDispose;
    public string? ReadResponse,WriteResponse;
    public Action? BeforeReadReturn;
    public readonly List<(string Method,uint Arg)> Calls=[];
    public string? Invoke(string method,object[] arguments)
    {
        var arg=Convert.ToUInt32(arguments[0]);Calls.Add((method,arg));
        if(method=="ReadECReg")
        {
            Reads++;if(FailRead)throw new IOException("mock OXP3 WMI method failed");
            if(NullRead)return null;
            var response=ReadResponse??("0,"+Limit.ToString("X2"));
            BeforeReadReturn?.Invoke();
            return response;
        }
        if(method=="WriteECReg")
        {
            Writes++;if(FailWrite)throw new IOException("mock OXP3 WMI write method failed");
            if(NullWrite)return null;
            if(WriteResponse is not null)return WriteResponse;
            Limit=(byte)(arg>>16);return "0";
        }
        throw new Exception("unexpected OXP3 WMI method");
    }
    public void Dispose(){DisposeCalls++;if(ThrowDispose)throw new IOException("mock OXP3 WMI method disposal failed");}
}
// Mirrors ManagementObject: public Dispose hides Component.Dispose instead of remapping IDisposable.
internal sealed class Oxp3HiddenDisposeFixture : System.ComponentModel.Component
{
    public int PublicDisposeCalls,BaseDisposeCalls;
    public bool ThrowPublicDispose;
    public new void Dispose()
    {
        PublicDisposeCalls++;
        if(ThrowPublicDispose)throw new IOException("mock concrete OXP3 cleanup failed");
        base.Dispose();
    }
    protected override void Dispose(bool disposing)
    {
        if(disposing)BaseDisposeCalls++;
        base.Dispose(disposing);
    }
}
internal sealed class Rig
{
    public readonly Identity Id;
    public readonly Route Route;
    public readonly MemoryStore Store=new();
    public readonly Fake Device;
    public bool Present=true,Ac=true;
    public int? Percent=75;
    public int Opens;
    public Controller Controller;
    public Rig(string routeId="oxp-x1-amd-ec")
    {
        Route=Policy.Routes.First(r=>r.RouteId==routeId);
        Id=Route.RouteId==EcProvider.X2MiniProRouteId?X2MiniProFieldIdentity():
            new(Route.Identity.Manufacturers[0],Route.Identity.Field=="boardProduct"?Route.Identity.Values[0]:"board",Route.Identity.Field=="systemProduct"?Route.Identity.Values[0]:"system","AMD Ryzen HX 370","2.10",2,80);
        Device=new(Route);Controller=New();
    }
    public Controller New()=>new(Id,Store,_=>{Opens++;return Device;},()=> (Present,Ac,Percent));
    public Snapshot Apply(int target)=>Controller.Apply(Controller.Read().Fence,target);
    public static Identity X2MiniProFieldIdentity()=>new("ONE-NETBOOK","ONEXPLAYER X2Mini PRO","ONEXPLAYER X2Mini PRO","AMD RYZEN AI MAX+ 395 w/ Radeon 8060S","0.22",0,12);
}
internal sealed class ReturnFaultPort(Fake device,Func<bool> failReturn) : IEcAccess
{
    public byte Read(ushort register)=>checked((byte)device.Raw);
    public void Write(ushort register,byte value)
    {
        if(value==0xaa&&failReturn())throw new IOException("fixture return failed before submission");
        device.Raw=value;
        device.Writes++;
    }
    public void Dispose(){}
}
internal static class Program
{
    static int count,assertions;
    static string? selectedCase;
    static string? selectedPart;
    static string? selectedResultPath;
    static readonly List<object> msiAdmissionResults=[];
    static void Check(bool value,string reason="assertion failed"){assertions++;if(!value)throw new Exception(reason);}
    static void Test(string name,Action test)
    {
        if(selectedCase is not null&&!string.Equals(name,selectedCase,StringComparison.Ordinal))return;
        test();count++;Console.WriteLine("PASS "+name);
    }
    static void WithBatteryLog(Action<Func<JsonElement[]>> run)
    {
        var directory=Directory.CreateTempSubdirectory("ymcc-battery-read-");
        try
        {
            TraceLog.Configure(directory.FullName);
            var path=Path.Combine(directory.FullName,"battery-charge-host.log");
            run(()=>File.ReadLines(path).Select(line=>JsonSerializer.Deserialize<JsonElement>(line)).ToArray());
        }
        finally
        {
            var log=Path.Combine(directory.FullName,"battery-charge-host.log");
            File.Delete(log);
            File.Delete(log+".1");
            directory.Delete();
        }
    }
    static Snapshot LogBatteryRequest(Controller controller,string op)
    {
        var result=YeManBatteryHost.Program.DispatchBattery(controller,JsonSerializer.SerializeToElement(new {op}));
        TraceLog.Result(op,result);
        return result;
    }
    sealed class PackedFacts
    {
        internal ulong Value;
        internal int Reads;
        internal readonly NativePowerReader.Callback Callback;
        internal readonly ulong Address;
        internal PackedFacts()
        {
            Callback=()=>{Reads++;return Value;};
            Address=(ulong)System.Runtime.InteropServices.Marshal.GetFunctionPointerForDelegate(Callback);
        }
        internal static ulong Pack(bool readable=true,bool known=true,bool batteryKnown=true,
            bool hasBattery=true,bool ac=true,byte percent=90)=>
            (readable?1UL:0)|(known?2UL:0)|(batteryKnown?4UL:0)|(hasBattery?8UL:0)|(ac?16UL:0)|((ulong)percent<<8);
    }
    sealed class PowerToken(Action? dispose=null) : IDisposable
    {public void Dispose()=>dispose?.Invoke();}
    static JsonElement PowerEnvelope(object? pointer)=>JsonSerializer.SerializeToElement(new {nativePowerReader=pointer},Policy.Json);
    static JsonElement PowerCall(InProcessRuntime runtime,string op,object? pointer=null,bool includePointer=false,string? fence=null,int? target=null,object? systemPointer=null)
    {
        var envelope=new Dictionary<string,object?>
        {
            ["powerRoot"]=@"C:\fixture\PowerControl",["stateRoot"]=@"C:\fixture\State",
            ["request"]=new {op,fence,target,protocol=RuntimeContract.Protocol,sourceId=RuntimeContract.SourceId}
        };
        if(includePointer)envelope["nativePowerReader"]=pointer;
        if(systemPointer is not null)envelope["nativeSystemPowerReader"]=systemPointer;
        using var result=JsonDocument.Parse(runtime.Invoke(JsonSerializer.SerializeToUtf8Bytes(envelope,Policy.Json)));
        return result.RootElement.Clone();
    }

    sealed class SystemPowerBoundaryProvider(Fake inner) : IChargeProvider
    {
        internal Action? AfterRead;
        public bool CanReadLimit=>inner.CanReadLimit;
        public Reading Read(){var value=inner.Read();var action=AfterRead;AfterRead=null;action?.Invoke();return value;}
        public void Write(int value,Reading before)=>inner.Write(value,before);
        public void Dispose(){}
    }
    static void SharedSystemPowerBoundaries(string? resumeCase=null)
    {
        Check(System.Runtime.InteropServices.Marshal.SizeOf<SharedSystemPowerV1>()==48,"shared power ABI size");
        Check(System.Runtime.InteropServices.Marshal.OffsetOf<SharedSystemPowerV1>(nameof(SharedSystemPowerV1.SuspendSerial)).ToInt32()==40,"shared power serial offset");
        var native=new PackedFacts{Value=PackedFacts.Pack()};
        var current=new SharedSystemPowerV1{Size=48,Version=1,Generation=10,PublicationRevision=1,Flags=3};
        int reads=0,owners=0,ownerCloses=0,timerCloses=0,eventCloses=0;bool coherent=true;
        Action? afterPowerRead=null;
        NativeSystemPowerReader.Callback reader=(ref SharedSystemPowerV1 value,uint bytes)=>{
            reads++;Check(bytes==48);value=current;
            var afterRead=afterPowerRead;afterPowerRead=null;afterRead?.Invoke();
            return coherent?1:0;
        };
        var address=((ulong)System.Runtime.InteropServices.Marshal.GetFunctionPointerForDelegate(reader)).ToString(System.Globalization.CultureInfo.InvariantCulture);
        var pending=new Queue<Action>();Action? tick=null,onQueueRejection=null;int rejectQueues=0;
        var rig=new Rig("ayaneo-cec-bypass");var provider=new SystemPowerBoundaryProvider(rig.Device);
        var runtime=new InProcessRuntime(useSharedSystemPower:true,queueSystemPower:work=>{
            if(rejectQueues>0){rejectQueues--;var notify=onQueueRejection;onQueueRejection=null;notify?.Invoke();throw new IOException("fixture queue unavailable");}
            pending.Enqueue(work);
        },
            acquireOwner:()=>{owners++;return new PowerToken(()=>ownerCloses++);},
            schedule:(work,_)=>{tick=work;return new PowerToken(()=>timerCloses++);},
            subscribe:(_,_)=>new PowerToken(()=>eventCloses++),
            createPowerDomains:(_,_,ready,power)=>new HostDomainRouter(
                ()=>new Controller(rig.Id,rig.Store,_=>provider,power,ready),_=>throw new Exception("unexpected display"),ready));
        void Drain(){while(pending.Count!=0)pending.Dequeue()();}
        try
        {
            runtime.NotifySystemPower();Check(pending.Count==0&&reads==0&&owners==0,"notification initialized an idle component");
            _=PowerCall(runtime,"hello",native.Address.ToString(),true,systemPointer:address);
            Check(reads==0&&owners==0,"hello read system power or acquired owner");
            Check(PowerCall(runtime,"get",native.Address.ToString(),true).TryGetProperty("error",out _));
            Check(owners==0,"missing authority opened owner");
            var first=PowerCall(runtime,"get",systemPointer:address);Check(first.GetProperty("ok").GetBoolean());Drain();
            Check(PowerCall(runtime,"set",fence:first.GetProperty("fence").GetString(),target:80).GetProperty("ok").GetBoolean());
            int writes=rig.Device.Writes;Check(rig.Device.Raw==0x55);
            if(resumeCase is "maintenance-admission-recovery" or "maintenance-admission-user-off" or "maintenance-admission-budget")
            {
                native.Value=PackedFacts.Pack(percent:75);
                tick!();
                Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1,"maintenance did not return to normal charging");
                writes=rig.Device.Writes;
                native.Value=PackedFacts.Pack(percent:90);
                var saved=rig.Store.Data[Controller.SettingsFile];
                provider.AfterRead=()=>{current.ObservedNotificationSequence++;current.PublicationRevision++;};
                tick!();
                Check(pending.Count==0&&rig.Device.Raw==0xaa&&rig.Device.Writes==writes&&
                    !rig.Store.Data.ContainsKey(Controller.RecoveryFile)&&rig.Store.Data[Controller.SettingsFile]==saved,
                    "revoked maintenance wrote or retained stale ownership");
                bool disabled=resumeCase=="maintenance-admission-user-off";
                bool exhaust=resumeCase=="maintenance-admission-budget";
                if(disabled)
                    Check(PowerCall(runtime,"release").GetProperty("ok").GetBoolean(),"user could not turn off policy after revocation");
                if(exhaust)
                {
                    for(int attempt=0;attempt<3;attempt++)
                    {
                        int readsToPolicy=3; bool revoked=false;
                        void RevokeAtPolicyRead()
                        {
                            if(--readsToPolicy!=0){provider.AfterRead=RevokeAtPolicyRead;return;}
                            revoked=true;current.ObservedNotificationSequence++;current.PublicationRevision++;
                        }
                        provider.AfterRead=RevokeAtPolicyRead;
                        tick!();
                        Check(revoked&&rig.Device.Raw==0xaa&&rig.Device.Writes==writes&&
                            !rig.Store.Data.ContainsKey(Controller.RecoveryFile),"nested retry lost its budget or wrote with an expired admission");
                    }
                }
                tick!();
                Check(disabled||exhaust?rig.Device.Raw==0xaa&&rig.Device.Writes==writes:rig.Device.Raw==0x55&&rig.Device.Writes==writes+1,
                    "maintenance readback lost the valid policy or replayed a disabled policy");
                runtime.NotifySystemPower();Drain();tick!();
                Check(rig.Device.Writes==writes+(disabled||exhaust?0:1),"late publication duplicated or resurrected the policy");
                if(exhaust)
                {
                    var fresh=PowerCall(runtime,"get");
                    Check(PowerCall(runtime,"set",fence:fresh.GetProperty("fence").GetString(),target:80).GetProperty("ok").GetBoolean()&&
                        rig.Device.Raw==0x55&&rig.Device.Writes==writes+1,"exhausted retry blocked a current manual request");
                }
                Check(PowerCall(runtime,"shutdown").GetProperty("cleanupCompleted").GetBoolean()&&
                    rig.Device.Raw==0xaa&&!rig.Store.Data.ContainsKey(Controller.RecoveryFile)&&pending.Count==0&&
                    owners==ownerCloses&&timerCloses==1&&eventCloses==1,"maintenance recovery left ownership at shutdown");
                return;
            }
            if(resumeCase is not null)
            {
                current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
                runtime.NotifySystemPower();Drain();
                Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1,"old policy did not return its owned pause");
                Check(!rig.Store.Data.ContainsKey(Controller.RecoveryFile),"old pause still has recovery debt");
                writes=rig.Device.Writes;int readsBeforeResume=rig.Device.Reads;
                string settings=rig.Store.Data[Controller.SettingsFile];
                bool finalRead=resumeCase=="resume-preflight-final-read";
                if(finalRead)provider.AfterRead=()=>rig.Device.FailRead=true;
                else rig.Device.FailRead=true;
                int readsInAttempt=finalRead?2:1;
                current.Phase=0;current.Flags=3;current.PublicationRevision++;
                runtime.NotifySystemPower();Drain();
                Check(rig.Device.Reads==readsBeforeResume+readsInAttempt&&rig.Device.Writes==writes,"resume did not end in a zero-action read fault");
                Check(!rig.Store.Data.ContainsKey(Controller.RecoveryFile)&&rig.Store.Data[Controller.SettingsFile]==settings,"failed read changed ownership or settings");
                runtime.NotifySystemPower();runtime.NotifySystemPower();Drain();
                Check(rig.Device.Reads==readsBeforeResume+readsInAttempt,"duplicate public Ready consumed the existing retry budget");
                bool policyDisabled=resumeCase=="resume-preflight-user-off";
                if(policyDisabled)
                {
                    rig.Device.FailRead=false;
                    Check(PowerCall(runtime,"release").GetProperty("ok").GetBoolean(),"current user release failed while a read retry was pending");
                    tick!();runtime.NotifySystemPower();Drain();
                    Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes&&!rig.Store.Data.ContainsKey(Controller.RecoveryFile)&&
                        rig.Store.Load<Preference>(Controller.SettingsFile)?.Managed==false,"pending retry replayed a released policy");
                }
                else if(resumeCase=="resume-preflight-read-budget")
                {
                    tick!();tick!();tick!();
                    Check(rig.Device.Reads==readsBeforeResume+3&&rig.Device.Writes==writes,"transport retry did not keep the original three attempts");
                    rig.Device.FailRead=false;
                    tick!();runtime.NotifySystemPower();Drain();
                    Check(rig.Device.Reads==readsBeforeResume+3&&rig.Device.Writes==writes,"exhausted attempt was replayed by an ordinary tick or duplicate Ready");
                    var refreshed=PowerCall(runtime,"get");
                    Check(refreshed.GetProperty("ok").GetBoolean()&&PowerCall(runtime,"set",fence:refreshed.GetProperty("fence").GetString(),target:80).GetProperty("ok").GetBoolean(),"expired automatic budget blocked a new manual request");
                }
                else
                {
                    rig.Device.FailRead=false;
                    tick!();
                    Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+1,"saved limit did not recover when its wake preflight read failed and the device then returned");
                    runtime.NotifySystemPower();Drain();tick!();
                    Check(rig.Device.Writes==writes+1,"recovered policy wrote twice after duplicate Ready");
                }
                if(!policyDisabled)Check(rig.Device.Raw==0x55&&rig.Store.Data[Controller.SettingsFile]==settings,"current software policy was not restored");
                Check(runtime.SystemPowerWorkOutstanding==0&&runtime.SystemPowerWorkRunning==0&&pending.Count==0,"resume work was left queued");
                var cleanup=PowerCall(runtime,"shutdown");
                Check(cleanup.GetProperty("cleanupCompleted").GetBoolean()&&owners==ownerCloses&&timerCloses==1&&eventCloses==1,"shutdown left an owner, timer or event registration");
                Check(rig.Device.Raw==0xaa&&!rig.Store.Data.ContainsKey(Controller.RecoveryFile),"shutdown did not return the exact software pause");
                return;
            }
            // Both notifications collapse before the worker runs; serial still requires return before restart.
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;runtime.NotifySystemPower();
            current.Phase=0;current.Flags=3;current.PublicationRevision++;runtime.NotifySystemPower();
            Check(pending.Count==1&&rig.Device.Writes==writes,"native notification blocked or ran device work inline");Drain();
            Check(rig.Device.Writes==writes+2&&rig.Device.Raw==0x55,"coalesced pause was lost or restart duplicated");
            writes=rig.Device.Writes;runtime.NotifySystemPower();runtime.NotifySystemPower();Drain();
            Check(rig.Device.Writes==writes,"same serial Ready replayed saved policy");
            // Retire the old device ownership, then revoke the first resume
            // preflight with a newer receipt in the same Ready power cycle.
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            runtime.NotifySystemPower();Drain();Check(rig.Device.Raw==0xaa,"resume retry fixture did not return the old pause");
            writes=rig.Device.Writes;var savedPolicy=rig.Store.Data[Controller.SettingsFile];bool crossed=false;
            current.Phase=0;current.Flags=3;current.PublicationRevision++;
            provider.AfterRead=()=>{
                crossed=true;current.ObservedNotificationSequence++;current.PublicationRevision++;runtime.NotifySystemPower();
            };
            runtime.NotifySystemPower();pending.Dequeue()();
            Check(crossed&&rig.Device.Raw==0xaa&&rig.Device.Writes==writes&&pending.Count==1,"revoked resume preflight issued a write or lost its public follow-up");
            Drain();
            Console.WriteLine("RESUME_PREFLIGHT_SEQUENCE "+JsonSerializer.Serialize(new{crossed,writesBefore=writes,writesAfter=rig.Device.Writes,raw=rig.Device.Raw},Policy.Json));
            Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+1&&rig.Store.Data[Controller.SettingsFile]==savedPolicy,"current Ready did not continue the saved policy after a zero-action preflight");
            runtime.NotifySystemPower();Drain();Check(rig.Device.Writes==writes+1,"duplicate Ready replayed the continued policy");
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            runtime.NotifySystemPower();Drain();Check(rig.Device.Raw==0xaa,"budget fixture did not return old ownership");
            writes=rig.Device.Writes;int revokedPreflights=0;
            void RevokeResumePreflight()
            {
                revokedPreflights++;
                if(revokedPreflights<3)provider.AfterRead=RevokeResumePreflight;
                current.ObservedNotificationSequence++;current.PublicationRevision++;runtime.NotifySystemPower();
            }
            provider.AfterRead=RevokeResumePreflight;
            current.Phase=0;current.Flags=3;current.PublicationRevision++;
            runtime.NotifySystemPower();Drain();runtime.NotifySystemPower();Drain();tick!();
            Check(revokedPreflights==3&&rig.Device.Raw==0xaa&&rig.Device.Writes==writes&&!rig.Store.Data.ContainsKey(Controller.RecoveryFile),"Ready retries reset budget or retained unsubmitted ownership");
            var manual=PowerCall(runtime,"get");
            Check(manual.GetProperty("ok").GetBoolean()&&PowerCall(runtime,"set",fence:manual.GetProperty("fence").GetString(),target:80).GetProperty("ok").GetBoolean()&&rig.Device.Writes==writes+1&&rig.Device.Raw==0x55,"exhausted resume prevented current manual policy");
            Console.WriteLine("RESUME_PREFLIGHT_BUDGET "+JsonSerializer.Serialize(new{revokedPreflights,writesWhileRevoked=0,manualWrites=rig.Device.Writes-writes},Policy.Json));
            // Same diagnostic Ready, but the original native ingress still owns
            // an undelivered notification. No new writes until it is consumed.
            writes=rig.Device.Writes;current.Flags=5;current.ObservedNotificationSequence++;
            runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1,"pending native notification failed to return software ownership");
            writes=rig.Device.Writes;runtime.NotifySystemPower();runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes,"duplicate pending notification replayed cleanup");
            current.Flags=3;runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+1,"same-revision Ready failed to release pending hold");
            // The Ready edge can disappear while the original queued worker is
            // delayed. Its next read must reconcile the changed suspend serial.
            for(int cycle=0;cycle<20;cycle++)
            {
                writes=rig.Device.Writes;
                current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;runtime.NotifySystemPower();
                current.Phase=0;current.Flags=3;current.PublicationRevision++;
                Check(pending.Count==1,"one sleep cycle accumulated work items");Drain();
                Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+2,"missing Ready notification stranded or replayed policy");
                runtime.NotifySystemPower();Drain();
                Check(rig.Device.Writes==writes+2,"late Ready duplicated already reconciled cycle");
            }

            // Ready can arrive during the worker's read of the preceding Suspend.
            writes=rig.Device.Writes;
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            afterPowerRead=()=>{
                current.Phase=0;current.Flags=3;current.ObservedNotificationSequence++;current.PublicationRevision++;
                runtime.NotifySystemPower();runtime.NotifySystemPower();
                Check(pending.Count==0&&runtime.SystemPowerWorkRunning==1,"Ready bypassed the active worker");
            };
            runtime.NotifySystemPower();pending.Dequeue()();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1&&pending.Count==1,
                "running worker lost the newer Ready or resumed before finishing Suspend");
            Drain();
            Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+2&&runtime.SystemPowerWorkOutstanding==0,
                "coalesced Ready did not resume exactly once after the running worker returned");

            // The only Ready publication may arrive before the shared reader is coherent.
            writes=rig.Device.Writes;
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1,"policy did not return before the readback failure");
            current.Phase=0;current.Flags=3;current.PublicationRevision++;
            coherent=false;
            runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==writes+1&&runtime.SystemPowerWorkOutstanding==0,
                "failed shared readback resumed the policy or stranded a work item");
            coherent=true;
            tick!();tick!();
            Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+2&&pending.Count==0,
                "maintenance did not recover exactly once after the only Ready publication failed readback");

            // Both publications can be missed. The existing maintenance read
            // must still reconcile a complete cycle in the same generation.
            writes=rig.Device.Writes;
            var retainedGeneration=current.Generation;
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            current.Phase=0;current.Flags=3;current.ObservedNotificationSequence++;current.PublicationRevision++;
            Check(pending.Count==0&&rig.Device.Writes==writes,"unpublished cycle ran work before readback");
            tick!();
            Check(current.Generation==retainedGeneration&&rig.Device.Raw==0x55&&rig.Device.Writes==writes+2,
                "maintenance readback missed a complete same-generation sleep cycle or replayed policy");
            tick!();runtime.NotifySystemPower();Drain();
            Check(rig.Device.Writes==writes+2&&pending.Count==0&&runtime.SystemPowerWorkOutstanding==0,
                "late notification replayed the cycle already reconciled by maintenance");

            // A zero return must deny admission even if the callback leaves Ready bytes in the buffer.
            coherent=false;current.PublicationRevision++;runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa,"zero Reader return was interpreted as success");
            coherent=true;current.Flags=0;current.PublicationRevision++;runtime.NotifySystemPower();Drain();
            Check(rig.Device.Raw==0xaa,"unknown public power did not return owned pause");
            writes=rig.Device.Writes;runtime.PowerChanged(Microsoft.Win32.PowerModes.Resume);Drain();
            Check(rig.Device.Writes==writes,"raw OS Resume granted permission");
            var revision=current.PublicationRevision;current.Flags=3;current.PublicationRevision=1;runtime.NotifySystemPower();Drain();
            Check(rig.Device.Writes==writes,"stale Ready resumed policy");
            current.PublicationRevision=revision+1;runtime.NotifySystemPower();Drain();Check(rig.Device.Raw==0x55);
            var before=PowerCall(runtime,"get");writes=rig.Device.Writes;
            var savedSettings=rig.Store.Data[Controller.SettingsFile];
            var savedJournal=rig.Store.Data[Controller.RecoveryFile];
            provider.AfterRead=()=>{current.Generation++;current.SuspendSerial++;current.PublicationRevision++;runtime.NotifySystemPower();};
            var expired=PowerCall(runtime,"set",fence:before.GetProperty("fence").GetString(),target:70);
            Check(expired.TryGetProperty("error",out _)||!expired.GetProperty("ok").GetBoolean(),"old operation published success in new Ready");
            Check(rig.Device.Writes==writes,"old request wrote across public generation");
            Check(rig.Store.Data[Controller.SettingsFile]==savedSettings,"expired pre-read changed saved target");
            Check(rig.Store.Data[Controller.RecoveryFile]==savedJournal,"expired pre-read changed recovery ownership");
            Drain();
            // Ready supersedes a queue submission that is about to fail. With
            // no later request or timer, that exact notification must reach a worker.
            current.Phase=1;current.Flags=1;current.SuspendSerial++;current.PublicationRevision++;
            runtime.NotifySystemPower();Drain();Check(rig.Device.Raw==0xaa,"policy did not pause before queue rejection");
            writes=rig.Device.Writes;rejectQueues=1;
            onQueueRejection=()=>{current.Phase=0;current.Flags=3;current.PublicationRevision++;runtime.NotifySystemPower();};
            runtime.NotifySystemPower();
            Check(pending.Count==1&&rig.Device.Writes==writes,"Ready lost behind failed queue submission, or device resumed inline");
            Drain();
            Check(rig.Device.Raw==0x55&&rig.Device.Writes==writes+1,"superseding Ready did not resume saved policy exactly once");
            Check(runtime.SystemPowerWorkOutstanding==0&&runtime.SystemPowerWorkRunning==0,"queue rejection left outstanding work");
            // Queue failure cannot strand the coalescing latch; stop may precede a queued no-op.
            rejectQueues=2;int readsBeforeFailure=reads;
            runtime.NotifySystemPower();Check(!runtime.SystemPowerWorkPending&&pending.Count==0);
            runtime.NotifySystemPower();Check(!runtime.SystemPowerWorkPending&&pending.Count==0&&reads==readsBeforeFailure);
            runtime.NotifySystemPower();Check(runtime.SystemPowerWorkPending&&pending.Count==1);
            var stopped=PowerCall(runtime,"shutdown");Check(stopped.GetProperty("cleanupPending").GetBoolean()&&!stopped.GetProperty("cleanupCompleted").GetBoolean(),"queued callback must retain pending until it returns");
            reads=0;runtime.NotifySystemPower();runtime.PowerChanged(Microsoft.Win32.PowerModes.Resume);tick!();Drain();
            Check(reads==0&&owners==ownerCloses&&timerCloses==1&&eventCloses==1&&!runtime.SystemPowerWorkPending&&pending.Count==0,"late authority call, queued work or resource debt after shutdown");
            Check(PowerCall(runtime,"shutdown").GetProperty("cleanupCompleted").GetBoolean(),"returned callback did not complete shutdown");
            Console.WriteLine("COMMON_POWER_BOUNDARIES prepared-original-case: abi48, idle, missing-reader, coalesced-suspend, duplicate-ready, zero-return-unknown, unknown, raw-resume, stale-ready, generation-expiry, unchanged-persistence, ready-during-queue-failure, repeated-queue-failure, stopped-queue-drained");
        }
        finally{_=runtime.Shutdown();Drain();GC.KeepAlive(reader);GC.KeepAlive(native.Callback);}
    }

    static void MsiFinalWriteAdmission(string routeId,string edge)
    {
        foreach(var change in edge=="submitted"?new[]{"ready"}:new[]{"ready","batteryAbsent","suspend","shutdown","stable"})
        {
            var rig=new Rig(routeId);bool ready=true,present=true,fired=false,preparingSet=false;
            int opens=0;
            var legacy=routeId=="msi-claw-wmi"?new MsiFixture(edge=="template"?"missing-data":"direct"):null;
            var ap=routeId=="msi-claw-cg3em-ap"?new MsiApFixture():null;
            int Writes()=>legacy?.Writes??ap!.Writes;
            int Reads()=>legacy?.Reads??ap!.Reads;
            int Closes()=>legacy?.DisposeCalls??ap!.DisposeCalls;
            int Raw()=>legacy?.Raw??ap!.Packet[5];
            var setMethod=legacy is null?"Set_AP":"Set_Data";
            IChargeProvider Open(){opens++;return legacy is null?new MsiApProvider(ap!):new MsiProvider(legacy);}
            var controller=new Controller(rig.Id,rig.Store,_=>Open(),()=> (present,true,75),()=>ready);
            var before=controller.Read();Check(before.Ok&&Writes()==0,"MSI preflight failed");
            void AtReturn(string phase)
            {
                if(phase=="parameters/"+setMethod)preparingSet=true;
                bool atEdge=edge switch {
                    "read"=>phase=="read"&&Reads()==3,
                    "parameters"=>phase=="parameters/"+setMethod,
                    "template"=>phase=="template"&&preparingSet,
                    "submitted"=>phase=="write",
                    _=>false};
                if(fired||!atEdge)return;
                fired=true;
                if(change=="ready")ready=false;
                else if(change=="batteryAbsent")present=false;
                else if(change=="suspend")controller.Suspend();
                else if(change=="shutdown")controller.Shutdown();
            }
            if(legacy is not null)legacy.BeforeReturn=AtReturn;else ap!.BeforeReturn=AtReturn;
            var after=controller.Apply(before.Fence,60);
            var debt=rig.Store.Load<Recovery>(Controller.RecoveryFile);
            bool submitted=edge=="submitted",allowed=change=="stable"||submitted;
            var row=new {routeId,edge,change,fired,writes=Writes(),reads=Reads(),raw=Raw(),after.Ok,after.Verification,after.Reason,
                firmwareDebt=debt is {Software:false,OwnedRaw:null},opens,closes=Closes(),realHardwareCalls=0};
            Console.WriteLine(JsonSerializer.Serialize(row,Policy.Json));
            try
            {
                Check(fired,"MSI final edge not reached: "+edge);
                Check(Writes()==(allowed?1:0),"MSI expired pre-dispatch write reached firmware: "+routeId+"/"+edge+"/"+change);
                // The submitted case revokes Ready after the device receives the
                // packet. The readback cannot confirm or retire that transaction.
                bool confirmed=change=="stable";
                Check(after.Ok==confirmed,"MSI admission result inconsistent");
                Check(confirmed?debt is null:debt is {Software:false,OwnedRaw:null},"MSI firmware debt incorrectly cleared/created");
                if(submitted)Check(after.Verification=="unconfirmed"&&!rig.Store.Data.ContainsKey(Controller.SettingsFile),
                    "MSI committed a preference after Ready was lost");
                Check(Raw()==(allowed?0xbc:legacy is null?0xe4:0xd0),"MSI admission changed an unexpected byte");
                int writes=Writes();ready=true;present=true;controller.Resume();
                if(!confirmed)controller.StartSaved();
                Check(Writes()==writes,"MSI rejected or submitted write replayed after Ready");
                Check(opens==Closes(),"MSI endpoints not returned");
                if(legacy is not null)Check(legacy.Bags.All(b=>b.Disposed),"MSI WMI objects leaked");
            }
            finally{controller.Shutdown();}
            Check(opens==Closes(),"MSI shutdown leaked endpoints");
            msiAdmissionResults.Add(new {routeId,edge,change,fired,writes=Writes(),raw=Raw(),opens,closes=Closes(),
                allOwnedEndpointsReturned=opens==Closes(),noReplayAfterReady=true,realHardwareCalls=0});
        }
    }


    static void SharedNotificationSequenceBoundaries(bool missingOnly=false)
    {
        foreach(var change in missingOnly?new[]{"missing"}:new[]{"sequence","coalesced","revision"})
        {
            var native=new PackedFacts{Value=PackedFacts.Pack()};
            var current=new SharedSystemPowerV1{Size=48,Version=1,Generation=10,PublicationRevision=1,ObservedNotificationSequence=9,SuspendSerial=1,Flags=3};
            NativeSystemPowerReader.Callback reader=(ref SharedSystemPowerV1 value,uint bytes)=>{Check(bytes==48);value=current;return 1;};
            var address=((ulong)System.Runtime.InteropServices.Marshal.GetFunctionPointerForDelegate(reader)).ToString(System.Globalization.CultureInfo.InvariantCulture);
            var pending=new Queue<Action>();int ownerStops=0,timerStops=0,eventStops=0;Action? tick=null;
            var rig=new Rig("ayaneo-cec-bypass");var provider=new SystemPowerBoundaryProvider(rig.Device);
            var runtime=new InProcessRuntime(useSharedSystemPower:true,queueSystemPower:pending.Enqueue,
                acquireOwner:()=>new PowerToken(()=>ownerStops++),schedule:(work,_)=>{tick=work;return new PowerToken(()=>timerStops++);},
                subscribe:(_,_)=>new PowerToken(()=>eventStops++),
                createPowerDomains:(_,_,ready,power)=>new HostDomainRouter(()=>new Controller(rig.Id,rig.Store,_=>provider,power,ready),_=>throw new Exception("unexpected display"),ready));
            void Drain(){while(pending.Count!=0)pending.Dequeue()();}
            try
            {
                var first=PowerCall(runtime,"get",native.Address.ToString(),true,systemPointer:address);Drain();
                Check(first.GetProperty("ok").GetBoolean(),"sequence initial get failed");
                Check(PowerCall(runtime,"set",fence:first.GetProperty("fence").GetString(),target:80).GetProperty("ok").GetBoolean(),"sequence initial set failed");
                var before=PowerCall(runtime,"get");int writes=rig.Device.Writes;
                var settings=rig.Store.Data[Controller.SettingsFile];var journal=rig.Store.Data[Controller.RecoveryFile];
                provider.AfterRead=()=>{
                    current.PublicationRevision++;
                    if(change!="revision")current.ObservedNotificationSequence++;
                    if(change=="coalesced"){current.Flags=5;runtime.NotifySystemPower();current.Flags=3;}
                    if(change!="missing")runtime.NotifySystemPower();
                };
                var result=PowerCall(runtime,"set",fence:before.GetProperty("fence").GetString(),target:95);
                bool accepted=result.TryGetProperty("ok",out var ok)&&ok.GetBoolean();
                Check(accepted==(change=="revision"),"in-flight request accepted a new public notification sequence");
                Check(rig.Device.Writes==writes+(change=="revision"?1:0),"old request wrote across public notification sequence");
                if(change!="revision"){
                    Check(rig.Store.Data[Controller.SettingsFile]==settings&&rig.Store.Data[Controller.RecoveryFile]==journal,"sequence expiry changed saved policy or journal");
                    if(change=="missing"){Check(pending.Count==0,"missing notification queued work");tick!();}
                    else Drain();
                    Check(rig.Device.Writes==writes,"sequence-only Ready replayed healthy software policy");
                    var fresh=PowerCall(runtime,"get");Check(fresh.GetProperty("ok").GetBoolean(),"current Ready did not rebind sequence");
                    Check(PowerCall(runtime,"set",fence:fresh.GetProperty("fence").GetString(),target:95).GetProperty("ok").GetBoolean(),"new current request remained locked after sequence change");
                    Check(rig.Device.Writes==writes+1,"new exact request duplicated or lost its write");
                }else{Drain();Check(rig.Device.Writes==writes+1,"revision-only change replayed policy");}
                Console.WriteLine("NOTIFICATION_SEQUENCE "+JsonSerializer.Serialize(new{change,accepted,finalSequence=current.ObservedNotificationSequence,writesBefore=writes,writesAfter=rig.Device.Writes,realHardwareCalls=0},Policy.Json));
            }
            finally
            {
                _=runtime.Shutdown();Drain();var closed=PowerCall(runtime,"shutdown");
                Check(closed.GetProperty("cleanupCompleted").GetBoolean()&&!runtime.SystemPowerWorkPending&&runtime.SystemPowerWorkOutstanding==0&&runtime.SystemPowerWorkRunning==0,"sequence worker cleanup incomplete");
                Check(ownerStops==1&&timerStops==1&&eventStops==1&&pending.Count==0,"sequence owned resources not returned");
                tick?.Invoke();runtime.NotifySystemPower();Check(pending.Count==0,"sequence stopped runtime revived");
                GC.KeepAlive(reader);GC.KeepAlive(native.Callback);
            }
        }
    }

    static void Main(string[] args)
    {
        if(args.Length==4&&args[0]=="--case"&&args[1]=="in process controller uses shared native power and seals callback on shutdown"&&args[2]=="--part"&&
           args[3] is "resume-preflight-read-recovery" or "resume-preflight-read-budget" or "resume-preflight-final-read" or "resume-preflight-user-off"
               or "maintenance-admission-recovery" or "maintenance-admission-user-off" or "maintenance-admission-budget"){
            Test(args[1],()=>SharedSystemPowerBoundaries(args[3]));
            Console.WriteLine($"Selected case part={args[3]}; groups={count}; assertions={assertions}; realHardwareCalls=0.");return;
        }
        if(args.Length==4&&args[0]=="--case"&&args[1]=="in process controller uses shared native power and seals callback on shutdown"&&args[2]=="--part"&&(args[3]=="notification-sequence"||args[3]=="notification-sequence-missing")){
            bool onlyMissing=args[3]=="notification-sequence-missing";Test(args[1],()=>SharedNotificationSequenceBoundaries(onlyMissing));
            Console.WriteLine($"Selected case count={count}.");Console.WriteLine($"Selected case assertions={assertions}.");
            Console.WriteLine("NOTIFICATION_SEQUENCE_SUMMARY "+JsonSerializer.Serialize(new{groups=count,assertions,scenarios=onlyMissing?1:3,realHardwareCalls=0,oldSharedBoundaryGroupsExecuted=0},Policy.Json));return;
        }

        if(args.Length==5&&args[0]=="--case"&&args[1]=="in process controller uses shared native power and seals callback on shutdown"&&args[2]=="--part"&&args[3]=="hardening"){ChargeHardeningFixture.Run(args[4]);return;}
        if(args.Length==3&&args[0]=="--software-policy-starvation")
        {
            if(!SoftwarePolicyStarvationFixture.Names.Contains(args[1],StringComparer.Ordinal))
            {Console.Error.WriteLine("FAIL unknown software policy starvation scenario; executed=0");Environment.ExitCode=2;return;}
            SoftwarePolicyStarvationFixture.Run(args[1],args[2]);return;
        }
        if(args.Length==1&&args[0]=="--operation-admission"){InProcessFixture.RunOperationAdmission();return;}
        if(args.Length==1&&args[0]=="--in-process"){InProcessFixture.Run();return;}
        if(args.Length!=0)
        {
            bool lifecyclePart=args.Length==4&&args[0]=="--case"&&args[1]=="Super X checked dual transport and cleanup ownership"&&args[2]=="--part"&&args[3]=="lifecycle";
            bool msiResult=args.Length==4&&args[0]=="--case"&&args[1].StartsWith("MSI final write admission: ",StringComparison.Ordinal)&&args[2]=="--result";
            if((args.Length!=2&&!lifecyclePart&&!msiResult)||args[0]!="--case"||string.IsNullOrWhiteSpace(args[1]))
            {
                Console.Error.WriteLine("FAIL invalid arguments; use no arguments, --in-process or --case <exact existing Test name>; count=0.");
                Environment.ExitCode=1;return;
            }
            selectedCase=args[1];selectedPart=lifecyclePart?"lifecycle":null;
            selectedResultPath=msiResult?Path.GetFullPath(args[3]):null;
        }
        Test("native shared power packed facts preserve unknown battery and AC DC",()=>{
            var source=new PackedFacts();var reader=new NativePowerReader();
            Check(reader.Read()==(false,false,(int?)null)&&source.Reads==0,"unbound reader collected facts");
            reader.Bind(PowerEnvelope(source.Address.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            Check(source.Reads==0,"registration sampled native facts");
            var samples=new (ulong Packed,(bool Present,bool Ac,int? Percent) Expected)[]
            {
                (PackedFacts.Pack(readable:false),(false,false,null)),
                (PackedFacts.Pack(known:false),(false,false,null)),
                (PackedFacts.Pack(batteryKnown:false),(false,false,null)),
                (PackedFacts.Pack(hasBattery:false),(false,true,null)),
                (PackedFacts.Pack(hasBattery:false,ac:false),(false,false,null)),
                (PackedFacts.Pack(percent:255),(true,true,null)),
                (PackedFacts.Pack(percent:101),(true,true,null)),
                (PackedFacts.Pack(percent:0),(true,true,0)),
                (PackedFacts.Pack(percent:100),(true,true,100)),
                (PackedFacts.Pack(ac:false,percent:65),(true,false,65)),
                (PackedFacts.Pack(percent:65)|(1UL<<63)|(1UL<<7),(true,true,65))
            };
            foreach(var sample in samples)
            {
                source.Value=sample.Packed;int before=source.Reads;
                Check(reader.Read()==sample.Expected,"packed flags/percent were guessed");
                Check(source.Reads==before+1,"one consumer read did not equal one native cached read");
            }
            int reads=source.Reads;reader.Stop();
            Check(reader.Read()==(false,false,(int?)null)&&source.Reads==reads,"stopped reader entered native callback");
            GC.KeepAlive(source.Callback);
        });
        Test("OneX Mini Pro power admission distinguishes unknown from absent",()=>{
            var rig=new Rig(EcProvider.X2MiniProRouteId);
            var source=new PackedFacts();var reader=new NativePowerReader();
            reader.Bind(PowerEnvelope(source.Address.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            var controller=new Controller(rig.Id,rig.Store,_=>{rig.Opens++;return rig.Device;},reader.Read,
                batteryPresentForAdmission:reader.BatteryPresentForAdmission);
            foreach(var (packed,reason) in new[]{
                (PackedFacts.Pack(readable:false),"系统电源状态暂不可读"),
                (PackedFacts.Pack(known:false),"供电来源暂时未知"),
                (PackedFacts.Pack(batteryKnown:false),"内置电池状态暂时未知"),
                (PackedFacts.Pack(hasBattery:false),"未检测到内置电池")})
            {
                source.Value=packed;
                var state=controller.Read();
                Check(!state.Ok&&!state.Supported&&state.Reason==reason,state.Reason);
                Check(rig.Opens==0);
            }
            source.Value=PackedFacts.Pack(percent:75);
            var recovered=controller.Read();
            Check(recovered.Ok&&recovered.Supported&&rig.Opens==1,recovered.Reason);
            reader.Stop();GC.KeepAlive(source.Callback);
        });
        Test("native shared power binding is immutable and never samples",()=>{
            var source=new PackedFacts();var other=new PackedFacts();var reader=new NativePowerReader();
            static void Reject(NativePowerReader target,JsonElement envelope)
            {
                try{target.Bind(envelope);throw new Exception("invalid binding accepted");}catch(IOException){}
            }
            Reject(reader,JsonSerializer.SerializeToElement(new {}));
            foreach(object? invalid in new object?[]{null,true,0,-1,1.5,"","0","-1","+1"," 1","0x","0x0","18446744073709551616","18446744073709551615"})
                Reject(reader,PowerEnvelope(invalid));
            using(var duplicate=JsonDocument.Parse("{\"nativePowerReader\":0,\"nativePowerReader\":0}"))Reject(reader,duplicate.RootElement);
            reader.Bind(PowerEnvelope(source.Address.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            reader.Bind(PowerEnvelope("0x"+source.Address.ToString("x")));
            reader.Bind(PowerEnvelope("0X"+source.Address.ToString("X")));
            reader.Bind(PowerEnvelope(source.Address));
            reader.Bind(JsonSerializer.SerializeToElement(new {}));
            Reject(reader,PowerEnvelope(other.Address.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            Check(source.Reads==0&&other.Reads==0,"binding or rebinding invoked a collector");
            source.Value=PackedFacts.Pack();Check(reader.Read()==(true,true,(int?)90));
            reader.Stop();Reject(reader,PowerEnvelope(source.Address));
            Check(reader.Read()==(false,false,(int?)null)&&source.Reads==1&&other.Reads==0);
            GC.KeepAlive(source.Callback);GC.KeepAlive(other.Callback);
        });
        Test("in process controller uses shared native power and seals callback on shutdown",()=>{
            var source=new PackedFacts{Value=PackedFacts.Pack()};var other=new PackedFacts();
            var rig=new Rig("ayaneo-cec-bypass");
            int owners=0,domains=0,timers=0,subscriptions=0,timerStops=0,eventStops=0;
            Action? lateTick=null;Action<Microsoft.Win32.PowerModes>? powerEvent=null;
            Func<(bool Present,bool Ac,int? Percent)>? consumedPower=null;
            var runtime=new InProcessRuntime(
                schedule:(tick,_)=>{timers++;lateTick=tick;return new PowerToken(()=>timerStops++);},
                subscribe:(power,_)=>{subscriptions++;powerEvent=power;return new PowerToken(()=>eventStops++);},
                acquireOwner:()=>{owners++;return new PowerToken();},
                createPowerDomains:(_,_,ready,power)=>
                {
                    domains++;consumedPower=power;
                    return new HostDomainRouter(()=>new Controller(rig.Id,rig.Store,_=>rig.Device,power),
                        _=>throw new Exception("unexpected display domain"),ready);
                });
            try
            {
                _=PowerCall(runtime,"hello",source.Address.ToString(),true);
                Check(source.Reads==0&&owners==0&&domains==0&&timers==0&&subscriptions==0);
                Check(PowerCall(runtime,"get").TryGetProperty("error",out _));
                Check(source.Reads==0&&owners==0&&domains==0,"missing registration reached owner/domain");
                var first=PowerCall(runtime,"get",source.Address.ToString(),true);
                Check(first.GetProperty("ok").GetBoolean()&&first.GetProperty("batteryPresent").GetBoolean());
                var applied=PowerCall(runtime,"set",fence:first.GetProperty("fence").GetString(),target:80);
                Check(applied.GetProperty("ok").GetBoolean()&&rig.Device.Raw==0x55,"AC fact did not pause fake charge");
                source.Value=PackedFacts.Pack(ac:false);lateTick!();
                Check(rig.Device.Raw==0xaa,"DC fact did not resume fake charge");
                source.Value=PackedFacts.Pack();lateTick!();
                Check(rig.Device.Raw==0x55,"AC change was not consumed by existing tick");
                int before=source.Reads;
                Check(PowerCall(runtime,"get",other.Address.ToString(),true).TryGetProperty("error",out _));
                Check(source.Reads==before&&other.Reads==0,"different binding reached a consumer");
                Check(PowerCall(runtime,"get","0x"+source.Address.ToString("X"),true).GetProperty("ok").GetBoolean());
                source.Value=PackedFacts.Pack(known:false);
                var unknown=PowerCall(runtime,"get");
                Check(!unknown.GetProperty("batteryPresent").GetBoolean()&&!unknown.GetProperty("ok").GetBoolean());
                source.Value=PackedFacts.Pack(hasBattery:false);
                Check(!PowerCall(runtime,"get").GetProperty("batteryPresent").GetBoolean());
                Check(consumedPower!()==(false,true,(int?)null));
                source.Value=PackedFacts.Pack();
                Check(owners==1&&domains==1&&timers==1&&subscriptions==1,"binding started extra runtime work");
                before=source.Reads;var stopped=PowerCall(runtime,"shutdown");
                Check(stopped.GetProperty("cleanupCompleted").GetBoolean());
                Check(consumedPower!()==(false,false,(int?)null));
                lateTick!();powerEvent!(Microsoft.Win32.PowerModes.Resume);
                Check(PowerCall(runtime,"get",source.Address.ToString(),true).TryGetProperty("error",out _));
                Check(source.Reads==before&&other.Reads==0,"shutdown/late callback entered native reader");
                Check(timerStops==1&&eventStops==1,"existing monitoring was not disposed");
            }
            finally{_=runtime.Shutdown();GC.KeepAlive(source.Callback);GC.KeepAlive(other.Callback);}
            // Exercise the production default before any identity/WMI/owner path.
            var production=new InProcessRuntime(acquireOwner:()=>throw new Exception("missing reader acquired owner"));
            try{Check(PowerCall(production,"get").GetProperty("error").GetString()!.Contains("nativePowerReader"));}
            finally{_=production.Shutdown();}
            SharedSystemPowerBoundaries();
            SharedSystemPowerBoundaries("maintenance-admission-recovery");
            SharedSystemPowerBoundaries("maintenance-admission-user-off");
            SharedSystemPowerBoundaries("maintenance-admission-budget");
        });
        Test("standalone power fallback caches no battery until power events",()=>{
            int collects=0;
            (bool Present,bool Ac,int? Percent) sample=(false,true,null);
            var cache=new PowerFactsCache(()=>{collects++;return sample;});
            for(int i=0;i<100;i++)Check(cache.Read()==(false,true,(int?)null));
            Check(collects==1,"no-battery steady state resampled Windows facts");
            sample=(true,false,42);cache.PowerChanged(Microsoft.Win32.PowerModes.StatusChange);
            cache.PowerChanged(Microsoft.Win32.PowerModes.StatusChange);
            Check(collects==1,"event eagerly sampled facts");
            Check(cache.Read()==sample&&collects==2);
            for(int i=0;i<100;i++)Check(cache.Read()==sample);
            Check(collects==2,"battery steady state resampled Windows facts");
            sample=(false,false,null);cache.PowerChanged(Microsoft.Win32.PowerModes.Resume);
            Check(collects==2&&cache.Read()==sample&&collects==3);
            for(int i=0;i<100;i++)Check(cache.Read()==sample);
            Check(collects==3,"unknown steady state resampled Windows facts");
            cache.PowerChanged(Microsoft.Win32.PowerModes.Suspend);sample=(true,true,67);
            Check(collects==3,"suspend eagerly sampled facts");
            // Existing standalone resume consumers can run before our own event handler.
            Check(cache.Read()==sample&&collects==4,"resume consumer reused pre-suspend facts");
            cache.PowerChanged(Microsoft.Win32.PowerModes.Resume);
            Check(collects==4&&cache.Read()==sample&&collects==5);
        });
        Test("Super X checked dual transport and cleanup ownership",()=>{
            if(selectedPart=="lifecycle")
            {
                Console.WriteLine("Selected child part=lifecycle; prior identity/UMA/transport not executed in this invocation.");
                _=SuperXChargeLifecycleFixture.Run();return;
            }
            _=SuperXChargeIdentityFixture.Run();
            _=SuperXUmaChargeReaderFixture.Run();
            _=SuperXChargeTransportFixture.Run();
            _=SuperXChargeLifecycleFixture.Run();
        });
        Test("OneX firmware rejection records observed facts without opening providers",()=>{
            _=OneXFieldFeedbackFixture.Run();
        });
        Test("OneX bounded firmware families and independent observations",()=>{
            var id=Rig.X2MiniProFieldIdentity();var route=Policy.Resolve(id)!;
            var same=id with{Bios="0.23"};
            var next=id with{Bios="0.26",EcMinor=14};
            var ports=new Ports(0x04e5,90);int opens=0;bool present=true;
            var store=new MemoryStore();
            Controller New(Identity i)=>new(i,store,r=>new EcProvider(r,direct=>{Check(direct);opens++;return ports;}),()=>(present,true,80));
            foreach(var wrong in new[]{next with{Processor="Intel(R) Arc(TM) G3"},next with{Bios="0.25"},
                next with{EcMinor=15},next with{EcMinor=255},next with{EcMajor=1},next with{Bios="0.35"},
                next with{Bios="0.26 ES"},next with{BoardProduct="ONEXPLAYER X2"},next with{Manufacturer="AOKZOE"},
                next with{SystemProduct="ONEXPLAYER APEX AIR"},same with{Bios="1.23"}})
            {
                Check(Policy.ClassifyFirmware(route,wrong)==Policy.Compatibility.None);
                var bad=New(wrong);var denied=bad.ReadForGet(null);
                Check(!denied.Supported&&!bad.ApplyFromSettings(denied.Fence,80,null).Ok&&opens==0);bad.Shutdown();
            }
            Check(Policy.ClassifyFirmware(route,same)==Policy.Compatibility.SameEc);
            var c=New(same);var read=c.ReadForGet(null);
            Check(read.Supported&&read.Verification=="probe-readback"&&!c.Apply(read.Fence,85).Ok&&ports.Writes==0);
            Check(c.ApplyFromSettings(read.Fence,85,null).Ok&&ports.Writes==1);c.Shutdown();
            Check(Policy.ClassifyFirmware(route,next)==Policy.Compatibility.AdjacentEc);
            c=New(next);c.StartSaved();
            var first=c.ReadForGet(null,true);
            Check(!first.Supported&&first.Verification=="probe-observe"&&first.Choices.Length==0);
            Check(!c.ApplyFromSettings(first.Fence,80,null).Ok&&ports.Writes==1);
            ports.Value=95;Check(!c.Read().Supported&&!c.ReadForGet(null).Supported);
            c.Suspend();c.Resume();Check(!c.ReadForGet(null,true).Supported);
            present=false;Check(!c.ReadForGet(null,true).Supported);present=true;ports.Value=80;
            Check(!c.ReadForGet(null,true).Supported);
            ports.Value=255;Check(!c.ReadForGet(null,true).Ok);
            ports.Value=85;Check(!c.ReadForGet(null,true).Supported);
            ports.Value=95;var ready=c.ReadForGet(null,true);
            Check(ready.Supported&&ready.Verification=="probe-readback"&&ports.Writes==1);
            Check(!c.Apply(ready.Fence,80).Ok&&ports.Writes==1);
            Check(c.ApplyFromSettings(ready.Fence,80,null).Ok&&ports.Writes==2);
            c.Shutdown();ports.Value=100;c=New(next);c.StartSaved();
            Check(ports.Value==80&&ports.Writes==3);c.Shutdown();
        });
        Test("OneX X2 Mini Pro paired firmware admission",()=>{
            var baseline=Rig.X2MiniProFieldIdentity();
            var route=Policy.Resolve(baseline)!;
            var candidates=new[]{baseline with{Bios="0.20",EcMajor=3,EcMinor=15},baseline with{Bios="0.25",EcMinor=13}};
            foreach(var id in candidates)
            {
                var store=new MemoryStore();var io=new Ports(0x04e5,80);
                int opens=0;bool present=true;
                Controller New(Identity device)=>new(device,store,r=>new EcProvider(r,direct=>{
                    Check(direct);opens++;return io;
                }),()=>(present,true,74));
                var c=New(id);
                Check(Policy.RequiresThresholdProbe(route,id)&&!Policy.FirmwareAllowed(route,id));
                present=false;Check(!c.Read().Ok&&opens==0);present=true;
                io.BeforeRead=()=>present=false;
                Check(!c.Read().Ok&&opens==1&&io.Writes==0,"battery loss after first sample");
                present=true;
                int reads=0;
                io.BeforeRead=()=>{if(++reads==2)io.Value=85;};
                var unstable=c.Read();
                Check(!unstable.Ok&&!unstable.Supported&&reads==2&&io.Writes==0,"two different valid thresholds");
                io.BeforeRead=null;io.Value=80;opens=0;
                var s=c.ReadForGet(null);
                Check(s.Ok&&s.CurrentLimit==80&&s.Verification=="probe-readback"&&opens==2&&io.Writes==0);
                Snapshot Set(bool manual,int target,string fence)=>YeManBatteryHost.Program.DispatchBattery(c,
                    JsonSerializer.SerializeToElement(new{op="set",fence,target,settingsApply=manual}));
                Check(!Set(false,85,s.Fence).Ok&&io.Writes==0);
                Check(!Set(true,80,s.Fence).Ok&&io.Writes==0&&store.Data.Count==0);
                io.Value=95;
                Check(!Set(true,85,s.Fence).Ok&&io.Writes==0);
                foreach(byte bad in new byte[]{0,49,81,101,255}){
                    io.Value=bad;Check(!c.Read().Ok&&io.Writes==0);
                }
                io.Value=90;
                var result=Set(true,85,c.Read().Fence);
                Check(result.Ok&&result.CurrentLimit==85&&result.Verification=="readback"&&io.Writes==1);
                c.Shutdown();
                io.Value=100;c=New(id);c.StartSaved();Check(io.Writes==2&&io.Value==85);
                c.Shutdown();
                c=New(candidates.Single(x=>x!=id));c.StartSaved();
                Check(io.Writes==2&&c.Read().Verification=="probe-readback");
                c.Shutdown();
                store.Data.Clear();
                store.Save(Controller.SettingsFile,new Preference(1,id.Key,route.RouteId,70,true));
                c=New(id);c.StartSaved();Check(io.Writes==2);
                io.IgnoreWrite=true;
                Check(!Set(true,95,c.Read().Fence).Ok&&io.Writes==3);
                Check(store.Load<Preference>(Controller.SettingsFile)?.ThresholdWriteVerified==false);
                c.Shutdown();
                store.Data.Clear();io.IgnoreWrite=false;
                c=New(id);
                store.FailSave=Controller.SettingsFile;
                Check(!Set(true,95,c.Read().Fence).Ok&&io.Writes==4&&io.Value==95);
                Check(!store.Data.ContainsKey(Controller.SettingsFile)&&store.Data.ContainsKey(Controller.RecoveryFile));
                c.Shutdown();store.FailSave=null;
                io.Value=100;c=New(id);c.StartSaved();
                Check(io.Writes==4&&io.Value==100,"a failed preference save must not enable replay");
                c.Shutdown();
            }
            foreach(var id in new[]{baseline with{Bios="0.25"},baseline with{Bios="0.20",EcMinor=15},
                candidates[0] with{Bios="0.25"},candidates[1] with{Bios="0.20"},
                candidates[0] with{Bios="0.20.1"},candidates[0] with{EcMajor=255},
                candidates[1] with{SystemProduct="ONEXPLAYER 3"},candidates[0] with{Manufacturer="AOKZOE"}})
            {
                int opens=0;
                var c=new Controller(id,new MemoryStore(),r=>{opens++;return new Fake(r);},()=>(true,true,70));
                var read=c.Read();
                Check(!read.Supported&&!c.ApplyFromSettings(read.Fence,80,null).Ok&&opens==0);
                c.Shutdown();
            }
        });
        Test("OneX X2 Mini Pro exact field route and EC threshold readback",()=>{
            var id=Rig.X2MiniProFieldIdentity();
            var binding=Policy.ResolveCapability(id);
            Check(binding?.Descriptor.DeviceId=="ymcc.device.OneXPlayerX2MiniPro"&&binding.Consumer.RouteId==EcProvider.X2MiniProRouteId);
            var route=binding!.Consumer;
            Check(route.Choices.SequenceEqual(Enumerable.Range(10,11).Select(n=>n*5))&&!route.Software);
            using(var production=Providers.Open(route,"unused",id))Check(production is EcProvider&&production.CanReadLimit);
            var io=new Ports(0x04e5,80);
            var opens=0;
            var store=new MemoryStore();
            EcProvider Provider(Route r)=>new(r,direct=>{Check(direct,"X2 Mini Pro must not use the ACPI/X2 WMI transport");opens++;return io;});
            Controller New(Identity candidate,MemoryStore memory)=>new(candidate,memory,r=>Provider(r),()=> (true,true,70));
            var controller=New(id,store);
            var first=controller.Read();
            Check(first.Ok&&first.Supported&&first.CurrentLimit==80&&opens==1&&io.Writes==0);
            foreach(var value in new[]{1,45,83,105})Check(!controller.Apply(first.Fence,value).Ok&&io.Writes==0);
            var result=controller.Apply(first.Fence,85);
            Check(result.Ok&&result.CurrentLimit==85&&result.Verification=="readback"&&io.Value==85&&io.Writes==1);
            io.IgnoreWrite=true;
            var unchanged=controller.Apply(result.Fence,90);
            Check(!unchanged.Ok&&io.Value==85&&io.Writes==2,"unconfirmed EC write reported success");
            controller.Shutdown();

            var countBefore=opens;
            foreach(var wrong in new[]{id with {Bios="0.99"},id with {EcMajor=255},id with {EcMinor=13},
                id with {BoardProduct="ONEXPLAYER X2Mini"},id with {SystemProduct="ONEXPLAYER 3"},
                id with {SystemProduct=""},id with {Manufacturer="Other"},id with {BoardProduct="ONEXPLAYER APEX",SystemProduct="ONEXPLAYER APEX"}}){
                var rejected=New(wrong,new());
                var read=rejected.Read();
                Check(!read.Ok&&!read.Supported&&!rejected.Apply(read.Fence,80).Ok);
                rejected.Shutdown();
            }
            Check(opens==countBefore&&io.Writes==2);
            io.IgnoreWrite=false;
            using var provider=Provider(route);
            void Denied(Action action){try{action();throw new Exception("unconfirmed write admitted");}catch(IOException){}}
            var before=provider.Read();
            Denied(()=>provider.Write(90,before,()=>throw new IOException("power revoked")));
            io.Value=95;
            Denied(()=>provider.Write(90,before));
            io.Value=255;
            Denied(()=>{_=provider.Read();});
            Check(io.Writes==2);
        });
        Test("GPDTool exact boards and checked EC charge transactions",GpdChargeFixture.Run);
        Test("unified catalog selects every exact actual battery rule and trusted receipt",()=>{
            Check(Policy.Routes.Length==49);
            foreach(var route in Policy.Routes)foreach(var value in route.Identity.Values){
                var id=route.RouteId==EcProvider.X2MiniProRouteId?Rig.X2MiniProFieldIdentity():new Identity(route.Identity.Manufacturers[0],route.Identity.Field=="boardProduct"?value:"board",route.Identity.Field=="systemProduct"?value:"system","HX 370","2.10",2,route.RouteId=="gpd-win-mini-2025"?7:80);
                var binding=Policy.ResolveCapability(id);Check(binding is not null&&ReferenceEquals(binding.Consumer,route));
                Check(binding!.Descriptor.Provider==route.RouteId&&binding.Descriptor.DeviceClass==route.Identity.DeviceClass);
                var isFrozen=YeManFanBackend.Capabilities.HcDeviceCapabilityCatalog.Devices.Any(d=>d.ConsumerClass=="HandheldCompanion.Devices."+route.Identity.DeviceClass);
                Check(binding.Descriptor.Origin==(isFrozen?"frozen-HC-identity":"reviewed-native-extension"));
                Check(binding.Descriptor.DeviceId==(isFrozen?"hc.device.":"ymcc.device.")+route.Identity.DeviceClass);
                var store=new MemoryStore();var fake=new Fake(route);var c=new Controller(id,store,_=>fake,()=> (true,true,90));var result=c.Read();
                Check(result.Ok&&result.Supported&&fake.Reads>0,"selected rule did not reach actual controller/provider read");
                var applied=c.Apply(result.Fence,80);Check(applied.Ok&&fake.Writes>0,"selected rule did not reach actual controller/provider write");
                c.Shutdown();if(route.Software)Check(fake.Raw==(route.RouteId=="ayaneo-ceii-bypass"?0x65:0xaa),"software bypass was not restored on shutdown");
                Check(result.CapabilityId==binding.Descriptor.DeviceId&&result.CapabilityRuleId==binding.Descriptor.RuleId);
                Check(result.CapabilityDeclaredByFrozenHc==binding.Descriptor.DeclaredByFrozenHc);
                Check(result.CapabilityCatalogSha256==YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.CatalogSha256);
                var opens=0;var unknown=id with {Manufacturer="Unreviewed Vendor"};var rejected=new Controller(unknown,new MemoryStore(),_=>{opens++;return fake;},()=> (true,true,70));Check(!rejected.Read().Supported&&opens==0);
            }
            Check(Policy.Resolve(new("SUIPLAY","SUIPlay 0X1","","","",1,80)) is null,"research-only inherited protocol was enabled");
            var wrongCpu=new Identity("GPD","G1617-02","","HX 365","2.10",2,7);Check(Policy.Resolve(wrongCpu) is null);
        });
        Test("unified catalog rejects stale document and mismatched consumer registration",()=>{
            var hash=YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.RuleDocumentSha256;
            bool Reject(Action run){try{run();return false;}catch(InvalidOperationException){return true;}}
            Check(Reject(()=>YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.Bind(new string('0',64),Policy.Routes,r=>r.RouteId,r=>r.Identity.DeviceClass)));
            Check(Reject(()=>YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.Bind(hash,Policy.Routes.Skip(1).ToArray(),r=>r.RouteId,r=>r.Identity.DeviceClass)));
            var copied=Policy.Routes.ToArray();copied[0]=copied[1];Check(Reject(()=>YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.Bind(hash,copied,r=>r.RouteId,r=>r.Identity.DeviceClass)));
            copied=Policy.Routes.ToArray();var d=YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.Bind(hash,copied,r=>r.RouteId,r=>r.Identity.DeviceClass);copied[0]=copied[1];Check(ReferenceEquals(d.Bindings[0].Consumer,Policy.Routes[0]));
        });
        Test("runtime contract rejects old, mixed and malformed clients before dispatch",()=>{
            using var good=JsonDocument.Parse(JsonSerializer.Serialize(new {protocol=RuntimeContract.Protocol,sourceId=RuntimeContract.SourceId}));
            RuntimeContract.Validate(good.RootElement);
            foreach(var text in new[]{"{}","[]","null","{\"protocol\":\"2\"}","{\"protocol\":2,\"sourceId\":false}","{\"protocol\":1,\"sourceId\":\"old\"}","{\"protocol\":2,\"sourceId\":\"old\"}"}){
                using var bad=JsonDocument.Parse(text);bool rejected=false;
                try{RuntimeContract.Validate(bad.RootElement);}catch(IOException){rejected=true;}
                Check(rejected,"mismatched runtime admitted");
            }
            var identity=JsonSerializer.SerializeToElement(RuntimeContract.Identity(),Policy.Json);
            Check(identity.GetProperty("sourceId").GetString()==RuntimeContract.SourceId);
            Check(identity.GetProperty("implementation").GetString()=="in-process-60s-msi-cg3em-ap-v1");
        });
        Test("exact family identity, no brand fallback",()=>{
            foreach(var route in Policy.Routes)foreach(var name in route.Identity.Values){var id=new Identity(route.Identity.Manufacturers[0],route.Identity.Field=="boardProduct"?name:"",route.Identity.Field=="systemProduct"?name:"","HX 370","2.10",2,7);Check(Policy.Resolve(id)?.RouteId==route.RouteId);}
            foreach(var name in new[]{"ONEXPLAYER X2","ONEXPLAYER X2Mini","ONEXPLAYER 3","unknown"})Check(Policy.Resolve(new("ONE-NETBOOK",name,"","","",1,80)) is null);
            Check(Policy.Resolve(new("AOKZOE","AOKZOE A1X","","","",1,80)) is null);
            // Fixed newer X2 returns IsBatteryProtectionSupported=false. Exercise the
            // actual controller, not just the route table: neither identity field may
            // borrow X1/OXP3 charging, even when a battery and AC are present.
            var inert=new Rig();
            foreach(var manufacturer in new[]{"ONE-NETBOOK","ONE-NETBOOK TECHNOLOGY CO., LTD."})
            foreach(var product in new[]{"ONEXPLAYER X2","ONEXPLAYER X2Mini"})
            foreach(var fields in new[]{(Board:product,System:product),(Board:product,System:""),(Board:"",System:product)}){
                var opens=0;
                var identity=new Identity(manufacturer,fields.Board,fields.System,"AMD Ryzen AI MAX+ 395","2.10",2,80);
                var store=new MemoryStore();
                var consumer=new Controller(identity,store,_=>{opens++;return inert.Device;},()=> (true,true,70));
                var read=consumer.Read();
                Check(!read.Supported,"exact X2 source-negative model was admitted");
                Check(!consumer.Apply(read.Fence,80).Ok&&!consumer.Apply(read.Fence,1).Ok,"exact X2 limit/bypass request accepted");
                Check(opens==0&&inert.Device.Reads==0&&inert.Device.Writes==0&&store.Data.Count==0,"exact X2 rejection touched provider or recovery state");
            }
        });
        Test("product minimum 50 preserves stricter hardware choices and rejects lower writes",()=>{
            foreach(var route in Policy.Routes){
                Check(route.Choices.All(n=>n>=50));Check(!Policy.ValueAllowed(route,45));
                if(!route.Fixed)Check(route.Choices[0]==Math.Max(50,route.Min));
                var r=new Rig(route.RouteId);Check(!r.Apply(45).Ok&&r.Device.Writes==0);
            }
            var msi=new Rig("msi-claw-cg3em-ap");
            msi.Store.Save(Controller.SettingsFile,new Preference(1,msi.Id.Key,msi.Route.RouteId,40,true));
            var c=msi.New();c.StartSaved();Check(msi.Device.Writes==0&&c.Read().RequestedLimit is null);
        });
        Test("fixed vs percent choices and BIOS gates",()=>{
            var fixedRoute=new Rig("lenovo-go-conservation").Route;Check(fixedRoute.Choices.SequenceEqual(new[]{80,100}));Check(!Policy.ValueAllowed(fixedRoute,75));
            var r=new Rig();Check(!Policy.FirmwareAllowed(r.Route,r.Id with {EcMinor=255}));Check(!Policy.FirmwareAllowed(r.Route,r.Id with {EcMinor=2}));
            var g=new Rig("gpd-win-mini-2025");Check(Policy.FirmwareAllowed(g.Route,g.Id with {EcMinor=7}));Check(!Policy.FirmwareAllowed(g.Route,g.Id with {EcMinor=8}));Check(!Policy.FirmwareAllowed(g.Route,g.Id with {Bios="12.10",EcMinor=7}));Check(g.Route.Choices[0]==60);
        });
        Test("Legion Go 8APU1 INVALID identity reuses only the reviewed 83E1 conservation route",()=>{
            var field=WindowsFacts.CaptureIdentity("LENOVO","LNVNB161216","INVALID","AMD Ryzen Z1 Extreme   ","N3CN39WW",1,39);
            var id=WindowsFacts.WithLegionEvidence(field,"Invalid","Legion Go 8APU1");
            var route=Policy.Resolve(id)!;
            Check(id.Key==field.Key&&id.SystemProduct=="INVALID"&&route==Policy.Resolve(field with {SystemProduct="83E1"}));
            Check(route.RouteId=="lenovo-go-conservation"&&route.Identity.DeviceClass=="LegionGoTablet"&&route.Choices.SequenceEqual(new[]{80,100}));
            Check(Policy.Resolve(id with {Bios="N3CN42WW"})==route);
            var device=new Fake(route){Raw=0};var store=new MemoryStore();
            var c=new Controller(id,store,_=>device,()=> (true,true,74));
            var initial=c.Read();Check(initial.CurrentLimit==100&&initial.CapabilityId=="hc.device.LegionGoTablet"&&device.Writes==0);
            Check(!c.Apply(initial.Fence,75).Ok&&device.Writes==0);
            var applied=c.ApplyFromSettings(initial.Fence,80,null);
            Check(applied.Ok&&applied.CurrentLimit==80&&applied.Verification=="readback"&&device.Writes==1);
            device.IgnoreWrite=true;var failed=c.ApplyFromSettings(applied.Fence,100,null);
            Check(!failed.Ok&&failed.Verification=="unconfirmed"&&device.Writes==2&&store.Data.ContainsKey(Controller.RecoveryFile));
        });
        Test("Legion Go board, conflicting SKU, CPU or BIOS cannot trigger the INVALID alias",()=>{
            var field=WindowsFacts.CaptureIdentity("LENOVO","LNVNB161216","INVALID","AMD Ryzen Z1 Extreme","N3CN39WW",1,39);
            var id=WindowsFacts.WithLegionEvidence(field,"INVALID","LEGION GO 8APU1");
            int opens=0;
            foreach(var denied in new[]{field,id with {BoardManufacturerRaw="NOT LENOVO"},id with {BoardProductRaw="LNVNB161216X"},
                id with {Processor="AMD Ryzen Z1"},id with {Bios="N3CN39WWX"},id with {Bios="OTHER39WW"},id with {SystemProduct="83E10"},
                WindowsFacts.WithLegionEvidence(field,"83N0","LEGION GO 8APU1"),WindowsFacts.WithLegionEvidence(field,"INVALID","LEGION GO S 8APU1")})
            {
                var c=new Controller(denied,new MemoryStore(),r=>{opens++;return new Fake(r);},()=> (true,true,70));
                Check(!c.Read().Supported&&!c.Apply("stale",80).Ok&&opens==0);
            }
            Check(Policy.Resolve(id with {SystemProduct="83N0"})?.Identity.DeviceClass=="LegionGoTablet2");
            Check(Policy.Resolve(id with {SystemProduct="83N6"})?.Identity.DeviceClass=="LegionGoSZ1");
        });
        Test("read and unknown devices never write or open providers",()=>{
            var r=new Rig();r.Controller.Read();Check(r.Device.Writes==0);r.Present=false;Check(!r.Controller.Read().Supported);var before=r.Opens;r.Apply(80);Check(r.Opens==before);
            var called=false;var unknown=new Controller(r.Id with {BoardProduct="unknown"},r.Store,_=>{called=true;return r.Device;},()=> (true,true,70));unknown.Read();Check(!called);Check(r.Device.Writes==0);
        });
        Test("failed read and invalid target never write",()=>{var r=new Rig();r.Device.FailRead=true;Check(!r.Apply(80).Ok);Check(r.Device.Writes==0);r.Device.FailRead=false;Check(!r.Apply(77).Ok);Check(r.Device.Writes==0);});
        Test("hardware value 77 is preserved on read",()=>{var r=new Rig();r.Device.Raw=77;Check(r.Controller.Read().CurrentLimit==77);Check(r.Device.Writes==0);});
        Test("stale fences reject external state changes and replay",()=>{var r=new Rig();var s=r.Controller.Read();r.Device.Raw=90;Check(!r.Controller.Apply(s.Fence,80).Ok);Check(r.Device.Writes==0);s=r.Controller.Read();Check(r.Controller.Apply(s.Fence,80).Ok);Check(!r.Controller.Apply(s.Fence,80).Ok);Check(r.Device.Writes==1);});
        Test("same firmware target avoids redundant hardware writes",()=>{var r=new Rig();Check(r.Apply(100).Ok);Check(r.Device.Writes==0);Check(r.Apply(80).CurrentLimit==80);r.Controller.StartSaved();Check(r.Device.Writes==1);});
        Test("ASUS reports acknowledgement with unknown current limit",()=>{var r=new Rig("asus-ally-acpi");var s=r.Apply(80);Check(s.Ok&&s.CurrentLimit is null&&s.RequestedLimit==80&&s.Verification=="acknowledged");});
        Test("MSI disable preserves lower bits; enable encodes target",()=>{Check(Policy.MsiEncode(0xd0,100)==0x50);Check(Policy.MsiEncode(0xd0,60)==0xbc);});
        Test("uncertain write is fenced across restart; refresh disarms old replay",()=>{
            var r=new Rig();r.Apply(60);r.Device.ThrowAfterWrite=true;Check(!r.Apply(80).Ok);r.Device.ThrowAfterWrite=false;var fresh=r.New();Check(!fresh.Read().Supported);fresh.StartSaved();Check(r.Device.Writes==2);Check(fresh.Acknowledge().Supported);fresh.StartSaved();Check(r.Device.Writes==2);Check(r.Store.Load<Preference>(Controller.SettingsFile)?.Managed==false);
        });
        Test("readback mismatch never confirms success",()=>{var r=new Rig();r.Device.IgnoreWrite=true;var s=r.Apply(80);Check(!s.Ok&&s.CurrentLimit==100&&s.Verification=="unconfirmed");Check(!r.Controller.Read().Supported);});
        Test("journal failure precedes every firmware write",()=>{var r=new Rig();r.Store.FailSave=Controller.RecoveryFile;Check(!r.Apply(80).Ok);Check(r.Device.Writes==0);});
        Test("settings failure after hardware change retains recovery",()=>{var r=new Rig();r.Store.FailSave=Controller.SettingsFile;Check(!r.Apply(80).Ok);Check(r.Device.Raw==80&&r.Store.Data.ContainsKey(Controller.RecoveryFile));Check(!r.New().Read().Supported);});
        Test("clear failure retains unresolved transaction",()=>{var r=new Rig();r.Store.FailClear=true;Check(!r.Apply(80).Ok);Check(r.Store.Data.ContainsKey(Controller.RecoveryFile));});
        foreach(var route in new[]{"ayaneo-cec-bypass","ayaneo-ceii-bypass"})Test(route+" hysteresis, DC, unknown SOC and release",()=>{
            var r=new Rig(route);var original=r.Device.Raw;Check(r.Apply(80).Ok);Check(r.Device.Writes==0);r.Percent=80;r.Controller.Tick();Check(r.Device.Writes==1);r.Percent=79;r.Controller.Tick();Check(r.Device.Writes==1);r.Percent=77;r.Controller.Tick();Check(r.Device.Writes==2&&r.Device.Raw==original);r.Percent=90;r.Controller.Tick();r.Ac=false;r.Controller.Tick();Check(r.Device.Raw==original);r.Ac=true;r.Controller.Tick();r.Percent=null;r.Controller.Tick();Check(r.Device.Raw==original);Check(r.Controller.Release().Ok);r.Percent=100;r.Controller.Tick();Check(r.Device.Raw==original&&!r.Store.Data.ContainsKey(Controller.RecoveryFile));
        });
        Test("invalid input and failed preflight do not stop an existing software policy",()=>{
            var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Apply(80);var writes=r.Device.Writes;
            Check(!r.Apply(77).Ok);Check(r.Device.Writes==writes&&r.Device.Raw==0x55);
            r.Device.FailRead=true;Check(!r.Controller.Apply("bad",80).Ok);r.Device.FailRead=false;
            r.Percent=77;r.Controller.Tick();Check(r.Device.Raw==0xaa&&r.Device.Writes==writes+1);
            Check(r.Controller.Read().Supported&&r.Controller.Read().Managed);
        });
        Test("explicit software stop records 100 and never restarts the old target",()=>{
            var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Apply(80);Check(r.Device.Raw==0x55);
            var stopped=r.Apply(100);Check(stopped.Ok&&!stopped.Managed&&stopped.RequestedLimit==100&&r.Device.Raw==0xaa);
            var writes=r.Device.Writes;r.Controller=r.New();r.Controller.StartSaved();Check(r.Device.Writes==writes&&!r.Controller.Read().Managed);
            var fresh=new Rig("ayaneo-ceii-bypass");Check(fresh.Apply(100).RequestedLimit==100&&fresh.Device.Writes==0);
        });
        Test("software suspend/resume and normal parent shutdown restore original",()=>{var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Apply(80);Check(r.Device.Raw==0x55);r.Controller.Suspend();Check(r.Device.Raw==0xaa);r.Controller.Resume();Check(r.Device.Raw==0x55);r.Controller.Shutdown();Check(r.Device.Raw==0xaa);});
        Test("journalled crash recovery restores before saved policy restarts",()=>{var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Apply(80);var before=r.Device.Writes;r.Controller=r.New();r.Controller.RecoverSoftware();Check(r.Device.Writes==before+2);r.Controller.StartSaved();Check(r.Device.Writes==before+2);r.Controller.Release();});
        Test("never takes over existing paused bypass",()=>{var r=new Rig("ayaneo-cec-bypass");r.Device.Raw=0x55;Check(!r.Apply(80).Ok);Check(r.Device.Writes==0);});
        Test("unknown external state stops policy and cannot be overwritten by release",()=>{var r=new Rig("ayaneo-cec-bypass");r.Apply(80);r.Device.Raw=42;r.Controller.Tick();Check(!r.Controller.Read().Supported);Check(!r.Controller.Release().Ok);Check(r.Device.Raw==42&&r.Device.Writes==0);});
        Test("partial bypass write is recovered, failure is reported",()=>{var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Device.ThrowAfterWrite=true;Check(!r.Apply(80).Ok);Check(r.Device.Raw==0xaa);r.Device.ThrowAfterWrite=false;Check(r.Controller.Release().Ok);});
        Test("software journal save failure does not lose previous ownership",()=>{var r=new Rig("ayaneo-cec-bypass");r.Percent=90;r.Apply(80);r.Store.FailSave=Controller.RecoveryFile;r.Percent=70;r.Controller.Tick();Check(r.Device.Raw==0xaa);Check(!r.Controller.Read().Supported);});
        Test("malformed storage is fail closed and does not kill reads",()=>{var r=new Rig();r.Store.Data[Controller.RecoveryFile]="broken";r.Controller=r.New();r.Controller.RecoverSoftware();Check(!r.Controller.Read().Supported);Check(!r.Apply(80).Ok);Check(r.Device.Writes==0);});
        Test("failed software return retains pause ownership for suspend",()=>
        {
            var rig=new Rig("ayaneo-cec-bypass"){Percent=90};
            bool failReturn=false;
            var controller=new Controller(rig.Id,rig.Store,route=>new EcProvider(route,_=>new ReturnFaultPort(rig.Device,()=>failReturn)),
                ()=> (rig.Present,rig.Ac,rig.Percent));
            Check(controller.Apply(controller.Read().Fence,80).Ok&&rig.Device.Raw==0x55);
            rig.Percent=70;
            failReturn=true;
            controller.Tick();
            Check(rig.Device.Raw==0x55&&rig.Store.Load<Recovery>(Controller.RecoveryFile) is {OriginalRaw:0xaa,OwnedRaw:0x55},
                "failed software return discarded ownership of the paused byte");
            failReturn=false;
            controller.Suspend();
            Check(rig.Device.Raw==0xaa&&rig.Device.Writes==2&&!rig.Store.Data.ContainsKey(Controller.RecoveryFile),
                "suspend did not return the exact paused byte once");
        });
        Test("invalid software journal never restores guessed bytes",()=>{var r=new Rig("ayaneo-cec-bypass");r.Store.Save(Controller.RecoveryFile,new Recovery(1,r.Id.Key,r.Route.RouteId,42,0x55,true));r.Controller=r.New();r.Controller.RecoverSoftware();Check(!r.Controller.Release().Ok);Check(r.Device.Writes==0);});
        Test("firmware mismatch never opens a low-level provider",()=>{
            var r=new Rig();var controller=new Controller(r.Id with {EcMinor=255},r.Store,_=>{throw new Exception("must not open");},()=> (true,true,70));
            Check(!controller.Read().Supported);Check(!controller.Apply("",80).Ok);
            // The 2026-11-05 archive is named OXP3 but records APEX DMI. Its
            // EC fields were absent, so exercise gate boundaries, not invented field values.
            var x1Routes=Policy.Routes.Where(x=>x.RouteId is "oxp-x1-amd-ec" or "oxp-x1-intel-ec").ToArray();
            Check(x1Routes.Length==5);
            foreach(var route in x1Routes){
                var id=new Identity("ONE-NETBOOK",route.Identity.Values[0],route.Identity.Values[0],"fixture CPU","fixture BIOS",route.FirmwareGate.MajorMin,route.FirmwareGate.MinorMin);
                Check(Policy.Resolve(id)?.RouteId==route.RouteId);
                Check(Policy.FirmwareAllowed(route,id),"exact component boundary rejected");
                var fake=new Fake(route);var opens=0;
                Controller New(Identity facts,MemoryStore store)=>new(facts,store,_=>{opens++;return fake;},()=> (true,true,70));
                var allowed=New(id,new MemoryStore()).Read();Check(allowed.Supported&&opens==1&&fake.Writes==0);
                foreach(var ec in new[]{(255,id.EcMinor),(id.EcMajor,255),(id.EcMajor,id.EcMinor-1),(id.EcMajor+1,id.EcMinor-1),(-1,id.EcMinor),(id.EcMajor,-1)}){
                    var blockedId=id with {EcMajor=ec.Item1,EcMinor=ec.Item2};var store=new MemoryStore();
                    store.Save(Controller.SettingsFile,new Preference(1,blockedId.Key,route.RouteId,80,true));
                    var blocked=New(blockedId,store);var beforeOpens=opens;var state=blocked.Read();
                    Check(!state.Ok&&!state.Supported&&state.BatteryPresent&&state.CurrentLimit is null&&state.Verification=="unknown");
                    Check(state.Reason=="当前 EC 或 BIOS 版本尚未通过充电接口校验");
                    Check(!blocked.Apply(state.Fence,80).Ok);blocked.StartSaved();blocked.Suspend();blocked.Resume();blocked.Tick();
                    Check(opens==beforeOpens&&fake.Writes==0,"firmware rejection opened a provider or replayed saved target");
                }
                if(route.Identity.DeviceClass=="OneXPlayerApex"){
                    // Both the APEX board and OXP3 system product are exact route matches.
                    var mixed=id with {SystemProduct="ONEXPLAYER 3"};
                    Check(Policy.Resolve(mixed) is null,"ambiguous APEX and OXP3 charge transports must not be selected");
                    var before=opens;
                    var ambiguous=New(mixed,new MemoryStore());
                    var snapshot=ambiguous.Read();
                    Check(!snapshot.Supported&&!ambiguous.Apply(snapshot.Fence,80).Ok);
                    ambiguous.StartSaved();ambiguous.Suspend();ambiguous.Resume();ambiguous.Tick();
                    Check(opens==before&&fake.Writes==0,"conflicting APEX and OXP3 identities opened a provider");
                    Check(Policy.Resolve(id with {SystemProduct="unmatched"})?.RouteId==route.RouteId,"unmatched product label overrode exact APEX board route");
                }
            }
            var op3=new Identity("ONE-NETBOOK","ONEXPLAYER 3","ONEXPLAYER 3","fixture CPU","fixture BIOS",255,255);
            Check(Policy.Resolve(op3)?.RouteId=="oxp3-wmi-ec");Check(Policy.FirmwareAllowed(Policy.Resolve(op3)!,op3),"OXP3 WMI route inherited X1 EC gate");
        });
        Test("ASUS real adapter validates presence and write acknowledgement without a fabricated threshold",()=>{
            var writes=0;using var p=new AsusProvider((method,value)=>{if(method==0x53545344)return 0x10001;if(method==0x53564544&&value==80){writes++;return 1;}throw new Exception("wrong ASUS request");});
            Check(p.Read().Limit is null&&!p.CanReadLimit);p.Write(80,p.Read());Check(writes==1&&p.Read().Limit is null);
            using var absent=new AsusProvider((_,_)=>0);try{absent.Read();throw new Exception("absence accepted");}catch(IOException){}
            using var rejected=new AsusProvider((_,_)=>0);try{rejected.Write(80,new(null,null));throw new Exception("rejection ignored");}catch(IOException){}
        });
        if(selectedCase is not null)
            foreach(var routeId in new[]{"msi-claw-wmi","msi-claw-cg3em-ap"})
                foreach(var edge in new[]{"read","parameters","template","submitted"})
                    Test("MSI final write admission: "+routeId+"/"+edge,()=>MsiFinalWriteAdmission(routeId,edge));
        Test("MSI real adapter read-modify-write preserves bits and requires a successful read",()=>{
            byte raw=0xd0;var writes=0;var fail=false;
            using var p=new MsiProvider((method,packet)=>{
                Check(packet.Length==32&&packet[0]==215);
                if(method=="Get_Data")return new byte[]{fail?(byte)0:(byte)1,raw};
                Check(method=="Set_Data");writes++;raw=packet[1];return [];
            });
            var before=p.Read();Check(before.Limit==80);p.Write(100,before);Check(raw==0x50&&p.Read().Limit==100);before=p.Read();p.Write(60,before);Check(raw==0xbc&&p.Read().Limit==60);
            fail=true;try{p.Write(80,new(60,raw));throw new Exception("failed read did not block write");}catch(IOException){}Check(writes==2);
        });
        Test("real EC adapters use separate CEc, CEii, X1 and GPD address spaces",()=>{
            foreach(var (name,address,initial,target,expected,direct) in new (string,ushort,byte,int,byte,bool)[]{
                ("ayaneo-cec-bypass",0x1e,0xaa,1,0x55,false),("ayaneo-ceii-bypass",0xd1d1,0x65,1,1,true),
                ("oxp-x1-amd-ec",0x04a3,100,80,80,true),("gpd-win-mini-2025",0x1d,100,80,80,false)}){
                var route=new Rig(name).Route;var ports=new Ports(address,initial);using var p=new EcProvider(route,d=>{Check(d==direct);return ports;});
                p.Write(target,p.Read());Check(ports.Value==expected&&ports.Writes==1);
                var stale=p.Read();ports.Value=initial;try{p.Write(target,stale);throw new Exception("EC race accepted");}catch(IOException){}Check(ports.Writes==1);
                ports.Value=255;try{p.Read();throw new Exception("unknown EC byte accepted");}catch(IOException){}
            }
        });
        Test("real atomic storage roundtrip stays in a temporary test directory",()=>{var directory=Path.Combine(Path.GetTempPath(),"YMCC-BatteryTest-"+Guid.NewGuid().ToString("N"));var store=new Store(directory);try{store.Save("test.json",new[]{1,2});Check(store.Load<int[]>("test.json")!.SequenceEqual(new[]{1,2}));store.Save("test.json",new[]{3});Check(store.Load<int[]>("test.json")![0]==3);store.Clear("test.json");Check(store.Load<int[]>("test.json") is null);}finally{Directory.Delete(directory);}});
        foreach(var mode in new[]{"direct","throw","null","missing-data","throw-data"})
            Test("MSI WMI parameter contract: "+mode,()=>{
                var wmi=new MsiFixture(mode);using var provider=new MsiProvider(wmi);
                var rig=new Rig("msi-claw-wmi");var controller=new Controller(rig.Id,rig.Store,_=>new MsiProvider(wmi),()=> (true,true,60));
                var before=controller.Read();Check(before.Ok&&before.CurrentLimit==80);
                var after=controller.Apply(before.Fence,60);Check(after.Ok&&after.CurrentLimit==60&&after.Verification=="readback");
                Check(wmi.Writes==1&&wmi.Raw==0xbc);Check(mode=="direct"?wmi.Templates==0:wmi.Templates==wmi.ParameterCalls);
                Check(wmi.Bags.All(b=>b.Disposed),"WMI objects leaked");
            });
        Test("MSI invalid Get_WMI shape stops before hardware calls",()=>{
            var wmi=new MsiFixture("throw"){BrokenTemplate=true};using var p=new MsiProvider(wmi);
            try{p.Read();throw new Exception("bad template accepted");}catch(IOException e){Check(e.Message.Contains("get-wmi-template"));}
            Check(wmi.Reads==0&&wmi.Writes==0&&wmi.Templates==1);Check(wmi.Bags.All(b=>b.Disposed));
        });
        Test("MSI failed flag blocks writes through full WMI fallback",()=>{
            var wmi=new MsiFixture("missing-data"){FailedRead=true};using var p=new MsiProvider(wmi);
            try{p.Write(80,new(80,0xd0));throw new Exception("write accepted after failed read");}catch(IOException){}
            Check(wmi.Writes==0&&wmi.Reads==1);
        });
        Test("MSI invoked write is never retried after lost acknowledgement",()=>{
            var wmi=new MsiFixture("throw"){ThrowAfterWrite=true};using var p=new MsiProvider(wmi);
            try{p.Write(60,p.Read());throw new Exception("lost reply accepted");}catch(IOException e){Check(e.Message.Contains("Set_Data/invoke"));}
            Check(wmi.Writes==1&&wmi.Raw==0xbc);Check(wmi.Bags.All(b=>b.Disposed));
        });
        Test("MSI accepted packet still requires changed firmware readback",()=>{
            var wmi=new MsiFixture("null"){IgnoreWrite=true};var r=new Rig("msi-claw-wmi");
            var c=new Controller(r.Id,r.Store,_=>new MsiProvider(wmi),()=> (true,true,60));var result=c.Apply(c.Read().Fence,60);
            Check(!result.Ok&&result.CurrentLimit==80&&result.Verification=="unconfirmed"&&wmi.Writes==1);
            Check(r.Store.Data.ContainsKey(Controller.RecoveryFile));
        });
        Test("battery diagnostics deduplicate, rotate and tolerate an unwritable directory",()=>{
            var directory=Path.Combine(Path.GetTempPath(),"YMCC-BatteryTrace-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(directory);
            var log=Path.Combine(directory,"battery-charge-host.log");var blocker=Path.Combine(directory,"file");
            try{
                TraceLog.Configure(directory);TraceLog.Write("fixture",new {value=80});TraceLog.Write("fixture",new {value=80});Check(File.ReadAllLines(log).Length==1);
                using(var row=JsonDocument.Parse(File.ReadAllLines(log)[0]))Check(row.RootElement.GetProperty("event").GetString()=="fixture");
                File.WriteAllText(log,new string('x',256*1024));TraceLog.Write("fixture",new {value=60});Check(File.Exists(log+".1")&&File.ReadAllLines(log).Length==1);
                File.WriteAllText(blocker,"blocked");TraceLog.Configure(blocker);TraceLog.Error("nonfatal",new IOException("test"));
            }finally{TraceLog.Configure(directory);foreach(var file in Directory.GetFiles(directory))File.Delete(file);Directory.Delete(directory);}
        });
        Test("CG3EM selects reviewed AP protocol; earlier Claw boards keep legacy protocol",()=>{
            var id=new Identity("Micro-Star International Co., Ltd.","MS-1T91","Claw 8 EX AI+ CG3EM Launch Pack","Intel Arc G3 Extreme","E1T91IMS.105",255,255);
            var route=Policy.Resolve(id)!;Check(route.RouteId=="msi-claw-cg3em-ap"&&Policy.FirmwareAllowed(route,id));Check(route.Choices.SequenceEqual(Enumerable.Range(10,11).Select(i=>i*5)));
            var legacy=Policy.Routes.Where(r=>r.RouteId=="msi-claw-wmi").ToArray();Check(legacy.Length==3);
            foreach(var board in legacy.SelectMany(r=>r.Identity.Values))Check(Policy.Resolve(id with {BoardProduct=board})?.RouteId=="msi-claw-wmi");
            Check(Policy.Resolve(id with {BoardProduct="MS-1T91-UNKNOWN"}) is null);
        });
        Test("field regression: truncated legacy 0x80 remains invalid, CG3EM reads actual AP byte 5",()=>{
            using var legacy=new MsiProvider((_,_)=>new byte[]{1,128});try{legacy.Read();throw new Exception("legacy unknown threshold accepted");}catch(IOException){}
            var f=new MsiApFixture();using var p=new MsiApProvider(f);Check(p.Read().Limit==100&&p.Read().Raw==0xe4&&f.Writes==0);
            Check(f.Methods.All(m=>m is "Get_WMI" or "Get_AP"));
        });
        foreach(var (board,bios) in new[]{("MS-1T41","E1T41IMS.10E"),("MS-1T42","E1T42IMS.10E"),
            ("MS-1T52","E1T52IMS.114"),("MS-1T8K","E1T8KAMS.106"),("MS-1T8K","E1T8KAMS.108")})
            Test("MSI block 215 flag-only manual settings and readback "+bios,()=>{
                var id=new Identity("Micro-Star International Co., Ltd.",board,board=="MS-1T8K"?"Claw A8 BZ2EM":"Claw","",bios,255,255);
                Check(Policy.Resolve(id)?.RouteId=="msi-claw-wmi");
                foreach(int target in new[]{50,60,75,80,95,100})
                {
                    var f=new MsiFixture("missing-data"){Raw=0x80};var store=new MemoryStore();
                    Controller New()=>new(id,store,_=>new MsiProvider(f),()=> (true,true,74));
                    var c=New();var before=c.ReadForGet(null,true);
                    Check(before is {Ok:true,Supported:true,CurrentLimit:null,Verification:"unknown"}&&before.Choices.Contains(target));
                    Snapshot Set(bool settings)=>YeManBatteryHost.Program.DispatchBattery(c,
                        JsonSerializer.SerializeToElement(new {op="set",settingsApply=settings,fence=before.Fence,target}));
                    Check(!Set(false).Ok&&f.Writes==0&&store.Data.Count==0);
                    var after=Set(true);
                    Check(after.Ok&&after.Verification=="readback"&&after.CurrentLimit==target&&f.Writes==1);
                    Check(f.Raw==(target==100?0:0x80|target)&&!store.Data.ContainsKey(Controller.RecoveryFile));
                    f.Raw=0x80;var restarted=New();restarted.StartSaved();restarted.Suspend();restarted.Resume();restarted.Tick();
                    var state=restarted.Read();Check(f.Writes==1&&state.CurrentLimit is null&&state.RequestedLimit==target);
                    Check(!restarted.Apply(state.Fence,target).Ok&&f.Writes==1);
                    Check(f.Bags.All(b=>b.Disposed));
                }
            });
        Test("A8 block 215 rejects invalid or incomplete replies without writing",()=>{
            foreach(var (raw,len,flag) in new[]{(128,2,true),(128,31,true),(128,33,true),(128,32,false),(129,32,true),(147,32,true),(229,32,true),(255,32,true)})
            {
                var f=new MsiFixture{Raw=(byte)raw,ReplyLength=len,FailedRead=!flag};var r=new Rig("msi-claw-wmi");
                var c=new Controller(r.Id with {BoardProduct="MS-1T8K"},r.Store,_=>new MsiProvider(f),()=> (true,true,74));
                var s=c.Read();Check(!s.Ok&&!s.Supported&&!c.ApplyFromSettings(s.Fence,80,null).Ok&&f.Writes==0&&r.Store.Data.Count==0);
            }
        });
        Test("A8 block 215 stale fence, ignored and interrupted writes remain unconfirmed",()=>{
            foreach(var fault in new[]{"stale","changed-before-set","ignored","lost","revoked","journal"})
            {
                var f=new MsiFixture{Raw=128,IgnoreWrite=fault=="ignored",ThrowAfterWrite=fault=="lost"};var r=new Rig("msi-claw-wmi");
                Controller New()=>new(r.Id with {BoardProduct="MS-1T8K"},r.Store,_=>new MsiProvider(f),()=> (true,true,74));
                var c=New();var before=c.Read();
                if(fault=="stale")f.Raw=0xe4;
                if(fault=="journal")r.Store.FailSave=Controller.RecoveryFile;
                f.BeforeReturn=phase=>{if(fault=="changed-before-set"&&phase=="read"&&f.Reads==2)f.Raw=0xd0;};
                var after=c.ApplyFromSettings(before.Fence,80,()=>{if(fault=="revoked"&&f.Writes>0)throw new IOException("expired");});
                Check(!after.Ok&&!r.Store.Data.ContainsKey(Controller.SettingsFile));
                int submitted=fault is "ignored" or "lost" or "revoked"?1:0;
                Check(f.Writes==submitted);
                if(submitted==1)Check(after.Verification=="unconfirmed"&&r.Store.Data.ContainsKey(Controller.RecoveryFile));
                New().StartSaved();Check(f.Writes==submitted);
            }
        });
        Test("captured .105 AP 0x80 is unknown but permits explicit verified Apply",()=>{
            foreach(var target in new[]{50,60,80,100}){
                var f=new MsiApFixture();Convert.FromHexString("010000C680800000000000000000000000000000000000000000000000000000").CopyTo(f.Packet,0);
                var r=new Rig("msi-claw-cg3em-ap");var c=new Controller(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));
                var before=c.Read();Check(before.Ok&&before.Supported&&before.CurrentLimit is null&&before.Verification=="unknown"&&f.Writes==0&&r.Store.Data.Count==0);
                Check(!c.Apply(before.Fence,target).Ok&&f.Writes==0&&r.Store.Data.Count==0);
                var after=c.ApplyFromSettings(before.Fence,target,null);Check(after.Ok&&after.CurrentLimit==target&&after.Verification=="readback"&&f.Writes==1);
                Check(f.Sent[0][3]==0xc6&&f.Sent[0][4]==0x80&&f.Sent[0][5]==(0x80|target));
                Check(!r.Store.Data.ContainsKey(Controller.RecoveryFile));
            }
        });
        Test("captured 0x80 ignored write remains unknown and journalled across restart",()=>{
            var f=new MsiApFixture{IgnoreWrite=true};f.Packet[5]=0x80;var r=new Rig("msi-claw-cg3em-ap");
            Controller New()=>new(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));
            var c=New();var after=c.ApplyFromSettings(c.Read().Fence,80,null);
            Check(!after.Ok&&!after.Supported&&after.CurrentLimit is null&&after.Verification=="unconfirmed"&&f.Writes==1);
            Check(r.Store.Data.ContainsKey(Controller.RecoveryFile));New().StartSaved();Check(f.Writes==1);
        });
        Test("unknown AP state never triggers saved startup or resume writes",()=>{
            var f=new MsiApFixture();var r=new Rig("msi-claw-cg3em-ap");
            Controller New()=>new(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));
            var c=New();Check(c.Apply(c.Read().Fence,80).Ok);f.Packet[5]=0x80;var writes=f.Writes;
            var restarted=New();restarted.StartSaved();restarted.Suspend();restarted.Resume();restarted.Tick();Check(f.Writes==writes);
            var state=restarted.Read();Check(state.CurrentLimit is null&&state.Verification=="unknown");
            Check(restarted.ApplyFromSettings(state.Fence,60,null).Ok&&f.Writes==writes+1);
        });
        Test("G3E saved 95 is sampled once after resume without replaying it",()=>{
            var f=new MsiApFixture();var r=new Rig("msi-claw-cg3em-ap");bool ready=true;
            Controller New()=>new(r.Id with {Bios="E1T91IMS.10E"},r.Store,_=>new MsiApProvider(f),()=> (true,true,5),()=>ready);
            var c=New();Check(c.Apply(c.Read().Fence,95).CurrentLimit==95);int writes=f.Writes;
            string saved=r.Store.Data[Controller.SettingsFile];
            c.Resume();int reads=f.Reads;c.Suspend();
            Check(f.Reads==reads,"suspend sampled the firmware");
            f.Packet[5]=0x80;c.Resume();c.Resume();c.Tick();
            Check(f.Reads==reads+1&&f.Writes==writes,"resume must sample exactly once and never write");
            c.Suspend();ready=false;reads=f.Reads;c.Resume();
            Check(f.Reads==reads&&f.Writes==writes,"revoked power admission must not probe");
            ready=true;c.Suspend();f.Packet[5]=0xd0;c.Resume();
            Check(f.Reads==reads+1&&f.Writes==writes&&f.Packet[5]==0xd0,"resume overwrote a different valid threshold");
            f.Packet[5]=0x80;var restarted=New();
            using var request=JsonDocument.Parse("{\"op\":\"restore\"}");
            var skipped=YeManBatteryHost.Program.DispatchBattery(restarted,request.RootElement);
            Check(skipped.Ok&&skipped.CurrentLimit is null&&skipped.Verification=="unknown"&&skipped.RequestedLimit==95&&f.Writes==writes);
            Check(saved==r.Store.Data[Controller.SettingsFile]&&!r.Store.Data.ContainsKey(Controller.RecoveryFile));
            var reapplied=restarted.ApplyFromSettings(skipped.Fence,95,null);
            Check(reapplied.Ok&&reapplied.CurrentLimit==95&&reapplied.Verification=="readback"&&f.Writes==writes+1);
        });
        Test("G3E resume does not sample without a saved owner or with an unconfirmed transaction",()=>{
            var f=new MsiApFixture();var r=new Rig("msi-claw-cg3em-ap");
            Controller New()=>new(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,5));
            var c=New();c.Suspend();c.Resume();Check(f.Reads==0&&f.Writes==0);
            Check(c.Apply(c.Read().Fence,95).Ok);f.IgnoreWrite=true;
            Check(!c.Apply(c.Read().Fence,80).Ok&&r.Store.Data.ContainsKey(Controller.RecoveryFile));
            var restarted=New();int reads=f.Reads,writes=f.Writes;restarted.Suspend();restarted.Resume();restarted.Tick();
            Check(f.Reads==reads&&f.Writes==writes&&r.Store.Data.ContainsKey(Controller.RecoveryFile));
        });
        Test("unknown AP still checks stale fence and journals before the first write",()=>{
            var f=new MsiApFixture();f.Packet[5]=0x80;var r=new Rig("msi-claw-cg3em-ap");
            var c=new Controller(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));var before=c.Read();
            f.Packet[5]=0xe4;Check(!c.ApplyFromSettings(before.Fence,80,null).Ok&&f.Writes==0);f.Packet[5]=0x80;
            r.Store.FailSave=Controller.RecoveryFile;Check(!c.ApplyFromSettings(c.Read().Fence,80,null).Ok&&f.Writes==0);
        });
        Test("AP writes preserve every non-charge byte and retain the flag for 100 percent",()=>{
            foreach(int target in new[]{20,60,80,100}){
                var f=new MsiApFixture();using var p=new MsiApProvider(f);var before=p.Read();f.Packet[3]=0xc0;f.Packet[17]=99;
                p.Write(target,before);Check(f.Writes==1&&f.Sent[0][0]==0&&f.Sent[0][3]==0xc0&&f.Sent[0][17]==99);
                Check(f.Sent[0][5]==(0x80|target)&&p.Read().Limit==target);
            }
        });
        Test("AP full controller apply is verified by separate Get_AP, not setter echo",()=>{
            var f=new MsiApFixture();var r=new Rig("msi-claw-cg3em-ap");var c=new Controller(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));
            var result=c.Apply(c.Read().Fence,80);Check(result.Ok&&result.CurrentLimit==80&&result.Verification=="readback"&&f.Writes==1);
            Check(f.Methods.Last()=="Get_AP"&&!r.Store.Data.ContainsKey(Controller.RecoveryFile));
        });
        Test("AP stale charge value cannot be overwritten",()=>{
            var f=new MsiApFixture();using var p=new MsiApProvider(f);var before=p.Read();f.Packet[5]=0xbc;
            try{p.Write(80,before);throw new Exception("stale AP write accepted");}catch(IOException){}Check(f.Writes==0);
        });
        Test("AP bad length flag and threshold block writes",()=>{
            foreach(var bad in new (int Length,byte Flag,byte Raw)[]{(0,1,0xe4),(6,1,0xe4),(31,1,0xe4),(33,1,0xe4),(32,0,0xe4),(32,1,100),(32,1,255),(32,1,0x81)}){
                var f=new MsiApFixture{ReplyLength=bad.Length,Flag=bad.Flag};f.Packet[5]=bad.Raw;using var p=new MsiApProvider(f);
                try{p.Write(80,new(100,0xe4));throw new Exception("invalid AP read accepted");}catch(IOException){}Check(f.Writes==0);
            }
        });
        Test("AP ignored write lost reply bad ack and failed readback never confirm success",()=>{
            foreach(var mode in new[]{"ignored","lost-reply","bad-ack","failed-readback"}){
                var f=new MsiApFixture{IgnoreWrite=mode=="ignored",LoseReply=mode=="lost-reply",SetFlag=mode=="bad-ack"?(byte)0:(byte)1,FailReadAfterWrite=mode=="failed-readback"};
                var r=new Rig("msi-claw-cg3em-ap");var c=new Controller(r.Id,r.Store,_=>new MsiApProvider(f),()=> (true,true,74));
                var result=c.Apply(c.Read().Fence,80);Check(!result.Ok&&result.Verification=="unconfirmed"&&f.Writes==1);
                Check(r.Store.Data.ContainsKey(Controller.RecoveryFile));
            }
        });
        Test("MSI Boolean WMI success is distinct from numeric status",()=>{
            foreach(var good in new object?[]{null,true,0,0u})MsiPacket.CheckReturn(good);
            foreach(var bad in new object[]{false,1u}){try{MsiPacket.CheckReturn(bad);throw new Exception("failed WMI status accepted");}catch(IOException){}}
            var f=new MsiApFixture{ReturnValue=false};using var p=new MsiApProvider(f);try{p.Read();throw new Exception("Boolean rejection accepted");}catch(IOException){}Check(f.Writes==0);
        });
        Test("unsupported charge get records one admission result",()=>WithBatteryLog(readRows=>{
            var id=new Identity("GPD","UnknownBoard","UnknownBoard","AMD RYZEN AI MAX+ 395 w/ Radeon 8060S","2.20",2,20);
            int opens=0;bool current=true;
            var c=new Controller(id,new MemoryStore(),_=>{opens++;throw new IOException("unexpected device open");},()=> (true,true,75),requestCurrent:()=>current);
            var first=LogBatteryRequest(c,"get");
            for(int attempt=0;attempt<200;attempt++)Check(LogBatteryRequest(c,"get")==first);
            var rows=readRows();
            Check(rows.Length==1&&rows[0].GetProperty("event").GetString()=="request-result","unsupported get wrote a second diagnostic row");
            var detail=rows[0].GetProperty("detail");
            Check(detail.GetProperty("readDisposition").GetString()=="no-charge-route"&&!detail.GetProperty("providerOpened").GetBoolean());
            Check(!first.Ok&&!first.Supported&&first.Reason==Policy.Unavailable(id)&&opens==0);
            Check(!JsonSerializer.SerializeToElement(first,Policy.Json).TryGetProperty("noChargeRouteForGet",out _));
            current=false;
            Check(LogBatteryRequest(c,"get").Reason=="BOOT_CHARGE_REQUEST_EXPIRED");
            rows=readRows();
            Check(rows.Length==3&&rows[1].GetProperty("event").GetString()=="controller-read-error"&&!rows[2].GetProperty("detail").TryGetProperty("readDisposition",out _)&&opens==0);
        }));
        Test("charge get dedup survives manual refresh and preserves recovery",()=>WithBatteryLog(readRows=>{
            var rig=new Rig();var c=rig.Controller;
            Check(LogBatteryRequest(c,"get").Ok);
            Check(LogBatteryRequest(c,"refresh").Ok);
            Check(LogBatteryRequest(c,"get").Ok);
            Check(LogBatteryRequest(c,"refresh").Ok);
            Check(LogBatteryRequest(c,"get").Ok);
            var rows=readRows();
            Check(rows.Select(row=>row.GetProperty("detail").GetProperty("operation").GetString()).SequenceEqual(new[]{"get","refresh","refresh"}),
                "manual refresh evicted the unchanged get result");
            rig.Device.FailRead=true;
            Check(!LogBatteryRequest(c,"get").Ok);
            rows=readRows();
            Check(rows.Length==5&&rows[3].GetProperty("event").GetString()=="controller-read-error"&&
                rows[3].GetProperty("detail").GetProperty("message").GetString()=="mock read failed");
            rig.Device.FailRead=false;
            Check(LogBatteryRequest(c,"get").Ok&&LogBatteryRequest(c,"get").Ok&&rig.Device.Writes==0);
            rows=readRows();
            Check(rows.Length==6&&rows[5].GetProperty("detail").GetProperty("ok").GetBoolean());
        }));
        Test("Win5 field identity never inherits Mini charging even when a battery is present",()=>{
            var id=new Identity("GPD","G1618-05","G1618-05","AMD RYZEN AI MAX+ 395 w/ Radeon 8060S","2.20",2,20);
            foreach(var observed in new[]{id,id with {Bios="2.10",EcMinor=7}}){
                var route=Policy.Resolve(observed)!;
                Check(route.RouteId==GpdChargeProvider.RouteId,"Mini firmware must not replace Win5 GPDTool route");
                var opens=0;var c=new Controller(observed,new MemoryStore(),r=>{
                    Check(r.RouteId==GpdChargeProvider.RouteId);
                    opens++;return new Fake(r);
                },()=> (false,true,75));
                var state=c.Read();
                Check(!state.Ok&&!state.Supported&&!state.BatteryPresent&&state.CurrentLimit is null);
                Check(!c.Apply(state.Fence,80).Ok);c.StartSaved();c.Suspend();c.Resume();c.Tick();Check(opens==0);
                var onBattery=new Controller(observed,new MemoryStore(),r=>{
                    Check(r.RouteId==GpdChargeProvider.RouteId);
                    opens++;return new Fake(r);
                },()=> (true,true,75));
                Check(onBattery.Read().Ok&&opens==1);
            }
        });
        Test("RC73XA field identity exposes choices but DSTS low bits never become a threshold",()=>{
            var id=new Identity("ASUSTeK COMPUTER INC.","RC73XA","ROG Xbox Ally X RC73XA_RC73XA","AMD Ryzen AI Z2 Extreme","RC73XA.317",3,14);
            foreach(var dsts in new uint[]{0x10001,0x10050}){
                var writes=0;var store=new MemoryStore();
                Controller New()=>new(id,store,_=>new AsusProvider((method,value)=>{
                    if(method==0x53545344)return dsts;
                    Check(method==0x53564544&&value==80);writes++;return 1;
                }),()=> (true,true,75));
                var c=New();var before=c.Read();Check(before.Ok&&before.Supported&&before.CurrentLimit is null&&before.RequestedLimit is null&&before.Verification=="unknown"&&writes==0);
                Check(before.Choices.SequenceEqual(Enumerable.Range(0,11).Select(n=>50+5*n)));
                var after=c.Apply(before.Fence,80);Check(after.Ok&&after.CurrentLimit is null&&after.RequestedLimit==80&&after.Verification=="acknowledged"&&writes==1);
                var reopened=New().Read();Check(reopened.CurrentLimit is null&&reopened.RequestedLimit==80&&reopened.Verification=="unknown"&&writes==1);
            }
        });
        Test("RC73XA absence or a rejected firmware acknowledgement never confirms a setting",()=>{
            var id=new Identity("ASUSTeK COMPUTER INC.","RC73XA","ROG Xbox Ally X RC73XA_RC73XA","AMD Ryzen AI Z2 Extreme","RC73XA.317",3,14);
            foreach(var present in new[]{false,true}){
                var writes=0;var store=new MemoryStore();var c=new Controller(id,store,_=>new AsusProvider((method,value)=>{
                    if(method==0x53545344)return present?0x10000u:0u;
                    Check(method==0x53564544);writes++;return 0;
                }),()=> (true,true,75));
                var before=c.Read();Check(before.Supported==present);
                var after=c.Apply(before.Fence,80);Check(!after.Ok&&after.CurrentLimit is null&&after.RequestedLimit is null&&writes==(present?1:0));
                Check(after.Verification==(present?"unconfirmed":"unknown"));Check(store.Data.ContainsKey(Controller.RecoveryFile)==present);
            }
        });
        Test("OXP3 WMI EC production route reads back independently and rejects stale or failed writes",()=>{
            var id=new Identity("ONE-NETBOOK","board","ONEXPLAYER 3","Intel","2.10",2,80);
            var binding=Policy.ResolveCapability(id);
            Check(binding?.Consumer.RouteId=="oxp3-wmi-ec");
            Check(binding!.Descriptor.RuleId=="battery.rule.oxp3-wmi-ec.OneXPlayer3"&&binding.Descriptor.DeviceId=="ymcc.device.OneXPlayer3"&&binding.Descriptor.Origin=="reviewed-native-extension");
            Check(Policy.Resolve(id with {SystemProduct="ONEXPLAYER-3"})?.RouteId=="oxp3-wmi-ec");
            Check(Policy.Resolve(id with {Manufacturer="AOKZOE"}) is null);
            Check(Policy.Resolve(new Identity("ONE-NETBOOK","ONEXPLAYER X2","ONEXPLAYER X2","Intel","2.10",2,80)) is null);
            Check(binding.Consumer.Choices.All(v=>v>=50&&v<=100&&v%5==0));
            var f=new Oxp3WmiFixture();var store=new MemoryStore();
            Controller New()=>new(id,store,_=>new Oxp3WmiProvider(f),()=> (true,true,75));
            var before=New().Read();
            Check(before.Ok&&before.Supported&&before.CurrentLimit==80&&before.Verification=="readback"&&f.Writes==0);
            var c=New();var after=c.Apply(c.Read().Fence,90);
            Check(after.Ok&&after.CurrentLimit==90&&after.Verification=="readback"&&f.Writes==1);
            Check(f.Log.Count==1&&f.Log[0].Register==Oxp3WmiProvider.LimitRegister&&f.Log[0].Value==90);
            Check(!store.Data.ContainsKey(Controller.RecoveryFile));
            Check(c.Apply(after.Fence,90).Ok&&f.Writes==1);
            Check(Oxp3WmiProvider.PackAddress(Oxp3WmiProvider.LimitRegister)==0xA304u);
            Check(Oxp3WmiProvider.PackWrite(Oxp3WmiProvider.LimitRegister,80)==0x50A304u);
            Check(Oxp3WmiProvider.BypassValue(0)==0x00&&Oxp3WmiProvider.BypassValue(1)==0x01&&Oxp3WmiProvider.BypassValue(2)==0x0B);
            var productWrites=f.Writes;
            using(var bypass=new Oxp3WmiProvider(f))
            {
                bypass.WriteBypassMode(1);
                Check(f.Log.Last().Register==Oxp3WmiProvider.BypassRegister&&f.Log.Last().Value==0x01,"bypass source mapping was not exercised");
                try{bypass.WriteBypassMode(3);throw new Exception("unknown OXP3 bypass mode accepted");}catch(IOException){}
            }
            Check(f.Writes==productWrites+1,"product limit workflow must not write the bypass register");
            var fc=New();f.Limit=20;var low=fc.Read();Check(low.Ok&&low.CurrentLimit==20&&low.Choices.All(v=>v>=50));
            f.Limit=70;Check(!fc.Apply(low.Fence,80).Ok&&f.Writes==productWrites+1);
            using(var p=new Oxp3WmiProvider(f)){var rb=p.Read();f.Limit=60;try{p.Write(80,rb);throw new Exception("stale OXP3 write accepted");}catch(IOException){}Check(f.Writes==productWrites+1);}
            var failedRead=new Oxp3WmiFixture{FailRead=true};
            Check(!new Controller(id,new MemoryStore(),_=>new Oxp3WmiProvider(failedRead),()=> (true,true,75)).Read().Ok&&failedRead.Writes==0);
            var failedWrite=new Oxp3WmiFixture{FailWrite=true};var store2=new MemoryStore();
            var cw=new Controller(id,store2,_=>new Oxp3WmiProvider(failedWrite),()=> (true,true,75));
            Check(!cw.Apply(cw.Read().Fence,90).Ok&&failedWrite.Writes==1&&store2.Data.ContainsKey(Controller.RecoveryFile));
            var ignored=new Oxp3WmiFixture{IgnoreWrite=true};
            var ci=new Controller(id,new MemoryStore(),_=>new Oxp3WmiProvider(ignored),()=> (true,true,75));
            var mismatch=ci.Apply(ci.Read().Fence,90);Check(!mismatch.Ok&&mismatch.Verification=="unconfirmed"&&ignored.Writes==1);
            var invalid=new Oxp3WmiFixture{Limit=101};
            Check(!new Controller(id,new MemoryStore(),_=>new Oxp3WmiProvider(invalid),()=> (true,true,75)).Read().Ok);
            var aok=new Oxp3WmiFixture();var opens=0;
            var unknown=new Controller(id with {Manufacturer="AOKZOE"},new MemoryStore(),_=>{opens++;return new Oxp3WmiProvider(aok);},()=> (true,true,75));
            Check(!unknown.Read().Supported&&opens==0);
        });
        Test("OXP3 production WMI adapter records exact arguments, responses and failures",()=>{
            var method=new Oxp3WmiMethodFixture();using var ec=new Oxp3WmiEc(method);using var p=new Oxp3WmiProvider(ec);
            var before=p.Read();
            Check(before.Limit==80&&method.Calls.Count==1&&method.Calls[0].Method=="ReadECReg"&&method.Calls[0].Arg==0xA304u);
            p.Write(90,before);
            Check(method.Calls.Count==3&&method.Calls[1].Method=="ReadECReg"&&method.Calls[1].Arg==0xA304u&&method.Calls[2].Method=="WriteECReg"&&method.Calls[2].Arg==0x5AA304u&&method.Limit==90);
            Check(p.Read().Limit==90);
            method.ReadResponse="1,00";try{p.Read();throw new Exception("non-zero OXP3 status accepted");}catch(IOException){}
            method.ReadResponse="0,zz";try{p.Read();throw new Exception("invalid OXP3 response byte accepted");}catch(IOException){}
            method.ReadResponse="0";try{p.Read();throw new Exception("missing OXP3 status/value accepted");}catch(IOException){}
            method.ReadResponse=null;method.FailRead=true;try{p.Read();throw new Exception("OXP3 method exception accepted");}catch(IOException){}
            method.FailRead=false;method.NullRead=true;try{p.Read();throw new Exception("missing OXP3 read result accepted");}catch(IOException){}
            method.NullRead=false;method.NullWrite=true;try{p.Write(80,p.Read());throw new Exception("missing OXP3 write result accepted");}catch(IOException){}
            method.NullWrite=false;method.WriteResponse="";try{p.Write(80,p.Read());throw new Exception("empty OXP3 write status accepted");}catch(IOException){}
            method.WriteResponse="1,00";try{p.Write(80,p.Read());throw new Exception("OXP3 write status accepted");}catch(IOException){}
            method.WriteResponse=null;method.FailWrite=true;try{p.Write(80,p.Read());throw new Exception("OXP3 write exception accepted");}catch(IOException){}
            var mem=new Oxp3WmiMethodFixture();var id=new Identity("ONE-NETBOOK","board","ONEXPLAYER 3","Intel","2.10",2,80);var store=new MemoryStore();
            Controller New()=>new(id,store,_=>new Oxp3WmiProvider(new Oxp3WmiEc(mem)),()=> (true,true,75));
            var c=New();var state=c.Read();Check(state.Ok&&state.CurrentLimit==80);
            var applied=c.Apply(state.Fence,90);Check(applied.Ok&&applied.CurrentLimit==90&&mem.Reads>=2&&mem.Writes==1);

            // Execute the real Controller -> provider -> EC adapter; only the WMI method is inert.
            foreach(var change in new[]{"stable","shutdown","suspend","readyLost","batteryAbsent"})
            {
                var terminal=new Oxp3WmiMethodFixture();var journal=new MemoryStore();
                bool present=true,ready=true;int edges=0,opens=0;Controller? boundary=null;
                terminal.BeforeReadReturn=()=>
                {
                    // Read(), Apply preflight, then the provider's final ReadECReg.
                    if(terminal.Reads!=3)return;
                    edges++;
                    Check(terminal.Calls.Last()==("ReadECReg",0xA304u),"OXP3 final admission edge changed method/address: "+change);
                    if(change=="shutdown")boundary!.Shutdown();
                    else if(change=="suspend")boundary!.Suspend();
                    else if(change=="readyLost")ready=false;
                    else if(change=="batteryAbsent")present=false;
                };
                boundary=new Controller(id,journal,_=>{opens++;return new Oxp3WmiProvider(new Oxp3WmiEc(terminal));},()=> (present,true,75),()=>ready);
                var initial=boundary.Read();
                Check(initial.Ok&&initial.CurrentLimit==80&&terminal.Reads==1&&terminal.Writes==0,"OXP3 initial read failed: "+change);
                var result=boundary.Apply(initial.Fence,90);
                Check(edges==1&&terminal.Reads>=3,"OXP3 final WMI pre-read callback did not execute: "+change);
                if(change=="stable")
                {
                    Check(result.Ok&&result.CurrentLimit==90&&result.Verification=="readback"&&terminal.Limit==90,"OXP3 stable final admission failed");
                    Check(terminal.Writes==1&&terminal.Calls.Count(call=>call.Method=="WriteECReg"&&call.Arg==0x5AA304u)==1,"OXP3 stable write packing/count changed");
                    Check(journal.Load<Recovery>(Controller.RecoveryFile) is null,"OXP3 stable write left recovery debt");
                }
                else
                {
                    Check(!result.Ok&&terminal.Writes==0&&terminal.Limit==80&&!terminal.Calls.Any(call=>call.Method=="WriteECReg"),"OXP3 final WMI pre-read bypassed admission: "+change);
                    Check(result.Reason==(change=="batteryAbsent"?"未检测到内置电池":"正在停止、睡眠或恢复，充电设置稍后可用"),"OXP3 final admission lost its rejection reason: "+change);
                    var debt=journal.Load<Recovery>(Controller.RecoveryFile);
                    Check(debt is {Software:false,OriginalRaw:80,OwnedRaw:null}&&debt.IdentityKey==id.Key&&debt.RouteId=="oxp3-wmi-ec","OXP3 rejection lost exact firmware recovery debt: "+change);
                }
                Check(terminal.Calls.Where(call=>call.Method=="ReadECReg").All(call=>call.Arg==0xA304u),"OXP3 boundary read touched another register: "+change);
                int writes=terminal.Writes,closes=terminal.DisposeCalls;
                boundary.Shutdown();boundary.Shutdown();
                Check(terminal.Writes==writes&&terminal.DisposeCalls==closes&&closes==opens,"OXP3 shutdown replayed a firmware write or leaked an endpoint: "+change);
                Check(change=="stable"||journal.Load<Recovery>(Controller.RecoveryFile) is {Software:false,OriginalRaw:80,OwnedRaw:null},"OXP3 shutdown erased unconfirmed firmware debt: "+change);
                Console.WriteLine($"OXP3 final admission {change}: edges={edges}, writes={terminal.Writes}, reads={terminal.Reads}, closed={terminal.DisposeCalls}");
            }

            // Exercise the production selector with inert method objects, never a WMI query.
            int yielded=0,returned=0;
            IEnumerable<Oxp3WmiMethodFixture> Candidates(Oxp3WmiMethodFixture[] values,bool failMoveNext=false,bool failDispose=false)
            {
                yielded=returned=0;
                try
                {
                    foreach(var value in values){yielded++;yield return value;}
                    if(failMoveNext)throw new IOException("mock OXP3 enumeration failed");
                }
                finally
                {
                    returned++;
                    if(failDispose)throw new IOException("mock OXP3 enumerator disposal failed");
                }
            }
            var unique=new Oxp3WmiMethodFixture();
            var selected=Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates([unique]));
            Check(ReferenceEquals(selected,unique)&&yielded==1&&returned==1,"unique OXP3 endpoint was not returned after enumeration cleanup");
            Check(unique.DisposeCalls==0&&unique.Calls.Count==0,"selection disposed or invoked the caller-owned unique endpoint");
            selected.Dispose();Check(unique.DisposeCalls==1,"caller did not retain unique endpoint disposal ownership");

            try{Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates([]));throw new Exception("empty OXP3 endpoint set accepted");}catch(IOException){}
            Check(yielded==0&&returned==1,"empty OXP3 enumeration was not returned");
            foreach(var mode in new[]{"distinct","first-dispose","second-dispose","both-dispose","enumerator-dispose"})
            {
                var first=new Oxp3WmiMethodFixture{ThrowDispose=mode is "first-dispose" or "both-dispose"};
                var second=new Oxp3WmiMethodFixture{ThrowDispose=mode is "second-dispose" or "both-dispose"};
                var untouched=new Oxp3WmiMethodFixture();
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates([first,second,untouched],failDispose:mode=="enumerator-dispose"));throw new Exception("ambiguous OXP3 endpoint set accepted: "+mode);}catch(IOException){}
                Check(yielded==2&&returned==1,"OXP3 ambiguity did not stop at the second object and return enumeration: "+mode);
                Check(first.DisposeCalls==1&&second.DisposeCalls==1&&untouched.DisposeCalls==0,"OXP3 ambiguity did not attempt disposal of every acquired object exactly once: "+mode);
                Check(first.Calls.Count==0&&second.Calls.Count==0&&untouched.Calls.Count==0,"ambiguous OXP3 endpoint enumeration invoked a method: "+mode);
            }
            foreach(var nullFirst in new[]{true,false})
            {
                var first=new Oxp3WmiMethodFixture();var untouched=new Oxp3WmiMethodFixture();
                Oxp3WmiMethodFixture[] values=nullFirst ? [null!,untouched] : [first,null!,untouched];
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates(values));throw new Exception("null OXP3 endpoint accepted");}catch(IOException){}
                Check(yielded==(nullFirst?1:2)&&returned==1,"null OXP3 endpoint did not stop and return enumeration");
                Check(first.DisposeCalls==(nullFirst?0:1)&&untouched.DisposeCalls==0,"null OXP3 endpoint leaked an acquired object or disposed an unacquired object");
                Check(first.Calls.Count==0&&untouched.Calls.Count==0,"null OXP3 endpoint enumeration invoked a method");
            }
            var duplicate=new Oxp3WmiMethodFixture();var afterDuplicate=new Oxp3WmiMethodFixture();
            try{Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates([duplicate,duplicate,afterDuplicate]));throw new Exception("duplicate OXP3 reference accepted as unique");}catch(IOException){}
            Check(yielded==2&&returned==1&&duplicate.DisposeCalls==1&&afterDuplicate.DisposeCalls==0,"duplicate OXP3 reference was not rejected and released exactly once");
            Check(duplicate.Calls.Count==0&&afterDuplicate.Calls.Count==0,"duplicate OXP3 endpoint enumeration invoked a method");
            foreach(var failMoveNext in new[]{true,false})
            {
                var first=new Oxp3WmiMethodFixture();
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(Candidates([first],failMoveNext:failMoveNext,failDispose:!failMoveNext));throw new Exception("failed OXP3 enumeration accepted");}catch(IOException){}
                Check(yielded==1&&returned==1&&first.DisposeCalls==1,"failed OXP3 enumeration leaked its selected endpoint or enumerator");
                Check(first.Calls.Count==0,"failed OXP3 endpoint enumeration invoked a method");
            }

            var interfaceOnly=new Oxp3HiddenDisposeFixture();
            ((IDisposable)interfaceOnly).Dispose();
            Check(interfaceOnly.PublicDisposeCalls==0&&interfaceOnly.BaseDisposeCalls==1,"hidden Dispose fixture does not model inherited interface dispatch");
            IEnumerable<Oxp3HiddenDisposeFixture> HiddenCandidates(Oxp3HiddenDisposeFixture[] values,bool failMoveNext=false,bool failDispose=false)
            {
                yielded=returned=0;
                try
                {
                    foreach(var value in values){yielded++;yield return value;}
                    if(failMoveNext)throw new IOException("mock hidden OXP3 enumeration failed");
                }
                finally
                {
                    returned++;
                    if(failDispose)throw new IOException("mock hidden OXP3 enumerator disposal failed");
                }
            }
            var concreteUnique=new Oxp3HiddenDisposeFixture();
            var concreteSelected=Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates([concreteUnique]),static item=>item.Dispose());
            Check(ReferenceEquals(concreteSelected,concreteUnique)&&yielded==1&&returned==1&&concreteUnique.PublicDisposeCalls==0&&concreteUnique.BaseDisposeCalls==0,"concrete selector did not retain unique ownership");
            concreteSelected.Dispose();
            Check(concreteUnique.PublicDisposeCalls==1&&concreteUnique.BaseDisposeCalls==1,"unique concrete cleanup was bypassed");
            try{Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates([]),static item=>item.Dispose());throw new Exception("empty hidden OXP3 set accepted");}catch(IOException){}
            Check(yielded==0&&returned==1,"empty hidden enumeration was not returned");
            foreach(var mode in new[]{"distinct","first-dispose","second-dispose","both-dispose","enumerator-dispose"})
            {
                var first=new Oxp3HiddenDisposeFixture{ThrowPublicDispose=mode is "first-dispose" or "both-dispose"};
                var second=new Oxp3HiddenDisposeFixture{ThrowPublicDispose=mode is "second-dispose" or "both-dispose"};
                var untouched=new Oxp3HiddenDisposeFixture();
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates([first,second,untouched],failDispose:mode=="enumerator-dispose"),static item=>item.Dispose());throw new Exception("ambiguous hidden OXP3 set accepted: "+mode);}catch(IOException){}
                Check(yielded==2&&returned==1,"hidden ambiguity did not stop and return enumeration: "+mode);
                Check(first.PublicDisposeCalls==1&&second.PublicDisposeCalls==1&&untouched.PublicDisposeCalls==0&&untouched.BaseDisposeCalls==0,"hidden ambiguity bypassed concrete cleanup or touched unacquired object: "+mode);
                Check(first.BaseDisposeCalls==(first.ThrowPublicDispose?0:1)&&second.BaseDisposeCalls==(second.ThrowPublicDispose?0:1),"hidden cleanup did not reach the expected concrete body: "+mode);
            }
            foreach(var nullFirst in new[]{true,false})
            {
                var first=new Oxp3HiddenDisposeFixture();var untouched=new Oxp3HiddenDisposeFixture();
                Oxp3HiddenDisposeFixture[] values=nullFirst?[null!,untouched]:[first,null!,untouched];
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates(values),static item=>item.Dispose());throw new Exception("null hidden OXP3 endpoint accepted");}catch(IOException){}
                Check(yielded==(nullFirst?1:2)&&returned==1&&first.PublicDisposeCalls==(nullFirst?0:1)&&first.BaseDisposeCalls==(nullFirst?0:1)&&untouched.PublicDisposeCalls==0&&untouched.BaseDisposeCalls==0,"null hidden endpoint cleanup ownership failed");
            }
            var concreteDuplicate=new Oxp3HiddenDisposeFixture();var concreteAfter=new Oxp3HiddenDisposeFixture();
            try{Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates([concreteDuplicate,concreteDuplicate,concreteAfter]),static item=>item.Dispose());throw new Exception("duplicate hidden reference accepted");}catch(IOException){}
            Check(yielded==2&&returned==1&&concreteDuplicate.PublicDisposeCalls==1&&concreteDuplicate.BaseDisposeCalls==1&&concreteAfter.PublicDisposeCalls==0&&concreteAfter.BaseDisposeCalls==0,"duplicate hidden endpoint not released exactly once");
            foreach(var failMoveNext in new[]{true,false})
            {
                var first=new Oxp3HiddenDisposeFixture();
                try{Oxp3WmiManagementMethod.SelectUniqueInstance(HiddenCandidates([first],failMoveNext:failMoveNext,failDispose:!failMoveNext),static item=>item.Dispose());throw new Exception("failed hidden enumeration accepted");}catch(IOException){}
                Check(yielded==1&&returned==1&&first.PublicDisposeCalls==1&&first.BaseDisposeCalls==1,"failed hidden enumeration bypassed concrete cleanup");
            }
        });
        if(selectedCase is not null)
        {
            if(count!=1)
            {
                Console.Error.WriteLine($"FAIL --case '{selectedCase}': expected exactly 1 group, actual count={count}.");
                Environment.ExitCode=1;return;
            }
            Console.WriteLine($"Selected case count={count}.");
            Console.WriteLine($"Selected case assertions={assertions}.");
        }
        Console.WriteLine($"{count} groups passed; fake providers only, no hardware writes.");
        if(selectedResultPath is not null)
        {
            using var resultFile=new FileStream(selectedResultPath,FileMode.CreateNew,FileAccess.Write,FileShare.None);
            JsonSerializer.Serialize(resultFile,new {status="PASS_SELECTED",selection="msi-final-write-admission",executedCases=new[]{selectedCase},
                scenarios=msiAdmissionResults,groups=count,assertions,realHardwareCalls=0,realCpuPressure=false},Policy.Json);
            resultFile.Flush(true);
        }
    }
}
