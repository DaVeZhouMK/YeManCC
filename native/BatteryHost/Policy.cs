using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
namespace YeManBatteryHost;
internal sealed record Identity(string Manufacturer, string BoardProduct, string SystemProduct, string Processor, string Bios, int EcMajor, int EcMinor)
{
    public string? BoardManufacturerRaw {get;init;}
    public string? BoardProductRaw {get;init;}
    public string? LegionSystemVersion {get;init;}
    public string Key => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes($"{Manufacturer}|{BoardProduct}|{SystemProduct}|{Processor}|{Bios}|{EcMajor}|{EcMinor}")));
}
internal sealed record MatchRule(string[] Manufacturers, string Field, string[] Values, string DeviceClass, string? ProcessorPattern, string ManufacturerMatch = "normalized-exact", string ValueMatch = "normalized-exact");
internal sealed record FirmwarePair(int BoardId,int Firmware);
internal sealed record FirmwareTuple(string Bios,int EcMajor,int EcMinor);
internal sealed record FirmwareGate(string Kind,int MajorMin,int MinorMin,string? Bios,int EcMajor,int EcMinor,FirmwarePair[]? Pairs)
{
    public FirmwareTuple[]? ProbeFirmware {get;init;}
}
internal sealed record Route(string RouteId,string Family,string Kind,MatchRule Identity,FirmwareGate FirmwareGate,int Min)
{
    public int[]? DiscreteChoices {get;init;}
    public bool Software => Kind == "software-bypass-threshold";
    public bool Fixed => Kind == "firmware-fixed";
    public int[] Choices => DiscreteChoices is not null ? (int[])DiscreteChoices.Clone() : Fixed ? [80,100] : Enumerable.Range(Math.Max(Min,50)/5, (100-Math.Max(Min,50))/5+1).Select(x=>x*5).ToArray();
}
internal static class Policy
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web){WriteIndented=false};
    public static readonly Route[] Routes;
    private static readonly YeManFanBackend.Capabilities.HcBatteryCapabilityDispatcher<Route> capabilityRoutes;
    static Policy()
    {
        using var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("YeManBatteryHost.battery-routes.json")!;
        using var buffer=new MemoryStream();stream.CopyTo(buffer);var bytes=buffer.ToArray();
        using var doc=JsonDocument.Parse(bytes);
        Routes=doc.RootElement.EnumerateArray().Select(x=>new Route(x.GetProperty("route").GetString()!,x.GetProperty("family").GetString()!,x.GetProperty("kind").GetString()!,x.GetProperty("identity").Deserialize<MatchRule>(Json)!,x.GetProperty("firmwareGate").Deserialize<FirmwareGate>(Json)!,x.GetProperty("min").GetInt32())
            {DiscreteChoices=x.TryGetProperty("choices",out var choices)?choices.Deserialize<int[]>(Json):null}).ToArray();
        capabilityRoutes=YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.Bind(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)),Routes,r=>r.RouteId,r=>r.Identity.DeviceClass);
    }
    static string Norm(string value)=>value.Trim().ToUpperInvariant();
    // LNVNB161216 alone also occurs on unrelated machines. Never replace a
    // reported machine type, or infer charge support from an attached gamepad.
    internal static bool LegionInvalidCandidate(Identity id)=>
        Norm(id.BoardManufacturerRaw??id.Manufacturer)=="LENOVO" &&
        Norm(id.BoardProductRaw??id.BoardProduct)=="LNVNB161216" &&
        Norm(id.SystemProduct)=="INVALID" && Norm(id.Processor)=="AMD RYZEN Z1 EXTREME" &&
        Regex.IsMatch(Norm(id.Bios),@"\AN3CN[0-9]{2}WW\z",RegexOptions.CultureInvariant);
    internal static bool LegionInvalidAlias(Identity id)=>LegionInvalidCandidate(id) &&
        Norm(id.LegionSystemVersion??"")=="LEGION GO 8APU1";
    public static YeManFanBackend.Capabilities.BatteryCapabilityBinding<Route>? ResolveCapability(Identity id)=>
        capabilityRoutes.Resolve(id.BoardManufacturerRaw??id.Manufacturer,id.BoardProductRaw??id.BoardProduct,
            LegionInvalidAlias(id)?"83E1":id.SystemProduct,id.Processor);
    public static Route? Resolve(Identity id)=>ResolveCapability(id)?.Consumer;
    public static bool FirmwareAllowed(Route route,Identity id)
    {
        var g=route.FirmwareGate;
        if(g.Kind=="hc-ec-components") return id.EcMajor>=0&&id.EcMajor<255&&id.EcMinor>=0&&id.EcMinor<255&&id.EcMajor>=g.MajorMin&&id.EcMinor>=g.MinorMin;
        if(g.Kind=="exact-reviewed-firmware") return Regex.IsMatch(id.Bios,@"(?:^|[^0-9])2\.10(?:$|[^0-9])")&&id.EcMajor==g.EcMajor&&id.EcMinor==g.EcMinor;
        if(g.Kind=="oxp-x2-mini-pro-field-firmware") return route.RouteId==EcProvider.X2MiniProRouteId&&
            route.Identity.Values.Any(v=>Norm(v)==Norm(id.SystemProduct))&&
            string.Equals(id.Bios.Trim(),g.Bios,StringComparison.Ordinal)&&id.EcMajor==g.EcMajor&&id.EcMinor==g.EcMinor;
        return g.Kind is "provider-probe-required" or "exact-board-firmware";
    }
    // A field tuple permits guarded validation only. Never order EC versions or
    // combine a BIOS from one board with an EC from another. The OEM profile
    // establishes the register, a matching tuple alone does not authorize writes.
    public static bool RequiresThresholdProbe(Route route,Identity id)
    {
        var g=route.FirmwareGate;
        return route.RouteId==EcProvider.X2MiniProRouteId && g.Kind=="oxp-x2-mini-pro-field-firmware" &&
            route.Identity.DeviceClass=="OneXPlayerX2MiniPro" &&
            route.Identity.Values.Any(v=>Norm(v)==Norm(id.SystemProduct)&&Norm(v)==Norm(id.BoardProduct)) &&
            id.EcMajor is >=0 and <255 && id.EcMinor is >=0 and <255 &&
            g.ProbeFirmware?.Any(pair=>string.Equals(id.Bios.Trim(),pair.Bios,StringComparison.Ordinal)&&
                id.EcMajor==pair.EcMajor&&id.EcMinor==pair.EcMinor)==true;
    }
    // Field evidence bounds an EC protocol line, never a cross-product of versions.
    // A nearby numeric BIOS on a known EC can use the guarded first-apply flow.
    // A new EC stepping also needs two distinct vendor-set limits in this session.
    internal enum Compatibility { None, SameEc, AdjacentEc }
    internal static Compatibility ClassifyFirmware(Route route,Identity id)
    {
        var gate=route.FirmwareGate;
        if(route.RouteId!=EcProvider.X2MiniProRouteId||gate.Kind!="oxp-x2-mini-pro-field-firmware"||
           route.Identity.DeviceClass!="OneXPlayerX2MiniPro"||gate.Bios is null||
           !route.Identity.Manufacturers.Any(m=>Norm(m)==Norm(id.Manufacturer))||
           !route.Identity.Values.Any(v=>Norm(v)==Norm(id.BoardProduct)&&Norm(v)==Norm(id.SystemProduct))||
           id.EcMajor is <0 or >=255||id.EcMinor is <0 or >=255||
           !Regex.IsMatch(Norm(id.Processor),@"\AAMD RYZEN AI MAX\+ 395(?: W/ RADEON 8060S(?: GRAPHICS)?)?\z",
               RegexOptions.CultureInvariant))return Compatibility.None;
        static int Minor(string text)=>text.Length==4&&text[0]=='0'&&text[1]=='.'&&
            char.IsAsciiDigit(text[2])&&char.IsAsciiDigit(text[3])?(text[2]-'0')*10+text[3]-'0':-1;
        int bios=Minor(id.Bios.Trim());
        if(bios<=0)return Compatibility.None;
        var result=Compatibility.None;
        foreach(var anchor in (gate.ProbeFirmware??[]).Prepend(new FirmwareTuple(gate.Bios,gate.EcMajor,gate.EcMinor)))
        {
            int known=Minor(anchor.Bios);
            // A familiar BIOS with different EC numbers is a conflict.
            if(known==bios)return Compatibility.None;
            if(known<=0||id.EcMajor!=anchor.EcMajor||Math.Abs(known-bios)>2)continue;
            int step=id.EcMinor-anchor.EcMinor;
            if(step==0)result=Compatibility.SameEc;
            else if(result==Compatibility.None&&step==1&&bios>known)result=Compatibility.AdjacentEc;
        }
        return result;
    }
    public static bool ValueAllowed(Route route,int value)=>route.Choices.Contains(value);
    public static int? BypassDecision(int? percent,bool ac,int target,bool paused)
    {
        if(!ac||percent is null||percent<0||percent>100||target==100)return 0;
        if(percent>=target)return 1;
        if(percent<=target-3)return 0;
        return paused?1:0;
    }
    public static int MsiEncode(int raw,int target)=>target==100 ? raw&0x7f : 0x80|target;
    public static string Unavailable(Identity id)=>Norm(id.Manufacturer).Contains("ONE-NETBOOK")||Norm(id.Manufacturer)=="AOKZOE" ? "此型号的 Windows 充电接口尚未验证，暂不能设置" : "此设备暂无可确认的充电上限接口";
}
