using System.Buffers.Binary;
using System.Text;
using YeManBatteryHost;

internal static class GpdChargeFixture
{
    static void Check(bool passed,string message){if(!passed)throw new Exception(message);}
    static void Denied(Action action){try{action();}catch(IOException){return;}throw new Exception("Unconfirmed operation was accepted");}
    static Identity Device(string board)=>new("GPD",board,"STANDARD","Ryzen AI Max+ 395","2.20",2,20);
    static readonly (long Port,long Value)[] Address=[(0x4e,0x2e),(0x4f,0x11),(0x4e,0x2f),(0x4f,0x04),(0x4e,0x2e),(0x4f,0x10),(0x4e,0x2f),(0x4f,0x1d),(0x4e,0x2e),(0x4f,0x12),(0x4e,0x2f)];

    sealed class Firmware
    {
        public byte Raw=100;
        public bool Held,IgnoreWrite,FailExit;
        public long? ReadOverride;
        public uint ReadSize=8;
        public int Reads,Writes,Exits,Opens,Closes,Leases,Returns;
        public Action? ReadHook;
    }

    sealed class Lease(Firmware f) : ISuperXBusLease
    {
        public void Enter(){Check(!f.Held,"overlapping lease");f.Held=true;f.Leases++;}
        public void Dispose(){Check(f.Held,"lease not held");f.Held=false;f.Returns++;}
    }

    sealed class Kernel(Firmware f) : ISuperXKernelChannel
    {
        bool loaded,slot;
        int unlock,step;
        public void Open(string path){Check(path=="fake"&&f.Held,"open outside lease");f.Opens++;}
        public SuperXIoResult Ioctl(uint code,byte[] input)
        {
            Check(f.Held,"write outside lease");
            if(code==SuperXCheckedLpcSession.LoadIoctl){Check(!loaded&&input.SequenceEqual(new byte[]{1}),"wrong module");loaded=true;return new(true,0,0);}
            Check(loaded&&code==SuperXCheckedLpcSession.ExecuteIoctl,"unexpected IOCTL");
            if(Name(input)=="ioctl_select_slot")
            {Check(!slot&&input.Length==40&&Arg(input,0)==1,"wrong slot");slot=true;return new(true,0,0);}
            Check(slot&&Name(input)=="ioctl_pio_outb"&&input.Length==48,"unexpected output call");
            var command=(Arg(input,0),Arg(input,1));
            if(command==(0x4e,0xaa))
            {Check(unlock>0,"exit outside GPD mode");unlock=step=0;lastRead=false;f.Exits++;return f.FailExit?new(false,0,5):new(true,0,0);}
            if(unlock<2){Check(command==(0x4e,0x87),"wrong GPD unlock sequence");unlock++;}
            else if(step<Address.Length&&!(lastRead&&command.Item1==0x4f))
            {Check(command==Address[step],"wrong GPD address sequence");step++;lastRead=false;}
            else
            {
                Check(command.Item1==0x4f&&command.Item2 is 70 or 80 or 90 or 100,"unknown write or missing address selection");
                f.Writes++;if(!f.IgnoreWrite)f.Raw=(byte)command.Item2;
                step=0;lastRead=false;
            }
            return new(true,0,0);
        }
        public SuperXIoResult IoctlRead(uint code,byte[] input,byte[] output)
        {
            Check(f.Held&&unlock==2&&step==Address.Length&&code==SuperXCheckedLpcSession.ExecuteIoctl,"unselected read");
            Check(Name(input)=="ioctl_pio_inb"&&input.Length==40&&Arg(input,0)==0x4f&&output.Length==8,"wrong read packet");
            f.Reads++;BinaryPrimitives.WriteInt64LittleEndian(output,f.ReadOverride??f.Raw);f.ReadHook?.Invoke();
            // An indexed read leaves data selected. A subsequent address selection starts at 4E.
            step=0;lastRead=true;
            return new(true,f.ReadSize,0);
        }
        bool lastRead;
        static string Name(byte[] bytes)=>Encoding.ASCII.GetString(bytes,0,32).TrimEnd('\0');
        static long Arg(byte[] bytes,int i)=>BinaryPrimitives.ReadInt64LittleEndian(bytes.AsSpan(32+8*i,8));
        public void Dispose(){Check(!f.Held,"close while still holding ISA");f.Closes++;}
    }

    static GpdChargeProvider Open(Route route,Firmware f)=>new(route,()=>new SuperXCheckedLpcSession(()=>new Kernel(f),()=>[1],()=>"fake"),()=>new Lease(f));

    internal static void Run()
    {
        var id=Device("G1618-05");
        var route=Policy.Resolve(id)!;
        foreach(var board in new[]{"G1618-05","G1638-01","G1688-09","G1628-04","G1628-04-L","G1617-02-L","G1622-01","G1622-01-L"})
        {
            var r=Policy.Resolve(Device(board));
            Check(r?.RouteId==GpdChargeProvider.RouteId&&r.Choices.SequenceEqual(new[]{70,80,90,100}),"board or choices mismatch: "+board);
        }
        Check(Policy.ResolveCapability(id)?.Descriptor.DeviceId=="hc.device.GPDWin5","frozen Win5 identity not reused");
        Check(Policy.ResolveCapability(Device("G1638-01"))?.Descriptor.DeviceId=="ymcc.device.GPDWinMax3","YMCC Max 3 identity not reused");
        Check(Policy.Resolve(Device("G1617-02") with {Processor="AMD Ryzen AI 9 HX 370"})?.RouteId=="gpd-win-mini-2025","legacy Mini ACPI displaced");
        foreach(var board in new[]{"G1618-04","G1619-05","G1617-01","G1688-08","G1618-05-L"})
            Check(Policy.Resolve(Device(board))?.RouteId!=GpdChargeProvider.RouteId,"unlisted alias admitted");
        Check(Policy.Resolve(id with {Manufacturer="not GPD"}) is null,"foreign manufacturer admitted");
        Check(Policy.Resolve(id with {BoardProduct="unknown",SystemProduct="G1618-05"}) is null,"system product substituted for board");
        using(var product=Providers.Open(route,"unused",id))Check(product is GpdChargeProvider,"wrong product provider");

        var firmware=new Firmware();var saved=new MemoryStore();bool ready=true;
        var controller=new Controller(id,saved,r=>Open(r,firmware),()=> (true,true,75),()=>ready);
        var state=controller.Read();
        Check(state.Ok&&state.CurrentLimit==100&&firmware.Writes==0,"read touched limit");
        var stale=state;
        foreach(int invalid in new[]{50,75,85,95,101})
            Check(!controller.Apply(state.Fence,invalid).Ok&&firmware.Writes==0,"invalid target written");
        foreach(int target in new[]{70,80,90,100})
        {
            state=controller.Read();
            var applied=controller.Apply(state.Fence,target);
            Check(applied.Ok&&applied.Verification=="readback"&&applied.CurrentLimit==target&&firmware.Raw==target,"bad transaction verification");
        }
        Check(!controller.Apply(stale.Fence,90).Ok&&firmware.Writes==4,"stale receipt admitted");
        state=controller.Read();
        Check(controller.Apply(state.Fence,100).Ok&&firmware.Writes==4,"same value rewritten");
        using(var p=Open(route,firmware))
        {
            var before=p.Read();firmware.Raw=90;
            Denied(()=>p.Write(80,before));
            Check(firmware.Writes==4&&firmware.Raw==90,"external value overwritten");
        }

        state=controller.Read();int revocationRead=firmware.Reads+2;
        firmware.ReadHook=()=>{if(firmware.Reads==revocationRead)ready=false;};
        Check(!controller.Apply(state.Fence,80).Ok&&firmware.Writes==4&&firmware.Reads==revocationRead,"request re-entered EC after power revocation");
        ready=true;firmware.ReadHook=null;controller.Acknowledge();
        state=controller.Read();firmware.IgnoreWrite=true;
        Check(!controller.Apply(state.Fence,80).Ok&&firmware.Writes==5,"ignored write reported as verified");
        Check(saved.Data.Values.Any(v=>v.Contains("\"originalRaw\":90",StringComparison.Ordinal)),"failed readback lost its journal");
        var reopened=new Controller(id,saved,r=>Open(r,firmware),()=> (true,true,75));
        Check(!reopened.Read().Supported&&firmware.Writes==5,"uncertain write replayed");

        foreach(var (raw,size) in new (long,uint)[]{(0xff,8),(80,0),(0x150,8)})
        {
            firmware.ReadOverride=raw;firmware.ReadSize=size;
            var exits=firmware.Exits;
            using var p=Open(route,firmware);
            Denied(()=>p.Read());
            Check(firmware.Exits==exits+1&&!firmware.Held,"failed read did not exit configuration mode");
            Denied(()=>p.Read());
        }
        firmware.ReadOverride=null;firmware.ReadSize=8;firmware.FailExit=true;
        using(var p=Open(route,firmware)){Denied(()=>p.Read());Check(!firmware.Held,"failed exit leaked ISA lease");}
        Check(firmware.Leases==firmware.Returns&&firmware.Opens==firmware.Closes,"GPD resource leak");
    }
}
