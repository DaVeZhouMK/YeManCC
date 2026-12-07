using System.Runtime.ExceptionServices;

namespace YeManBatteryHost;

// GPDTool 1.70 uses this charge byte only on its reviewed boards. The
// protocol is distinct from both the ACPI Mini path and the IT87 unlock.
internal sealed class GpdChargeProvider : IChargeProvider, IChargeWriteAdmission
{
    internal const string RouteId="gpd-tool-charge-ec";
    readonly Route route;
    readonly Func<SuperXCheckedLpcSession> openPort;
    readonly Func<ISuperXBusLease> openBus;
    SuperXCheckedLpcSession? port;
    ISuperXBusLease? bus;
    bool stopped,faulted;

    internal GpdChargeProvider(Route route,Func<SuperXCheckedLpcSession>? openPort=null,Func<ISuperXBusLease>? openBus=null)
    {
        if(route.RouteId!=RouteId)throw new ArgumentException("Unexpected GPD charge route",nameof(route));
        this.route=route;
        this.openPort=openPort??(()=>new SuperXCheckedLpcSession());
        this.openBus=openBus??(()=>new SuperXIsaBusLease());
    }

    public bool CanReadLimit=>true;

    static void SelectLimit(SuperXCheckedLpcSession p)
    {
        p.WritePort(0x4e,0x2e);p.WritePort(0x4f,0x11);
        p.WritePort(0x4e,0x2f);p.WritePort(0x4f,0x04);
        p.WritePort(0x4e,0x2e);p.WritePort(0x4f,0x10);
        p.WritePort(0x4e,0x2f);p.WritePort(0x4f,0x1d);
        p.WritePort(0x4e,0x2e);p.WritePort(0x4f,0x12);
        p.WritePort(0x4e,0x2f);
    }

    static byte ReadLimit(SuperXCheckedLpcSession p)
    {
        SelectLimit(p);
        byte value=p.ReadGpdDataPort();
        if(value is not (70 or 80 or 90 or 100))throw new IOException($"GPD 充电寄存器返回未知值 0x{value:X2}");
        return value;
    }

    T Access<T>(Func<SuperXCheckedLpcSession,T> operation,Action? requireAvailable=null)
    {
        if(stopped||faulted||bus is not null)throw new IOException("GPD 充电通道已停止或存在未确认操作");
        bool attemptedEntry=false;
        Exception? failure=null;
        T result=default!;
        try
        {
            bus=openBus();bus.Enter();
            requireAvailable?.Invoke();
            if(port is null){port=openPort();port.SelectSlot(1);}
            attemptedEntry=true;
            port.WritePort(0x4e,0x87);port.WritePort(0x4e,0x87);
            result=operation(port);
        }
        catch(Exception error){failure=error;}
        try{if(attemptedEntry)port!.ExitGpdConfiguration();}
        catch(Exception error){failure=failure is null?error:new AggregateException(failure,error);}
        try{if(bus is not null){bus.Dispose();bus=null;}}
        catch(Exception error){failure=failure is null?error:new AggregateException(failure,error);}
        if(failure is not null){faulted=true;ExceptionDispatchInfo.Capture(failure).Throw();}
        return result;
    }

    public Reading Read()=>Access(p=>{byte value=ReadLimit(p);return new Reading(value,value);});
    public void Write(int value,Reading before)=>Write(value,before,static ()=>{});
    public void Write(int value,Reading before,Action requireAvailable)
    {
        if(!Policy.ValueAllowed(route,value))throw new IOException("GPD 不支持该充电档位");
        Access(p=>
        {
            byte current=ReadLimit(p);
            if(current!=before.Raw)throw new IOException("充电状态已被其他软件改变，未覆盖当前值");
            if(current==value)return current;
            // The old byte was read under this same ISA lease and the data
            // port is already selected. Check admission at the write boundary.
            requireAvailable();
            p.WritePort(0x4f,(byte)value);
            byte after=ReadLimit(p);
            if(after!=value)throw new IOException("GPD 充电上限写入后回读不一致");
            return after;
        },requireAvailable);
    }

    public void Dispose()
    {
        stopped=true;
        try{if(port is not null){port.Dispose();port=null;}}
        finally{if(bus is not null){bus.Dispose();bus=null;}}
    }
}
