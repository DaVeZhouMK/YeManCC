using System.Management;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using LibreHardwareMonitor.Hardware.Motherboard.Lpc.EC;
using LibreHardwareMonitor.PawnIo;
namespace YeManBatteryHost;
internal sealed record Reading(int? Limit,int? Raw,bool? Paused=null);
internal interface IChargeProvider : IDisposable
{
    bool CanReadLimit { get; }
    Reading Read();
    void Write(int value,Reading before);
}
// In-process facts come exclusively from the native process's static cdecl
// uint64_t reader(void). Binding and decoding never query Windows or devices.
internal sealed class NativePowerReader
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate ulong Callback();
    readonly object gate=new();
    Callback? callback;
    ulong address;
    bool stopped;

    internal void Bind(System.Text.Json.JsonElement envelope,bool required=true)
    {
        lock(gate)
        {
            if(stopped)throw new IOException("进程内电源快照已关闭");
            System.Text.Json.JsonElement? registered=null;
            foreach(var property in envelope.EnumerateObject())
                if(property.NameEquals("nativePowerReader"))
                {
                    if(registered is not null)throw new IOException("nativePowerReader 不允许重复字段");
                    registered=property.Value;
                }
            if(registered is null)
            {
                if(required&&callback is null)throw new IOException("首次请求必须注册 nativePowerReader");
                return;
            }
            var field=registered.Value;
            ulong candidate=0;
            bool valid;
            if(field.ValueKind==System.Text.Json.JsonValueKind.Number)valid=field.TryGetUInt64(out candidate);
            else if(field.ValueKind==System.Text.Json.JsonValueKind.String)
            {
                string text=field.GetString()!;
                bool hex=text.StartsWith("0x",StringComparison.OrdinalIgnoreCase);
                valid=ulong.TryParse(hex?text[2..]:text,hex?System.Globalization.NumberStyles.AllowHexSpecifier:
                    System.Globalization.NumberStyles.None,System.Globalization.CultureInfo.InvariantCulture,out candidate);
            }
            else valid=false;
            if(!valid||candidate==0||candidate>(ulong)nint.MaxValue)throw new IOException("nativePowerReader 必须是有效的进程内函数指针");
            if(callback is not null)
            {
                if(candidate!=address)throw new IOException("nativePowerReader 已注册，不能切换函数指针");
                return;
            }
            callback=Marshal.GetDelegateForFunctionPointer<Callback>((nint)candidate);
            address=candidate;
        }
    }

    internal (bool Present,bool Ac,int? Percent) Read()=>Read(false);
    internal bool BatteryPresentForAdmission()=>Read(true).Present;
    (bool Present,bool Ac,int? Percent) Read(bool admission)
    {
        lock(gate)
        {
            if(stopped||callback is null)
            {
                if(admission)throw new IOException("电源状态读取器不可用");
                return(false,false,null);
            }
            ulong packed=callback(); // One pure cached read; never a Win32 fallback.
            // bit0 readable, bit1 sourceKnown, bit2 batteryKnown, bit3 hasBattery,
            // bit4 AC, bits8..15 battery percent (255 unknown); other bits reserved.
            if((packed&7)!=7)
            {
                if(admission)throw new IOException((packed&1)==0?"系统电源状态暂不可读":
                    (packed&4)==0?"内置电池状态暂时未知":"供电来源暂时未知");
                return(false,false,null);
            }
            bool present=(packed&8)!=0,ac=(packed&16)!=0;
            int percent=(int)((packed>>8)&255);
            return(present,ac,present&&percent<=100?percent:null);
        }
    }
    internal void Stop(){lock(gate){stopped=true;callback=null;}}
}

// Public sleep authority is separate from AC/DC facts. Layout matches the parent-owned 48-byte ABI.
[StructLayout(LayoutKind.Sequential,Pack=8)]
internal struct SharedSystemPowerV1
{
    internal uint Size,Version;
    internal ulong Generation,PublicationRevision,ObservedNotificationSequence;
    internal uint Phase,Flags;
    internal ulong SuspendSerial;
    internal readonly bool Valid=>Size==48&&Version==1&&Generation!=0&&Phase<=3;
    internal readonly bool Known=>Valid&&(Flags&1)!=0;
    internal readonly bool Ready=>Known&&Phase==0&&(Flags&2)!=0&&(Flags&4)==0;
}
internal sealed class NativeSystemPowerReader
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int Callback(ref SharedSystemPowerV1 value,uint bytes);
    readonly object gate=new();
    Callback? callback;
    ulong address;
    bool stopped;
    internal void Bind(System.Text.Json.JsonElement envelope)
    {
        lock(gate)
        {
            if(stopped)throw new IOException("公共睡眠快照已关闭");
            System.Text.Json.JsonElement? field=null;
            foreach(var property in envelope.EnumerateObject())if(property.NameEquals("nativeSystemPowerReader"))
            {
                if(field is not null)throw new IOException("nativeSystemPowerReader 不允许重复字段");
                field=property.Value;
            }
            if(field is null){if(callback is null)throw new IOException("首次请求必须注册 nativeSystemPowerReader");return;}
            ulong candidate=0;
            bool valid=field.Value.ValueKind==System.Text.Json.JsonValueKind.Number?field.Value.TryGetUInt64(out candidate):
                field.Value.ValueKind==System.Text.Json.JsonValueKind.String&&ulong.TryParse(field.Value.GetString(),
                    System.Globalization.NumberStyles.None,System.Globalization.CultureInfo.InvariantCulture,out candidate);
            if(!valid||candidate==0||candidate>(ulong)nint.MaxValue)throw new IOException("nativeSystemPowerReader 必须是有效的进程内函数指针");
            if(callback is not null){if(candidate!=address)throw new IOException("nativeSystemPowerReader 已注册，不能切换函数指针");return;}
            callback=Marshal.GetDelegateForFunctionPointer<Callback>((nint)candidate);address=candidate;
        }
    }
    internal SharedSystemPowerV1 Read()
    {
        lock(gate)
        {
            if(stopped||callback is null)return default;
            var value=new SharedSystemPowerV1{Size=48,Version=1};
            try{return callback(ref value,48)==1&&value.Valid?value:default;}catch{return default;}
        }
    }
    internal void Stop(){lock(gate){stopped=true;callback=null;}}
}

// Standalone compatibility only: no timer, and repeated reads (including no
// battery/unknown) remain cached until an actual power-status/sleep event.
internal sealed class PowerFactsCache(Func<(bool Present,bool Ac,int? Percent)> collect)
{
    readonly object gate=new();
    bool stale=true;
    (bool Present,bool Ac,int? Percent) value;
    internal (bool Present,bool Ac,int? Percent) Read()
    {
        lock(gate)
        {
            if(stale){value=collect();stale=false;}
            return value;
        }
    }
    internal void PowerChanged(Microsoft.Win32.PowerModes mode)
    {
        // Invalidate on suspend too: the standalone controller's existing resume
        // handler may run before this cache receives the matching resume event.
        if(mode is Microsoft.Win32.PowerModes.StatusChange or Microsoft.Win32.PowerModes.Suspend or Microsoft.Win32.PowerModes.Resume)
            lock(gate){stale=true;}
    }
}

internal static class WindowsFacts
{
    [StructLayout(LayoutKind.Sequential)] internal struct PowerStatus { public byte Ac,Flags,Percent,SystemFlag; public uint Life,FullLife; }
    [DllImport("kernel32.dll")] [return:MarshalAs(UnmanagedType.Bool)] static extern bool GetSystemPowerStatus(out PowerStatus status);
    static class StandalonePower
    {
        internal static readonly PowerFactsCache Cache=new(CollectPower);
        static StandalonePower(){Microsoft.Win32.SystemEvents.PowerModeChanged+=(_,e)=>Cache.PowerChanged(e.Mode);}
    }
    public static (bool Present,bool Ac,int? Percent) Power()=>StandalonePower.Cache.Read();
    static (bool Present,bool Ac,int? Percent) CollectPower()
    {
        if(!GetSystemPowerStatus(out var p))return(false,false,null);
        return(p.Flags!=255&&(p.Flags&128)==0,p.Ac==1,p.Percent<=100?p.Percent:null);
    }
    public static Identity Identity()
    {
        using var board=Wmi.First("root\\CIMV2","Win32_BaseBoard");
        using var system=Wmi.First("root\\CIMV2","Win32_ComputerSystem");
        using var cpu=Wmi.First("root\\CIMV2","Win32_Processor");
        using var bios=Wmi.First("root\\CIMV2","Win32_BIOS");
        static string S(ManagementBaseObject o,string k)=>Convert.ToString(o[k])?.Trim()??"";
        static int N(ManagementBaseObject o,string k)=>o[k] is null?255:Convert.ToInt32(o[k]);
        var identity=CaptureIdentity(Convert.ToString(board["Manufacturer"])??"",Convert.ToString(board["Product"])??"",
            S(system,"Model"),S(cpu,"Name"),S(bios,"SMBIOSBIOSVersion"),N(bios,"EmbeddedControllerMajorVersion"),N(bios,"EmbeddedControllerMinorVersion"));
        if(!Policy.LegionInvalidCandidate(identity))return identity;
        // Cross-check WMI Model against the independent SMBIOS registry mirror
        // already used by Native. Missing/conflicting facts leave it unbound.
        try
        {
            using var key=Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\BIOS");
            return WithLegionEvidence(identity,key?.GetValue("SystemProductName") as string,key?.GetValue("SystemVersion") as string);
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            TraceLog.Error("legion-alias-read-unavailable",e);return identity;
        }
    }
    internal static Identity WithLegionEvidence(Identity identity,string? model,string? version)=>
        identity with {LegionSystemVersion=string.Equals(model?.Trim(),"INVALID",StringComparison.OrdinalIgnoreCase)
            && string.Equals(version?.Trim(),"LEGION GO 8APU1",StringComparison.OrdinalIgnoreCase)? "LEGION GO 8APU1":null};
    // Preserve the original normalized storage key while passing exact board
    // observations to the sole catalog's source-bound ordinal predicate.
    internal static Identity CaptureIdentity(string manufacturer,string boardProduct,string systemProduct,string processor,string bios,int ecMajor,int ecMinor)=>
        new(manufacturer.Trim(),boardProduct.Trim(),systemProduct.Trim(),processor.Trim(),bios.Trim(),ecMajor,ecMinor)
        {BoardManufacturerRaw=manufacturer,BoardProductRaw=boardProduct};
}
internal static class Wmi
{
    public static ManagementObject First(string scope,string name)
    {
        using var search=new ManagementObjectSearcher(scope,"SELECT * FROM "+name);
        search.Options.Timeout=TimeSpan.FromSeconds(3);
        using var all=search.Get();
        var matches=all.Cast<ManagementObject>().ToArray();
        if(matches.Length==0)throw new IOException("未找到厂商接口："+name);
        var result=matches[0];foreach(var item in matches.Skip(1))item.Dispose();return result;
    }
    public static ManagementBaseObject Call(ManagementObject instance,string name,Action<ManagementBaseObject>? fill=null)
    {
        using var input=instance.GetMethodParameters(name);
        if(fill is not null){if(input is null)throw new IOException("厂商接口缺少参数");fill(input);}
        return instance.InvokeMethod(name,input,new InvokeMethodOptions{Timeout=TimeSpan.FromSeconds(3)})??throw new IOException("厂商接口没有返回结果");
    }
    public static void CheckReturn(ManagementBaseObject output)
    {
        var value=output.Properties.Cast<PropertyData>().FirstOrDefault(p=>p.Name.Equals("ReturnValue",StringComparison.OrdinalIgnoreCase))?.Value;
        if(value is not null&&Convert.ToUInt32(value)!=0)throw new IOException("厂商接口拒绝设置");
    }
}
internal sealed class AsusProvider : IChargeProvider,IChargeWriteAdmission
{
    readonly SafeFileHandle? handle;
    readonly Func<uint,uint,uint>? transport;
    public bool CanReadLimit=>false; // ASUS RSOC exposes presence and a write ACK, not the current threshold.
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFile(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] static extern bool DeviceIoControl(SafeFileHandle handle,uint code,uint[] input,int inSize,byte[] output,int outSize,out int returned,IntPtr overlapped);
    public AsusProvider(Func<uint,uint,uint>? transport=null){this.transport=transport;if(transport is not null)return;handle=CreateFile(@"\\.\ATKACPI",0xc0000000,3,IntPtr.Zero,3,0,IntPtr.Zero);if(handle.IsInvalid){handle.Dispose();throw new IOException("ASUS 系统控制接口不可用");}}
    uint Call(uint method,uint value)
    {
        if(transport is not null)return transport(method,value);
        uint[] data=[method,8,0x00120057,value];byte[] output=new byte[16];
        if(!DeviceIoControl(handle!,0x0022240c,data,16,output,16,out var n,IntPtr.Zero)||n<4)throw new IOException("ASUS 充电接口通信失败");
        return BitConverter.ToUInt32(output);
    }
    public Reading Read(){if((Call(0x53545344,0)&0x10000)==0)throw new IOException("固件未提供 ASUS 充电上限接口");return new(null,null);}
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {requireAvailable();if(Call(0x53564544,(uint)value)!=1)throw new IOException("ASUS 固件未接受设置");}
    public void Dispose()=>handle?.Dispose();
}
internal sealed class LenovoProvider : IChargeProvider,IChargeWriteAdmission
{
    readonly ManagementObject instance=Wmi.First("root\\WMI","LENOVO_OTHER_METHOD");
    public bool CanReadLimit=>true;
    public Reading Read()
    {
        using var output=Wmi.Call(instance,"GetFeatureValue",p=>p["IDs"]=0x03010001u);Wmi.CheckReturn(output);
        var raw=Convert.ToInt32(output["Value"]??throw new IOException("联想接口缺少回读值"));
        if(raw!=0&&raw!=1)throw new IOException("联想养护模式值未知");return new(raw==1?80:100,raw);
    }
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {
        if(Read().Raw!=before.Raw)throw new IOException("养护模式已变化，请重新读取");
        using var output=Wmi.Call(instance,"SetFeatureValue",p=>{p["IDs"]=0x03010001u;p["value"]=value==80?1u:0u;requireAvailable();});
        Wmi.CheckReturn(output);
    }
    public void Dispose()=>instance?.Dispose();
}
internal sealed class MsiProvider : IChargeProvider,IChargeWriteAdmission
{
    readonly IMsiWmi? wmi;
    readonly Func<string,byte[],byte[]>? transport;
    public MsiProvider(Func<string,byte[],byte[]>? transport=null){this.transport=transport;if(transport is null)wmi=new MsiWmi();}
    internal MsiProvider(IMsiWmi wmi){this.wmi=wmi;}
    public bool CanReadLimit=>true;
    byte[] Packet(string method,byte[] bytes,Action? requireAvailable=null)
    {
        if(transport is null)return MsiPacket.Call(wmi!,method,bytes,requireAvailable);
        requireAvailable?.Invoke();return transport(method,bytes);
    }
    public Reading Read()
    {
        var data=new byte[32];data[0]=215;var result=Packet("Get_Data",data);
        if(result.Length<2||result[0]!=1)throw new IOException("MSI 充电状态读取失败");
        int raw=result[1],percent=raw&127;
        // A1M/A2VM/A8 field packets: 01 80 is an enabled flag with no
        // threshold. Only the complete block-215 reply admits a first setting.
        // Preserve the raw byte in the fence. Never report it as 0% or 100%.
        if(raw==0x80&&result.Length==32)return new(null,raw);
        if(percent>100||((raw&128)!=0&&percent<20))throw new IOException("MSI 充电阈值未知");
        return new((raw&128)==0?100:percent,raw);
    }
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {
        if(before.Raw is null)throw new IOException("缺少 MSI 原始状态");
        if(value is <50 or >100||value%5!=0)throw new IOException("MSI 充电设置参数无效");
        if(Read().Raw!=before.Raw)throw new IOException("MSI 充电状态已变化，请重新读取");
        var data=new byte[32];data[0]=215;data[1]=(byte)Policy.MsiEncode(before.Raw.Value,value);
        _ = Packet("Set_Data",data,requireAvailable); // Set_Data has no documented status flag; Controller requires successful readback.
    }
    public void Dispose()=>wmi?.Dispose();
}
// Keep the signed PawnIO module supplied by the existing HC/LHM runtime. Never instantiate an HC device.
internal interface IEcAccess : IDisposable
{
    byte Read(ushort register);
    void Write(ushort register,byte value);
}
internal sealed class EcAccess : IEcAccess
{
    readonly bool direct;
    readonly WindowsEmbeddedControllerIO? ec;
    readonly LpcIo? io;
    readonly Mutex? bus;
    bool entered;
    public EcAccess(bool direct)
    {
        this.direct=direct;
        {
            // LHM Mutexes.Open is normally called by Computer.Open; this host never scans hardware.
            // Own the shared mutex explicitly, including ACPI EC access.
            bus=new Mutex(false,direct?@"Global\Access_ISABUS.HTP.Method":@"Global\Access_EC");
            bool owned;try{owned=bus.WaitOne(250);}catch(AbandonedMutexException){owned=true;}
            if(!owned){bus.Dispose();throw new IOException("硬件通道忙，请稍后重试");}
            try{if(direct){io=new LpcIo();io.SelectSlot(1);foreach(byte b in new byte[]{0x87,0x01,0x55,0xaa})io.WritePort(0x4e,b);}else ec=new WindowsEmbeddedControllerIO();entered=true;}
            catch{io?.Close();bus.ReleaseMutex();bus.Dispose();throw;}
        }
    }
    void Wait(bool output=false)
    {
        for(int n=0;n<50;n++)
        {
            var status=ec!.ReadIOPort(WindowsEmbeddedControllerIO.Port.Command);
            if(status!=255&&(output?(status&1)!=0:(status&2)==0))return;
            Thread.Sleep(1);
        }
        throw new IOException("EC 未在时限内回应");
    }
    void Address(ushort register)
    {
        io!.WritePort(0x4e,0x2e);io.WritePort(0x4f,0x11);io.WritePort(0x4e,0x2f);io.WritePort(0x4f,(byte)(register>>8));
        io.WritePort(0x4e,0x2e);io.WritePort(0x4f,0x10);io.WritePort(0x4e,0x2f);io.WritePort(0x4f,(byte)register);
        io.WritePort(0x4e,0x2e);io.WritePort(0x4f,0x12);io.WritePort(0x4e,0x2f);
    }
    public byte Read(ushort register)
    {
        if(direct){Address(register);return io!.ReadPort(0x4f);}
        if(register>255)throw new IOException("EC 地址空间不匹配");
        Wait();if((ec!.ReadIOPort(WindowsEmbeddedControllerIO.Port.Command)&1)!=0)throw new IOException("EC 有未完成的数据，稍后重试");
        ec.WriteIOPort(WindowsEmbeddedControllerIO.Port.Command,0x80);Wait();ec.WriteIOPort(WindowsEmbeddedControllerIO.Port.Data,(byte)register);Wait(true);
        return ec.ReadIOPort(WindowsEmbeddedControllerIO.Port.Data);
    }
    public void Write(ushort register,byte value)
    {
        if(direct){Address(register);io!.WritePort(0x4f,value);return;}
        if(register>255)throw new IOException("EC 地址空间不匹配");
        Wait();ec!.WriteIOPort(WindowsEmbeddedControllerIO.Port.Command,0x81);Wait();ec.WriteIOPort(WindowsEmbeddedControllerIO.Port.Data,(byte)register);Wait();ec.WriteIOPort(WindowsEmbeddedControllerIO.Port.Data,value);Wait();
    }
    public void Dispose()
    {
        // IT87 secondary configuration exit is a no-op, as in HC's LpcPort.
        if(entered){entered=false;try{ec?.Dispose();io?.Close();}finally{bus!.ReleaseMutex();bus.Dispose();}}
    }
}
internal sealed class EcProvider(Route route,Func<bool,IEcAccess>? accessFactory=null) : IChargeProvider,IChargeWriteAdmission
{
    internal const string X2MiniProRouteId="oxp-x2-mini-pro-direct-ec";
    IEcAccess Open()=>accessFactory?.Invoke(Direct)??new EcAccess(Direct);
    bool Direct=>route.RouteId is "oxp-x1-amd-ec" or "oxp-x1-intel-ec" or "ayaneo-ceii-bypass" or X2MiniProRouteId;
    // CEii helper defaults its high address byte to 0xD1: ECRamDirectRead(0xD1) means 0xD1D1.
    ushort Address=>route.RouteId switch{"ayaneo-ceii-bypass"=>0xd1d1,"ayaneo-cec-bypass" or "suiplay-cec-inheritance"=>0x1e,"gpd-win-mini-2025"=>0x1d,"oxp-acpi-ec"=>0xa3,X2MiniProRouteId=>0x04e5,_=>0x4a3};
    int Pause=>Direct?1:0x55;
    int Resume=>Direct?0x65:0xaa;
    public bool CanReadLimit=>!route.Software;
    public Reading Read()
    {
        using var access=Open();var raw=access.Read(Address);
        if(route.Software){if(raw!=Pause&&raw!=Resume)throw new IOException("充电旁路状态未知");return new(null,raw,raw==Pause);}
        if(raw<route.Min||raw>100)throw new IOException("EC 充电阈值未知");
        return new(raw,raw);
    }
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {
        if(route.RouteId==X2MiniProRouteId&&(!Policy.ValueAllowed(route,value)||before.Raw is not (>=50 and <=100)))
            throw new IOException("X2 Mini Pro charge limit or pre-read is outside the admitted range");
        using var access=Open();
        if(before.Raw is null||access.Read(Address)!=before.Raw.Value)throw new IOException("充电状态已被其他软件改变，请重新读取");
        // Policy writes recheck after bus acquisition and the final pre-read.
        // The owner supplies a no-op only on its existing software release path.
        requireAvailable();
        access.Write(Address,(byte)(route.Software?(value==1?Pause:Resume):value));
    }
    public void Dispose(){}
}
internal sealed class DeckProvider : IChargeProvider,IChargeWriteAdmission
{
    readonly IntPtr module;
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate IntPtr Map(IntPtr address,uint size,out IntPtr memory);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] [return:MarshalAs(UnmanagedType.Bool)] delegate bool Unmap(IntPtr memory,IntPtr address);
    readonly Map map;readonly Unmap unmap;
    public bool CanReadLimit=>true;
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFile(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    readonly bool reviewedJupiter;
    public DeckProvider(string powerRoot,Identity? identity)
    {
        // Steam Deck Tools #170 / #171 report MCBL on LCD rev 6 for these two BIOS versions.
        reviewedJupiter=identity is not null && string.Equals(identity.BoardProduct.Trim(),"Jupiter",StringComparison.OrdinalIgnoreCase)
            && identity.Bios.Trim() is "F7A0119" or "F7A0120";
        // Refuse to load an auto-installing legacy library when its driver is absent.
        using var driver=CreateFile(@"\\.\inpoutx64",0xc0000000,3,IntPtr.Zero,3,0,IntPtr.Zero);
        if(driver.IsInvalid)throw new IOException("Steam Deck 电池驱动不可用");
        var library=Path.Combine(powerRoot,"handheldcompanion-runtime","YMCC-DEVICECORE-20261018-v1","Resources","inpoutx64.dll");
        module=NativeLibrary.Load(library);
        try{map=Marshal.GetDelegateForFunctionPointer<Map>(NativeLibrary.GetExport(module,"MapPhysToLin"));unmap=Marshal.GetDelegateForFunctionPointer<Unmap>(NativeLibrary.GetExport(module,"UnmapPhysicalMemory"));}
        catch{NativeLibrary.Free(module);throw;}
    }
    byte ReadByte(long address)
    {
        var ptr=map(new IntPtr(address),1,out var handle);if(ptr==IntPtr.Zero)throw new IOException("电池固件读取失败");
        try{return Marshal.ReadByte(ptr);}finally{unmap(handle,ptr);}
    }
    void CheckFirmware()
    {
        int board=ReadByte(0xfe7003bd),fw=ReadByte(0xfe700c4c)|(ReadByte(0xfe700c4d)<<8);

        if(board==6&&!reviewedJupiter)throw new IOException("Steam Deck 06 仅支持 Jupiter F7A0119/F7A0120");
        if(!(board==6&&fw==0xb030||board==10&&fw==0xb030||board==5&&new[]{0x1010,0x1050,0x1090,0x1100}.Contains(fw)))throw new IOException("此 Steam Deck 板号或固件尚未适配");
    }
    public Reading Read()
    {
        CheckFirmware();
        int raw=ReadByte(0xfe700b9f);
        // MCBL is a byte. The user-selectable minimum is not a read validity test.
        // Keep zero in the compare-before-write fence, without claiming a percentage
        // or allowing an unknown limit to trigger unattended restore.
        TraceLog.Write("deck-charge-mcbl",new {raw,valid=raw<=100,limitKnown=raw is >0 and <=100});
        if(raw>100)throw new IOException($"Steam Deck 充电上限读数异常 (0x{raw:X2})");
        return new(raw==0?null:raw,raw);
    }
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {
        var now=Read();if(now.Raw!=before.Raw)throw new IOException("充电设置已改变，请重新读取");
        if(value is < 40 or > 100)throw new ArgumentOutOfRangeException(nameof(value));
        var ptr=map(new IntPtr(0xfe700b9f),1,out var handle);if(ptr==IntPtr.Zero)throw new IOException("电池固件写入失败");
        try{requireAvailable();Marshal.WriteByte(ptr,(byte)value);}finally{unmap(handle,ptr);}
    }
    public void Dispose()=>NativeLibrary.Free(module);
}
internal static class Providers
{
    public static IChargeProvider Open(Route route,string powerRoot,Identity identity)=>route.RouteId switch
    {
        "asus-ally-acpi"=>new AsusProvider(),"lenovo-go-conservation"=>new LenovoProvider(),"msi-claw-wmi"=>new MsiProvider(),"msi-claw-cg3em-ap"=>new MsiApProvider(),
        "valve-deck-firmware"=>new DeckProvider(powerRoot,identity),"oxp3-wmi-ec"=>new Oxp3WmiProvider(),"oxp-superx-dual-ec"=>new SuperXChargeProvider(),
        GpdChargeProvider.RouteId=>new GpdChargeProvider(route),_=>new EcProvider(route)
    };
}
