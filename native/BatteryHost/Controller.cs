using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
namespace YeManBatteryHost;
internal sealed record Preference(int Schema,string IdentityKey,string RouteId,int Target,bool Managed)
{
    // Bound by ReloadStore to this identity (including BIOS/EC) and route.
    [System.Text.Json.Serialization.JsonIgnore(Condition=System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool ThresholdWriteVerified {get;init;}
}
internal sealed record Recovery(int Schema,string IdentityKey,string RouteId,int? OriginalRaw,int? OwnedRaw,bool Software)
{
    // Forward-compatible annotations survive updates to the same owned journal.
    [System.Text.Json.Serialization.JsonExtensionData]
    public Dictionary<string,JsonElement>? Extra {get;init;}
}
internal sealed record Snapshot(int Schema,bool Ok,bool Supported,bool BatteryPresent,string Model,string Family,string Kind,int[] Choices,int? CurrentLimit,int? RequestedLimit,bool Managed,string Verification,string Fence,string Reason)
{
    public string? CapabilityId {get;init;}
    public string? CapabilityRuleId {get;init;}
    public string? CapabilityOrigin {get;init;}
    public bool? CapabilityDeclaredByFrozenHc {get;init;}
    public string? CapabilityCatalogSha256 {get;init;}
    internal bool NoChargeRouteForGet {get;init;}
}
internal class Store(string directory,Func<bool>? requestCurrent=null)
{
    const int MaxBytes=16384;
    void RequireRequestCurrent(){if(requestCurrent is not null&&!requestCurrent())throw new IOException("BOOT_CHARGE_REQUEST_EXPIRED");}
    public string DirectoryPath=>directory;
    static void ValidateJournal(string text)
    {
        using var doc=JsonDocument.Parse(text);
        if(doc.RootElement.ValueKind!=JsonValueKind.Object)throw new IOException("充电恢复记录必须是对象");
        string[] names=["schema","identityKey","routeId","originalRaw","ownedRaw","software"];
        var fields=new Dictionary<string,JsonElement>(StringComparer.OrdinalIgnoreCase);
        foreach(var property in doc.RootElement.EnumerateObject())
            if(names.Contains(property.Name,StringComparer.OrdinalIgnoreCase)&&!fields.TryAdd(property.Name,property.Value))
                throw new IOException("充电恢复记录含重复字段");
        if(names.Any(n=>!fields.ContainsKey(n)))throw new IOException("充电恢复记录缺少必需字段");
        if(fields["schema"].ValueKind!=JsonValueKind.Number||!fields["schema"].TryGetInt32(out _))throw new IOException("充电恢复版本类型异常");
        foreach(var name in new[]{"identityKey","routeId"})
            if(fields[name].ValueKind!=JsonValueKind.String||string.IsNullOrWhiteSpace(fields[name].GetString()))throw new IOException("充电恢复身份类型异常");
        foreach(var name in new[]{"originalRaw","ownedRaw"})
            if(fields[name].ValueKind!=JsonValueKind.Null&&(fields[name].ValueKind!=JsonValueKind.Number||!fields[name].TryGetInt32(out _)))throw new IOException("充电恢复原值类型异常");
        if(fields["software"].ValueKind is not (JsonValueKind.True or JsonValueKind.False))throw new IOException("充电恢复方式类型异常");
    }
    public virtual T? Load<T>(string name)
    {
        var p=Path.Combine(directory,name);FileAttributes attributes;
        // File.Exists hides access errors and directories as absence. Only actual
        // missing paths are defaults; an unreadable existing journal stays debt.
        try{attributes=File.GetAttributes(p);}
        catch(FileNotFoundException){return default;}
        catch(DirectoryNotFoundException)
        {
            try{if((File.GetAttributes(directory)&FileAttributes.Directory)==0)throw new IOException("电池状态目录不是目录");}
            catch(FileNotFoundException){return default;}
            catch(DirectoryNotFoundException){return default;}
            throw;
        }
        if((attributes&(FileAttributes.Directory|FileAttributes.ReparsePoint))!=0)throw new IOException("电池状态文件类型异常");
        using var stream=new FileStream(p,FileMode.Open,FileAccess.Read,FileShare.Read);
        if(stream.Length==0||stream.Length>MaxBytes)throw new IOException("电池设置文件为空或过大");
        using var reader=new StreamReader(stream,new UTF8Encoding(false,true),true);
        var text=reader.ReadToEnd();
        if(typeof(T)==typeof(Recovery))ValidateJournal(text);
        return JsonSerializer.Deserialize<T>(text,Policy.Json)??throw new IOException("电池设置文件损坏");
    }
    public virtual void Save<T>(string name,T value,Action? requireCommit=null)
    {
        var bytes=JsonSerializer.SerializeToUtf8Bytes(value,Policy.Json);
        if(bytes.Length>MaxBytes)throw new IOException("电池设置文件过大，未覆盖原文件");
        if(typeof(T)==typeof(Recovery))
        {
            ValidateJournal(Encoding.UTF8.GetString(bytes));
            _=Load<Recovery>(name); // Never overwrite a newly corrupt or unreadable original.
        }
        RequireRequestCurrent();requireCommit?.Invoke();Directory.CreateDirectory(directory);var path=Path.Combine(directory,name);var temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{using(var f=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){f.Write(bytes);f.Flush(true);}RequireRequestCurrent();requireCommit?.Invoke();File.Move(temp,path,true);}
        finally{if(File.Exists(temp))File.Delete(temp);}
    }
    public virtual void Clear(string name,Action? requireCommit=null)
    {
        var p=Path.Combine(directory,name);
        if(name==Controller.RecoveryFile&&Load<Recovery>(name) is null)throw new IOException("充电恢复记录缺失，未确认归还记录已清理");
        RequireRequestCurrent();requireCommit?.Invoke();File.Delete(p);
    }
}
internal sealed class Controller
{
    public const string SettingsFile="battery-charge.settings.json",RecoveryFile="battery-charge.recovery.json";
    readonly object gate=new();
    readonly Identity identity;
    readonly Route? route;
    readonly YeManFanBackend.Capabilities.BatteryCapabilityBinding<Route>? capability;
    readonly Func<IChargeProvider> open;
    readonly bool probeFirmware;
    readonly Policy.Compatibility firmwareMatch;
    int? initialCandidateLimit;
    bool thresholdChangeSeen;
    bool NeedsExternalChange=>firmwareMatch==Policy.Compatibility.AdjacentEc&&FirstThresholdWrite&&!thresholdChangeSeen;
    void ResetCandidate()
    {
        if(firmwareMatch!=Policy.Compatibility.AdjacentEc)return;
        initialCandidateLimit=null;thresholdChangeSeen=false;
    }
    bool FirstThresholdWrite=>probeFirmware&&preference?.ThresholdWriteVerified!=true;
    readonly Func<(bool Present,bool Ac,int? Percent)> power;
    readonly Store store;
    readonly Func<bool> ready;
    readonly Func<bool> requestCurrent;
    void RequireRequestCurrent(){if(!requestCurrent())throw new IOException("BOOT_CHARGE_REQUEST_EXPIRED");}
    readonly string session=Guid.NewGuid().ToString("N");
    Preference? preference;
    Recovery? recovery;
    int revision;
    bool active,conflict;
    bool resumeCleanupPending,resumeAdmissionDeferred,resumeCleanupRunning;
    int resumeCleanupAttempts;
    const int MaxResumeCleanupAttempts=3;
    bool invalidStore,journalUnresolved;
    volatile bool suspended;
    string warning="";
    string verification="unknown";
    int? expectedRaw;
    readonly Func<bool>? batteryPresentForAdmission;
    public Controller(Identity identity,Store store,Func<Route,IChargeProvider> factory,Func<(bool Present,bool Ac,int? Percent)>? power=null,Func<bool>? ready=null,Func<bool>? requestCurrent=null,Func<bool>? batteryPresentForAdmission=null)
    {
        this.batteryPresentForAdmission=batteryPresentForAdmission;
        this.identity=identity;this.store=store;capability=Policy.ResolveCapability(identity);route=capability?.Consumer;open=()=>factory(route??throw new IOException("未知机型"));this.power=power??WindowsFacts.Power;
        firmwareMatch=route is null?Policy.Compatibility.None:Policy.ClassifyFirmware(route,identity);
        probeFirmware=route is not null&&(Policy.RequiresThresholdProbe(route,identity)||firmwareMatch!=Policy.Compatibility.None);
        if(route is not null&&route.RouteId==EcProvider.X2MiniProRouteId)
            TraceLog.Write("charge-compatibility",new {route=route.RouteId,identity.Bios,identity.EcMajor,identity.EcMinor,
                decision=firmwareMatch!=Policy.Compatibility.None?firmwareMatch.ToString():
                    probeFirmware?"field-probe":Policy.FirmwareAllowed(route,identity)?"reviewed":"rejected",
                address="0x04E5",providerOpened=false,writeAttempted=false});
        this.ready=ready??(static ()=>true);this.requestCurrent=requestCurrent??(static ()=>true);
        ReloadStore();
    }
    // Keep known ownership in memory on every failed reload. Missing/corrupt IO
    // cannot acknowledge a debt; only an explicit refresh retries persistence.
    void StorageFailure(Exception error)
    {
        active=false;invalidStore=true;conflict=true;verification="unknown";
        warning="电池恢复记录未确认："+error.Message;revision++;
    }
    void ValidateRecovery(Recovery? value)
    {
        if(value is null)return;
        if(value.Schema!=1||route is null||value.IdentityKey!=identity.Key||value.RouteId!=route.RouteId||value.Software!=route.Software)
            throw new IOException("充电恢复记录与当前设备或接口不匹配");
        if(value.OriginalRaw is <0 or >255||value.OwnedRaw is <0 or >255)
            throw new IOException("充电恢复原值范围异常");
        if(value.Software&&(value.OriginalRaw!=ResumeRaw||(value.OwnedRaw!=ResumeRaw&&value.OwnedRaw!=PauseRaw)))
            throw new IOException("充电恢复记录不能证明原始正常充电值");
    }
    static bool SameOwner(Recovery a,Recovery b)=>a.Schema==b.Schema&&a.IdentityKey==b.IdentityKey&&a.RouteId==b.RouteId&&a.OriginalRaw==b.OriginalRaw&&a.Software==b.Software;
    void ReloadStore()
    {
        Exception? error=null;Preference? savedPreference=null;
        try
        {
            savedPreference=store.Load<Preference>(SettingsFile);
            if(savedPreference is not null&&(savedPreference.Schema!=1||route is null||savedPreference.IdentityKey!=identity.Key||savedPreference.RouteId!=route.RouteId||!Policy.ValueAllowed(route,savedPreference.Target)))savedPreference=null;
        }
        catch(Exception e){error=e;}
        try
        {
            var saved=store.Load<Recovery>(RecoveryFile);ValidateRecovery(saved);
            if(saved is null&&(recovery is not null||journalUnresolved))throw new IOException("仍有未确认的充电归还责任，恢复记录缺失");
            if(saved is not null&&recovery is not null&&!SameOwner(saved,recovery))throw new IOException("恢复原值已变化，保留尚未归还的旧责任");
            recovery=saved;journalUnresolved=false;
        }
        catch(Exception e){journalUnresolved=true;error=e;}
        if(error is not null){StorageFailure(error);return;}
        preference=savedPreference;invalidStore=false;active=false;expectedRaw=null;
        conflict=recovery is {Software:false};verification=conflict?"unconfirmed":"unknown";
        warning=conflict?"上次设置结果未确认，请重新读取后再应用":"";
    }
    void EnsureJournal(Action? requireReadAdmission=null)
    {
        if(invalidStore)throw new IOException(warning);
        bool admissionDenied=false;
        try
        {
            var saved=store.Load<Recovery>(RecoveryFile);
            try{requireReadAdmission?.Invoke();}catch{admissionDenied=true;throw;}
            ValidateRecovery(saved);
            if(saved is null&&recovery is not null)throw new IOException("充电归还记录意外缺失");
            if(saved is not null)
            {
                if(recovery is null){recovery=saved;throw new IOException("出现新的未确认充电记录，请明确刷新后处理");}
                if(!SameOwner(saved,recovery)||saved.OwnedRaw!=recovery.OwnedRaw)throw new IOException("充电恢复原值或已拥有值已被修改，未接管新记录");
            }
            recovery=saved;
        }
        catch(Exception e)when(!admissionDenied){requireReadAdmission?.Invoke();journalUnresolved=true;StorageFailure(e);throw;}
    }
    void SaveRecovery(Recovery next)
    {
        ValidateRecovery(next);
        try{store.Save(RecoveryFile,next);recovery=next;}
        catch(Exception e)
        {
            // A write may have committed before an IO error was returned. Read
            // back at most once; never guess that it failed or discard old debt.
            bool verifiedOwner=false;
            try
            {
                var saved=store.Load<Recovery>(RecoveryFile);ValidateRecovery(saved);
                if(saved is not null&&SameOwner(saved,next)){recovery=saved;verifiedOwner=true;}
                else if(saved is not null||recovery is not null)journalUnresolved=true;
            }
            catch{journalUnresolved=true;}
            StorageFailure(e);
            // An unchanged, re-read valid owner may still return a paused device
            // to its recorded original. Do not abandon that existing duty just
            // because saving the next policy byte failed.
            if(verifiedOwner){invalidStore=false;journalUnresolved=false;}
            throw;
        }
    }

    void ClearRecovery(Action? requireCommit=null)
    {
        EnsureJournal();
        bool denied=false;
        void RequireClearCommit(){try{requireCommit!.Invoke();}catch{denied=true;throw;}}
        try{store.Clear(RecoveryFile,requireCommit is null?null:RequireClearCommit);}
        catch(Exception e)when(!denied){StorageFailure(e);throw;}
        recovery=null;journalUnresolved=false;
    }
    bool MsiChargeRoute=>route?.RouteId is "msi-claw-wmi" or "msi-claw-cg3em-ap";
    int PauseRaw=>route?.RouteId=="ayaneo-ceii-bypass"?1:0x55;
    int ResumeRaw=>route?.RouteId=="ayaneo-ceii-bypass"?0x65:0xaa;
    string Fence(Reading? reading)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{session}|{identity.Key}|{revision}|{reading?.Raw}")));
    Snapshot State(bool ok,bool supported,Reading? reading,string reason="")=>new(1,ok,supported,power().Present,identity.BoardProduct,route?.Family??"",route?.Kind??"unsupported",route?.Choices??[],reading?.Limit,preference?.Target,!invalidStore&&(preference?.Managed==true||recovery?.Software==true),verification,Fence(reading),string.IsNullOrEmpty(reason)?warning:reason) {CapabilityId=capability?.Descriptor.DeviceId,CapabilityRuleId=capability?.Descriptor.RuleId,CapabilityOrigin=capability?.Descriptor.Origin,CapabilityDeclaredByFrozenHc=capability?.Descriptor.DeclaredByFrozenHc,CapabilityCatalogSha256=YeManFanBackend.Capabilities.HcBatteryCapabilityCatalog.CatalogSha256};
    readonly List<IChargeProvider> providerCleanupDebt=new();
    string providerCleanupReason="";
    sealed class ProviderLease(Controller owner,IChargeProvider provider) : IChargeProvider
    {
        bool closed;
        public bool CanReadLimit=>provider.CanReadLimit;
        public Reading Read()
        {
            var first=provider.Read();
            if(!owner.probeFirmware)return first;
            if(!provider.CanReadLimit||first.Raw is not int raw||first.Limit!=raw||
               !Policy.ValueAllowed(owner.route!,raw))
                throw new IOException("充电上限读数不在支持的档位内");
            owner.RequireAvailable();
            var second=provider.Read();
            owner.RequireAvailable();
            if(second!=first)throw new IOException("充电上限读数不稳定，请重新读取");
            return first;
        }
        public void Write(int value,Reading before)=>Write(value,before,null);
        internal void Write(int value,Reading before,Action? requireOperationAdmission)
        {
            void RequireAtProvider(){owner.RequireAvailable();requireOperationAdmission?.Invoke();}
            owner.RequireRequestCurrent();
            requireOperationAdmission?.Invoke();
            if(provider is IChargeWriteAdmission guarded)guarded.Write(value,before,
                owner.route?.Software==true?owner.RequireRequestCurrent:RequireAtProvider);
            else provider.Write(value,before); // Preserve existing explicit restoration during suspend/stop.
        }
        internal void WritePolicy(int value,Reading before,Action? requireOperationAdmission)
        {
            void RequireAtProvider(){owner.RequirePolicyAvailable();requireOperationAdmission?.Invoke();}
            RequireAtProvider();
            if(provider is IChargeWriteAdmission guarded)guarded.Write(value,before,RequireAtProvider);
            else provider.Write(value,before);
        }
        public void Dispose()
        {
            if(closed)return;
            try{provider.Dispose();closed=true;}
            catch(Exception error)
            {
                if(!owner.providerCleanupDebt.Any(other=>ReferenceEquals(other,provider)))owner.providerCleanupDebt.Add(provider);
                owner.active=false;owner.verification="unknown";
                owner.providerCleanupReason="硬件通道清理尚未完成："+error.Message;
                owner.warning=owner.providerCleanupReason;owner.revision++;
                throw new IOException(owner.providerCleanupReason,error);
            }
        }
    }
    ProviderLease OpenOwnedProvider()
    {
        if(providerCleanupDebt.Count!=0)throw new IOException("原硬件通道尚未归还，未创建新终端");
        return new ProviderLease(this,open());
    }
    void RetryProviderCleanup()
    {
        Exception? first=null;
        foreach(var provider in providerCleanupDebt.ToArray().Reverse())
        {
            try
            {
                provider.Dispose();
                int index=providerCleanupDebt.FindIndex(other=>ReferenceEquals(other,provider));
                if(index>=0)providerCleanupDebt.RemoveAt(index);
            }
            catch(Exception error){first??=error;}
        }
        if(first is not null)throw new IOException("原硬件通道仍未确认归还",first);
        if(!conflict&&warning==providerCleanupReason)warning="";
        providerCleanupReason="";
    }
    sealed class PolicyAdmissionExpiredException(IOException cause) : IOException(cause.Message,cause);
    void RequirePolicyAvailable()
    {
        try{RequireAvailable();}
        catch(IOException cause){throw new PolicyAdmissionExpiredException(cause);}
    }
    void RequireAvailable()
    {
        RequireRequestCurrent();
        if(route is null)throw new IOException(Policy.Unavailable(identity));
        if(!(batteryPresentForAdmission?.Invoke()??power().Present))
        {
            ResetCandidate();
            if(route.RouteId==EcProvider.X2MiniProRouteId)
                TraceLog.Write("charge-firmware-battery-absent",new {route=route.RouteId,identity.Bios,identity.EcMajor,identity.EcMinor,
                    eligibility=probeFirmware?"probe":Policy.FirmwareAllowed(route,identity)?"reviewed":"unsupported",
                    batteryPresent=false});
            throw new IOException("未检测到内置电池");
        }
        if(!probeFirmware&&!Policy.FirmwareAllowed(route,identity))
        {
            // Reuse the identity facts already collected for this consumer. A
            // rejected route never opens an EC endpoint merely for diagnostics.
            TraceLog.Write("firmware-admission-rejected",new {
                route=route.RouteId,deviceClass=route.Identity.DeviceClass,
                observed=new {identity.Manufacturer,identity.BoardProduct,identity.SystemProduct,identity.Bios,
                    identity.EcMajor,identity.EcMinor,
                    ecMajorKnown=identity.EcMajor>=0&&identity.EcMajor<255,
                    ecMinorKnown=identity.EcMinor>=0&&identity.EcMinor<255,
                    source="Win32_BIOS.EmbeddedControllerMajorVersion/EmbeddedControllerMinorVersion;SMBIOSBIOSVersion"},
                required=route.FirmwareGate,allowed=false,providerOpened=false,
                scope="firmware-admission-only;no-EC-IO;no-write"});
            throw new IOException("当前 EC 或 BIOS 版本尚未通过充电接口校验");
        }
        if(suspended||!ready())throw new IOException("正在停止、睡眠或恢复，充电设置稍后可用");
    }
    public Snapshot Read()
    {
        lock(gate)return ReadLocked(out _);
    }
    internal Snapshot ReadForGet(Action? requireReadAdmission,bool settingsObservation=false)
    {
        lock(gate)return ReadLocked(out _,reportThroughGetResult:true,requireReadAdmission:requireReadAdmission,settingsObservation:settingsObservation);
    }
    Snapshot ReadLocked(out bool transportReadFailed,bool reportThroughGetResult=false,Action? requireReadAdmission=null,bool settingsObservation=false)
    {
        transportReadFailed=false;
        try
        {
            requireReadAdmission?.Invoke();
            EnsureJournal(requireReadAdmission);
            // The host logs this expected admission result with the get receipt.
            if(reportThroughGetResult&&route is null)
            {
                RequireRequestCurrent();
                return State(false,false,null,Policy.Unavailable(identity)) with {NoChargeRouteForGet=true};
            }
            RequireAvailable();
            requireReadAdmission?.Invoke();
            transportReadFailed=true;
            using var p=OpenOwnedProvider();
            requireReadAdmission?.Invoke();
            var read=p.Read();
            var canReadLimit=p.CanReadLimit;
            transportReadFailed=false;
            // The sampled observation may outlive its original Ready publication.
            // Do not adopt it into the new session's conflict or verification state.
            requireReadAdmission?.Invoke();
            if(NeedsExternalChange&&!conflict)
            {
                // Only foreground settings observations count. Boot restore, Apply
                // preflight, error recovery and the two samples of one read do not.
                if(settingsObservation&&read.Limit is int current)
                {
                    initialCandidateLimit??=current;
                    thresholdChangeSeen=current!=initialCandidateLimit;
                }
                if(NeedsExternalChange)
                {
                    TraceLog.Write("charge-compatibility-observation",new {identity.Bios,identity.EcMajor,identity.EcMinor,
                        threshold=read.Limit,matchingReads=2,writeAttempted=false});
                    return State(true,false,read,"请用原厂工具更改一次充电上限，退出原厂工具后重新进入此页") with
                        {Verification="probe-observe",Choices=[]};
                }
            }
            if(canReadLimit&&!conflict)verification=read.Limit is null?"unknown":FirstThresholdWrite?"probe-readback":"readback";
            if(probeFirmware)TraceLog.Write("charge-firmware-probe",new {route=route!.RouteId,identity.Bios,identity.EcMajor,identity.EcMinor,
                threshold=read.Limit,matchingReads=2,writeVerified=!FirstThresholdWrite,writeAttempted=false});
            if(active&&expectedRaw!=read.Raw){active=false;conflict=true;warning="充电状态被其他程序修改，软件限充已暂停";verification="conflict";revision++;}
            return State(true,!conflict,read);
        }
        catch(Exception e){ResetCandidate();TraceLog.Error("controller-read-error",e);return State(false,false,null,e.Message);}
    }
    public Snapshot Apply(string fence,int target)=>Apply(fence,target,out _);
    internal Snapshot Apply(string fence,int target,Action? requireOperationAdmission)=>Apply(fence,target,out _,requireOperationAdmission);
    internal Snapshot ApplyFromSettings(string fence,int target,Action? requireOperationAdmission)=>
        Apply(fence,target,out _,requireOperationAdmission,manual:true);
    Snapshot Apply(string fence,int target,out bool transportReadFailed,Action? requireOperationAdmission=null,bool manual=false)
    {
        lock(gate)
        {
            Reading? before=null;
            bool preferenceCommitDenied=false;
            transportReadFailed=false;
            try
            {
                requireOperationAdmission?.Invoke();EnsureJournal();RequireAvailable();if(route is null||!Policy.ValueAllowed(route,target))return State(false,false,null,"此机型不支持所选充电档位");
                if(NeedsExternalChange)
                    return State(false,false,null,"尚未观察到原厂充电上限变化");
                if(FirstThresholdWrite&&!manual)
                    return State(false,false,null,"当前固件首次限充需在设置页手动应用");
                transportReadFailed=true;
                using var p=OpenOwnedProvider();var observed=p.Read();
                transportReadFailed=false;
                RequireAvailable();requireOperationAdmission?.Invoke(); // Still use the original permit if public Ready has already returned.
                before=observed; // Keep preflight rejection separate from an uncertain submitted write.
                if(fence!=Fence(before))return State(false,!conflict,before,"充电状态已更新，请确认当前值后重新应用");
                if(conflict)throw new IOException("存在未解决的充电恢复记录，请先停止软件限充或核对厂商设置");
                // A boot-mode set can arrive independently of StartSaved. A flag-only
                // MSI response must not grant either path unattended write access.
                if(MsiChargeRoute&&before.Limit is null&&!manual)
                {
                    TraceLog.Write("msi-charge-manual-required",new {route.RouteId,identity.BoardProduct,
                        before.Raw,target,writeAttempted=false});
                    return State(false,true,before,"当前充电上限未知，请在设置页手动应用") with {Verification="unknown"};
                }
                if(route.Software)
                {
                    if(active && expectedRaw!=before.Raw)throw new IOException("充电状态已被其他程序修改，请先停止软件限充");
                    if(target==100)return ReleaseLocked(requireOperationAdmission);
                    if(!active&&before.Paused==true)throw new IOException("旁路充电已由其他程序开启，请先关闭厂商软件的旁路设置");
                    var owner=recovery??new(1,identity.Key,route.RouteId,before.Raw,before.Raw,true);
                    requireOperationAdmission?.Invoke();SaveRecovery(owner); // durable owner before any bypass write
                    var next=new Preference(1,identity.Key,route.RouteId,target,true);RequireAvailable();requireOperationAdmission?.Invoke();store.Save(SettingsFile,next);preference=next;
                    active=true;expectedRaw=before.Raw;warning="";verification="software-active";revision++;
                    TickLocked(requireOperationAdmission);var result=Read();return result with {Ok=!conflict&&result.Ok};
                }
                if(FirstThresholdWrite&&before.Limit==target)
                    return State(false,true,before,"请先选择与当前不同的档位，写入并回读后才可自动恢复");
                var desired=new Preference(1,identity.Key,route.RouteId,target,true)
                    {ThresholdWriteVerified=probeFirmware};
                if(p.CanReadLimit&&before.Limit==target)
                {
                    void RequirePreferenceCommit()
                    {
                        try
                        {
                            RequireAvailable();
                            requireOperationAdmission?.Invoke();
                        }
                        catch
                        {
                            preferenceCommitDenied=true;
                            throw;
                        }
                    }
                    store.Save(SettingsFile,desired,RequirePreferenceCommit);
                    preference=desired;
                    verification="readback";
                    warning="";
                    revision++;
                    return State(true,true,before);
                }
                requireOperationAdmission?.Invoke();SaveRecovery(new(1,identity.Key,route.RouteId,before.Raw,null,false));
                RequireAvailable(); // Stop/power changes during pre-read must precede any new firmware write.
                p.Write(target,before,requireOperationAdmission);
                var after=p.Read();
                RequireAvailable(); // Preserve the unconfirmed journal if readback crossed a power revocation.
                if(MsiChargeRoute)
                {
                    requireOperationAdmission?.Invoke();
                    TraceLog.Write("msi-charge-readback",new {route.RouteId,identity.BoardProduct,identity.Bios,
                        beforeRaw=before.Raw,target,afterRaw=after.Raw,after.Limit,manual,
                        matched=after.Limit==target,physicalCutoffVerified=false},true);
                }
                if(p.CanReadLimit&&after.Limit!=target)throw new IOException("写入后回读不一致；显示实际值，请检查厂商软件是否同时控制充电");
                if(probeFirmware)
                {
                    requireOperationAdmission?.Invoke();
                    TraceLog.Write("charge-firmware-verified",new {route=route.RouteId,identity.Bios,identity.EcMajor,identity.EcMinor,
                        before=before.Limit,target,after=after.Limit,manual,scope="EC threshold readback"},true);
                    store.Save(SettingsFile,desired,()=>{RequireAvailable();requireOperationAdmission?.Invoke();});
                }
                else if(MsiChargeRoute)
                    store.Save(SettingsFile,desired,()=>{RequireAvailable();requireOperationAdmission?.Invoke();});
                else store.Save(SettingsFile,desired);
                preference=desired;ClearRecovery();
                verification=p.CanReadLimit?"readback":"acknowledged";warning="";revision++;
                return State(true,true,after);
            }
            catch(Exception e)
            {
                TraceLog.Error("controller-apply-error",e,new {target,preflightCompleted=before is not null});
                // A rejected input or failed preflight must not disable an already-running software policy.
                if(before is null||preferenceCommitDenied)return State(false,false,null,e.Message);
                warning=e.Message;revision++;
                if(recovery is not null){active=false;conflict=true;verification=invalidStore?"unknown":"unconfirmed";}
                // Do not re-enter GPD Super I/O in the failed request. Exit or
                // power admission may have failed; the next explicit read owns its own lease.
                if(route?.RouteId==GpdChargeProvider.RouteId)return State(false,false,null,warning);
                try{using var p=OpenOwnedProvider();return State(false,!conflict,p.Read(),warning);}catch{return State(false,false,null,warning);}
            }
        }
    }
    // An uncertain firmware request is never replayed. A fresh read acknowledges the uncertainty;
    // the next explicit Apply can then replace it, rather than repeating an old target on restart.
    public Snapshot Acknowledge(Action? requireOperationAdmission=null)
    {
        lock(gate)
        {
            try
            {
                requireOperationAdmission?.Invoke();
                RetryProviderCleanup();
                if(invalidStore){ReloadStore();if(invalidStore)return State(false,false,null,warning);}
                EnsureJournal();
                void RequireCommit(){RequireAvailable();requireOperationAdmission?.Invoke();}
                if(recovery is {Software:false}&&route is not null&&recovery.IdentityKey==identity.Key)
                {
                    RequireCommit();using var p=OpenOwnedProvider();_ = p.Read();
                    // A newer public Ready cannot authorize this slow acknowledgement.
                    // The two durable steps retain their order; if only the preference
                    // was committed, keep the recovery journal for a fresh request.
                    RequireCommit();
                    if(preference is {Managed:true}){
                        var disabled=preference with {Managed=false};store.Save(SettingsFile,disabled,RequireCommit);preference=disabled;
                    }
                    ClearRecovery(RequireCommit);conflict=false;warning="";revision++;
                }
                requireOperationAdmission?.Invoke();
                var result=Read();
                requireOperationAdmission?.Invoke();
                return result;
            }
            catch(Exception e){TraceLog.Error("controller-read-error",e);return State(false,false,null,e.Message);}
        }
    }
    void RestoreOwned()
    {
        EnsureJournal();
        if(recovery is not {Software:true})return;
        if(route is null||recovery.IdentityKey!=identity.Key||recovery.RouteId!=route.RouteId)throw new IOException("恢复记录与当前设备不匹配");
        using var p=OpenOwnedProvider();var current=p.Read();
        if(current.Raw!=recovery.OriginalRaw)
        {
            if(current.Raw!=recovery.OwnedRaw)throw new IOException("电池旁路已被外部修改，未覆盖外部状态");
            p.Write(0,current);if(p.Read().Raw!=recovery.OriginalRaw)throw new IOException("尚未确认恢复正常充电");
        }
        ClearRecovery();expectedRaw=null;active=false;
    }
    Snapshot ReleaseLocked(Action? requireOperationAdmission=null)
    {
        try
        {
            EnsureJournal();
            if(route?.Software!=true || invalidStore)throw new IOException("无法自动恢复此记录，请核对厂商充电设置");
            // Refusing a new stop intent is not an ownership or restoration failure.
            try{requireOperationAdmission?.Invoke();}
            catch(Exception e){return State(false,false,null,e.Message);}
            // After committing the stop intent, returning old ownership never borrows the user lease.
            active=false;
            var disabled=new Preference(1,identity.Key,route.RouteId,100,false);store.Save(SettingsFile,disabled);preference=disabled;
            RestoreOwned();conflict=false;verification="unmanaged";warning="";revision++;return Read();
        }
        catch(Exception e){conflict=true;warning=e.Message;verification=invalidStore?"unknown":"unconfirmed";return State(false,false,null,warning);}
    }
    public Snapshot Release()=>Release(null);
    internal Snapshot Release(Action? requireOperationAdmission)
    {
        lock(gate)
        {
            try{RetryProviderCleanup();}catch(Exception error){return State(false,false,null,error.Message);}
            if(invalidStore){ReloadStore();if(invalidStore)return State(false,false,null,warning);}
            return ReleaseLocked(requireOperationAdmission);
        }
    }
    void TickLocked(Action? requireOperationAdmission=null)
    {
        if(resumeCleanupPending){RetryResumeCleanup();if(resumeCleanupPending)return;}
        if(!active||suspended||route is null||preference is null)return;
        if(!resumeCleanupRunning)resumeCleanupAttempts=0;
        try
        {
            EnsureJournal();using var p=OpenOwnedProvider();var current=p.Read();
            if(current.Raw!=expectedRaw)throw new IOException("检测到其他软件改变充电状态，已暂停软件限充");
            var facts=power();int decision=Policy.BypassDecision(facts.Percent,facts.Present&&facts.Ac,preference.Target,current.Paused==true)??0;
            if((current.Paused==true)==(decision==1))return;
            // A new pause needs current admission. Returning the owned byte
            // to normal charging keeps its existing restoration authority.
            if(decision==1){RequirePolicyAvailable();requireOperationAdmission?.Invoke();}
            int wantedRaw=decision==1?PauseRaw:ResumeRaw;
            var nextRecovery=recovery! with {OwnedRaw=wantedRaw};
            if(decision==1)
            {
                SaveRecovery(nextRecovery); // Record a new pause before submitting it.
                p.WritePolicy(decision,current,requireOperationAdmission);
            }
            else
            {
                p.Write(decision,current);
            }
            var after=p.Read();
            if(after.Raw!=wantedRaw)throw new IOException("未能确认旁路充电状态");
            // Retain ownership of the paused byte until normal charging is confirmed.
            if(decision!=1)SaveRecovery(nextRecovery);
            expectedRaw=after.Raw;revision++;
        }
        catch(Exception e)
        {
            active=false;conflict=true;warning=e.Message;verification=invalidStore?"unknown":"unconfirmed";
            // Only restore a byte that still equals our journalled write. Never guess through a read failure.
            try
            {
                RestoreOwned();
                // Only a known unsubmitted policy refusal, followed by a
                // verified return and cleared journal, may resume later.
                if(e is PolicyAdmissionExpiredException&&recovery is null)
                {
                    conflict=false;
                    if(!ready()&&preference.Managed&&resumeCleanupAttempts<MaxResumeCleanupAttempts)
                        resumeCleanupPending=resumeAdmissionDeferred=true;
                }
            }
            catch(Exception cleanup){warning+="；"+cleanup.Message;}
        }
    }
    public void Tick(){lock(gate)TickLocked();}
    public void RecoverSoftware(Action? requireReadAdmission=null)
    {
        lock(gate){if(!invalidStore&&recovery is {Software:true})_=StartSavedLocked(requireReadAdmission);}
    }
    public void StartSaved()
    {
        lock(gate)_=StartSavedLocked();
    }
    bool StartSavedLocked(Action? requireReadAdmission=null)
    {
        bool retryTransportOpen=false;
        try
        {
            requireReadAdmission?.Invoke();EnsureJournal(requireReadAdmission);RequireAvailable();requireReadAdmission?.Invoke();
            if(invalidStore||active)return false;
            bool restoring=recovery is {Software:true};
            if(restoring){RestoreOwned();conflict=false;}
            else if(recovery is not null){conflict=true;warning="上次充电设置结果未确认，请重新读取并确认";return false;}
            if(conflict||preference?.Managed!=true||FirstThresholdWrite)return false;
            var s=ReadLocked(out var transportReadFailed,requireReadAdmission:requireReadAdmission);
            requireReadAdmission?.Invoke();
            if(!s.Supported)return !restoring&&transportReadFailed;
            // A valid transport with an unknown value allows an explicit user
            // setting, but cannot authorize unattended startup/resume replay.
            retryTransportOpen=!restoring;
            using(var p=OpenOwnedProvider())
            {
                retryTransportOpen=false;
                if(p.CanReadLimit&&s.CurrentLimit is null)
                {
                    warning="当前充电上限未知，未自动恢复；请手动选择档位后应用";
                    if(MsiChargeRoute)TraceLog.Write("saved-charge-restore-skipped",new {route!.RouteId,s.RequestedLimit,s.Verification,reason="current-limit-unknown",writeAttempted=false},true);
                    return false;
                }
            }
            _=Apply(s.Fence,preference.Target,out var applyReadFailed,requireReadAdmission);
            return !restoring&&applyReadFailed;
        }
        catch(Exception e){warning=e.Message;}
        return retryTransportOpen;
    }
    public void Suspend()
    {
        suspended=true;
        lock(gate){ResetCandidate();resumeCleanupPending=resumeAdmissionDeferred=false;resumeCleanupAttempts=0;active=false;try{RestoreOwned();}catch(Exception e){warning=e.Message;conflict=true;}}
    }
    void RetryResumeCleanup()
    {
        if(!resumeCleanupPending||suspended||!ready()||resumeCleanupAttempts>=MaxResumeCleanupAttempts)return;
        resumeCleanupAttempts++;
        resumeAdmissionDeferred=false;
        try
        {
            bool hadChannelDebt=providerCleanupDebt.Count!=0;
            RetryProviderCleanup();
            // A verified return with its journal already cleared may have failed only during Dispose.
            if(hadChannelDebt&&recovery is null&&!invalidStore)conflict=false;
            // The exact prior channel has returned. Allow StartSaved's first policy Tick;
            // an active policy owns a normal journal, not pending cleanup work.
            resumeCleanupPending=false;
            int beforeStart=revision;
            bool retryRead;
            resumeCleanupRunning=true;
            try{retryRead=StartSavedLocked();}
            finally{resumeCleanupRunning=false;}
            // A failed read without an owned journal can wait for the next maintenance tick.
            // A revoked admission instead continues on the next public Ready.
            bool canRetryPreflight=resumeCleanupAttempts<MaxResumeCleanupAttempts&&revision==beforeStart&&
                !active&&!invalidStore&&!conflict&&recovery is null&&providerCleanupDebt.Count==0&&
                preference?.Managed==true;
            resumeAdmissionDeferred=resumeAdmissionDeferred||(canRetryPreflight&&!ready());
            resumeCleanupPending=resumeAdmissionDeferred||(canRetryPreflight&&retryRead)||
                providerCleanupDebt.Count!=0||(!active&&recovery is {Software:true});
        }
        catch(Exception error){resumeCleanupPending=true;warning=error.Message;}
    }
    internal void ContinueResumeAfterPowerAdmission()
    {
        lock(gate){if(resumeAdmissionDeferred)RetryResumeCleanup();}
    }
    public void Resume()
    {
        lock(gate)
        {
            bool wasSuspended=suspended;
            suspended=false;
            // Keep actual channel debt; retry only its exact owner, at most three existing-tick attempts.
            if(route?.Software==true){resumeCleanupPending=resumeAdmissionDeferred=true;resumeCleanupAttempts=0;RetryResumeCleanup();}
            else if(wasSuspended&&MsiChargeRoute&&preference?.Managed==true&&
                !invalidStore&&!conflict&&recovery is null&&providerCleanupDebt.Count==0&&ready())
            {
                // Capture the same-process boundary without turning an unknown or externally changed value into write permission.
                var s=Read();
                bool current=ready()&&!suspended;
                TraceLog.Write("saved-charge-resume-observation",new {route!.RouteId,s.RequestedLimit,
                    currentLimit=current?s.CurrentLimit:null,
                    outcome=!current?"power-revoked":!s.Ok||!s.Supported?"read-unavailable":
                        s.CurrentLimit is null?"current-limit-unknown":s.CurrentLimit==s.RequestedLimit?"matches-saved":"differs-from-saved",
                    writeAttempted=false},true);
            }
        }
    }
    public void Shutdown()
    {
        suspended=true;
        lock(gate)
        {
            resumeAdmissionDeferred=false;
            RetryProviderCleanup();
            active=false;
            try{RestoreOwned();}catch(Exception error){warning=error.Message;conflict=true;}
            // Restoration debt remains journal-owned. Actual provider/resource
            // close debt must propagate so the host cannot return its owner.
            RetryProviderCleanup();
        }
    }
}
