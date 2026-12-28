// Exact scratch Host DLL, null backend: no Host process, HC or hardware.
using System.Net;
using System.Net.Http;
using System.IO;
using System.Buffers;
using System.Collections;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Loader;
using System.Text.Json;

var hostPath=Path.GetFullPath(args[0]);var evidence=Path.GetFullPath(args[1]);Directory.CreateDirectory(evidence);
Environment.SetEnvironmentVariable("YEMANCC_SELFTEST_LOG_ROOT",Path.Combine(evidence,"logs"));
AssemblyLoadContext.Default.Resolving+=(_,name)=>{var p=Path.Combine(Path.GetDirectoryName(hostPath)!,name.Name+".dll");return File.Exists(p)?AssemblyLoadContext.Default.LoadFromAssemblyPath(p):null;};
var host=AssemblyLoadContext.Default.LoadFromAssemblyPath(hostPath);
const BindingFlags flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static;
Type T(string name)=>host.GetType("YeManFanHost."+name,true)!;
T("Program").GetProperty("IsSelfTestProcess",flags)!.SetValue(null,true);
var options=(JsonSerializerOptions)T("JsonDefaults").GetField("Options",flags)!.GetValue(null)!;
var stateType=T("HostState");var rows=new List<object>();var passed=true;
object? Call(object instance,string name,params object?[] values){try{return instance.GetType().GetMethods(flags).Single(m=>m.Name==name&&m.GetParameters().Length==values.Length).Invoke(instance,values);}catch(TargetInvocationException e)when(e.InnerException is not null){throw e.InnerException;}}
object? Get(object instance,string name)=>instance.GetType().GetProperty(name,flags)!.GetValue(instance);
void Set(object instance,string name,object? value)=>instance.GetType().GetProperty(name,flags)!.SetValue(instance,value);
object Field(object instance,string name)=>instance.GetType().GetField(name,flags)!.GetValue(instance)!;
string Json(object value)=>JsonSerializer.Serialize(value,value.GetType(),options);
object OldCopy(object value)=>JsonSerializer.Deserialize(JsonSerializer.SerializeToUtf8Bytes(value,stateType,options),stateType,options)!;
void Require(bool condition,string text="assertion failed"){if(!condition)throw new InvalidOperationException(text);}
void Equal(object? a,object? b){Require(Equals(a,b),$"expected {b}, got {a}");}
void Check(string name,Action action){try{action();rows.Add(new{name,ok=true});Console.WriteLine("PASS "+name);}catch(Exception error){passed=false;rows.Add(new{name,ok=false,error=error.ToString()});Console.WriteLine("FAIL "+name+": "+error.Message);}}
object? Value(Type type,int seed){
 var underlying=Nullable.GetUnderlyingType(type);if(underlying is not null)return Value(underlying,seed);
 if(type==typeof(string))return $"证据-{seed}-\"-\\-\n";
 if(type==typeof(bool))return seed%2==0;
 if(type==typeof(int))return seed;
 if(type==typeof(long))return (long)seed+100;
 if(type==typeof(ulong))return (ulong)seed+100;
 if(type==typeof(double))return seed+0.125;
 if(type==typeof(Dictionary<string,string>))return new Dictionary<string,string>{{"a","first"},{"机型",$"state-{seed}"}};
 if(type.IsGenericType&&type.GetGenericTypeDefinition()==typeof(IReadOnlyList<>)){
  var item=type.GetGenericArguments()[0];var result=Array.CreateInstance(item,4);for(var i=0;i<4;i++)result.SetValue(Activator.CreateInstance(item,(double)i*25,(double)i*30),i);return result;
 }
 var ctor=type.GetConstructors(flags).First(c=>c.IsPublic&&!c.GetParameters().Any(p=>p.ParameterType==type));
 return ctor.Invoke(ctor.GetParameters().Select((p,i)=>Value(p.ParameterType,seed+i)).ToArray());
}
object Sample(int seed=1){var result=Activator.CreateInstance(stateType)!;foreach(var p in stateType.GetProperties(flags).Where(p=>p.SetMethod is not null&&!p.SetMethod.IsStatic))p.SetValue(result,Value(p.PropertyType,seed++));Set(result,"State","Ready");Set(result,"PowerState","On");return result;}
var argv=new[]{"--mock-handshake"};var hostOptions=T("HostOptions").GetMethod("Parse",flags)!.Invoke(null,[argv])!;
var engine=Activator.CreateInstance(T("FanHostEngine"),[hostOptions,null])!;
var state=Field(engine,"state");var engineGate=Field(engine,"gate");var source=Sample();
foreach(var p in stateType.GetProperties(flags).Where(p=>p.SetMethod is not null&&!p.SetMethod.IsStatic))p.SetValue(state,p.GetValue(source));
Require(engine.GetType().GetField("realBackend",flags)!.GetValue(engine) is null,"must have no HC backend");
Check("Win5 same-awake safety handoff requires two advancing readings and a live matching lease",()=>{
 var now=Environment.TickCount64;
 var lease=Activator.CreateInstance(T("FanLease"),"thermal-fixture",1L,now+60000,"fixture")!;
 var proof=Activator.CreateInstance(T("FanTemperatureSafetyHandoff"),1L,0L,new string('a',32))!;
 var s=Activator.CreateInstance(stateType)!;
 Set(s,"State","Ready");Set(s,"PowerState","Unknown");Set(s,"Lease",lease);Set(s,"LeaseGeneration",1L);
 Set(s,"OemRestoreConfirmed",true);Set(s,"RecoveryReadbackRequired",false);Set(s,"TemperatureSafetyHandoff",proof);
 Set(s,"LastError",T("FanHostEngine").GetField("TemperatureSafetyHandoffStatus",flags)!.GetRawConstantValue());
 object? Read(long at)=>T("FanHostEngine").GetMethod("ReadTemperatureSafetyHandoff",flags)!.Invoke(null,[s,at]);
 Equal(Read(now),proof);Equal(Read(now+60000),null);
 foreach(var key in new[]{"HardwareWritesEnabled","RecoveryReadbackRequired","UnknownState","CloseCalled","HcCloseCleanupPending"}){
  Set(s,key,true);Equal(Read(now),null);Set(s,key,false);
 }
 Set(s,"LeaseGeneration",2L);Equal(Read(now),null);Set(s,"LeaseGeneration",1L);
 Set(s,"PowerOperationGeneration",1L);Equal(Read(now),null);
 int reads=0;
 object? Hint(long delay,ulong stamp,object? receipt=null){
  var copy=Call(engine,"ProbeTemperatureReturn",lease,receipt??proof,now+delay,(Func<ulong>)(()=>{reads++;return stamp;}))!;
  Equal(Get(lease,"TemperatureRecoveryId"),null);
  return Get(copy,"TemperatureRecoveryId");
 }
 var epoch=(ulong)DateTimeOffset.UtcNow.ToUnixTimeSeconds();
 Equal(Hint(0,epoch-5),null);Equal(Hint(200,epoch-4),null);Equal(reads,1);
 Equal(Hint(5000,epoch-5),null);Equal(Hint(10000,0),null);
 Equal(Hint(15000,epoch-4),null);Equal(Hint(20000,epoch-3),new string('a',32));
 Equal(Hint(25000,epoch-2,Activator.CreateInstance(T("FanTemperatureSafetyHandoff"),1L,0L,new string('b',32))),null);
 Equal(Hint(30000,ulong.MaxValue),null);Equal(Hint(35000,epoch-1),null);
 Equal(Hint(51000,epoch),null);
});
Check("long-running fan host disables tiered compilation in build output",()=>{
 using var config=JsonDocument.Parse(File.ReadAllBytes(Path.ChangeExtension(hostPath,".runtimeconfig.json")));
 var properties=config.RootElement.GetProperty("runtimeOptions").GetProperty("configProperties");
 Equal(properties.GetProperty("System.Runtime.TieredCompilation").ValueKind,JsonValueKind.False);
});
Check("snapshot runner loads the fan host compilation policy",()=>{
 Require(AppContext.TryGetSwitch("System.Runtime.TieredCompilation",out var enabled) && !enabled,
     "run with the built fan host runtimeconfig");
});
Check("heartbeat delivery totals remain paired across concurrent completions",()=>{
 (long count,double ms) Totals()=>((long,double))Call(engine,"ReadHeartbeatDelivery")!;
 Require(Totals()==(0L,0d),"unexpected baseline");
 System.Threading.Tasks.Parallel.For(0,128,i=>{
  Call(engine,"RecordHeartbeatDelivery",1.25d);
  var sample=Totals();
  Require(sample.ms==sample.count*1.25d,"torn delivery counters");
 });
 Require(Totals()==(128L,160d),"missing deliveries");
});
[DllImport("kernel32.dll")]
static extern uint GetCurrentThreadId();
Check("self snapshot follows live worker and rejects retired thread",()=>{
 var read=T("FanProcessResources").GetMethod("Read",flags)!;
 uint tid=0;
 using var ready=new ManualResetEventSlim();
 using var release=new ManualResetEventSlim();
 var worker=new Thread(()=>{tid=GetCurrentThreadId();ready.Set();release.Wait();}){IsBackground=true};
 worker.SetApartmentState(ApartmentState.STA);
 worker.Start();
 try {
  Require(ready.Wait(3000));
  var sample=read.Invoke(null,[tid])!;
  Require(Get(sample,"StaTicks") is long ticks && ticks>=0);
  Require(Get(sample,"Threads") is int n && n>=2);
 } finally {release.Set();worker.Join();}
 Require(read.Invoke(null,[tid]) is null,"retired worker still visible");
});
Check("ordinary resource probes follow bounded thread attribution",()=>{
 var dir=Directory.CreateDirectory(Path.Combine(evidence,"resources")).FullName;
 var log=Activator.CreateInstance(T("HostDiagnosticLog"),[dir,1048576])!;
 using var isolated=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),[hostOptions,log])!;
 File.WriteAllText(Path.Combine(dir,"fan-logging-enabled.flag"),"enabled");
 for(int i=0;i<12;i++){
  isolated.GetType().GetField("lastProcessCpuTime",flags)!.SetValue(isolated,null);
  Call(isolated,"WriteRuntimeDiagnostics");
 }
 var rows=File.ReadLines(Path.Combine(dir,"yeman-fan-host-runtime.log")).Select(line=>JsonElement.Parse(line))
     .Where(r=>r.GetProperty("eventName").GetString()=="host.runtime-sample").Select(r=>r.GetProperty("details")).ToArray();
 Equal(rows.Length,12);
 var loadedMvid=Convert.ToHexString(host.ManifestModule.ModuleVersionId.ToByteArray()).ToLowerInvariant();
 for(int i=0;i<rows.Length;i++){
  Equal(rows[i].GetProperty("loadedHostMvidGuidBytesHexV1").GetString(),loadedMvid);
  Equal(rows[i].GetProperty("threadsAttributed").GetBoolean(),i<3);
  Equal(rows[i].GetProperty("processResourceSource").GetString(),i<3?"process":"self-thread-snapshot");
  Require(rows[i].GetProperty("threadCount").GetInt32()>0);
 }
});
Check("runtime samples preserve heartbeat delivery across a closed logging gate",()=>{
 var dir=Directory.CreateDirectory(Path.Combine(evidence,"delivery-"+Guid.NewGuid().ToString("N"))).FullName;
 var log=Activator.CreateInstance(T("HostDiagnosticLog"),[dir,1048576])!;
 var isolated=Activator.CreateInstance(T("FanHostEngine"),[hostOptions,log])!;
 var flag=Path.Combine(dir,"fan-logging-enabled.flag");
 var runtime=Path.Combine(dir,"yeman-fan-host-runtime.log");
 File.WriteAllText(flag,"enabled");
 Call(isolated,"WriteRuntimeDiagnostics");
 File.WriteAllText(flag,"0");
 Call(isolated,"RecordHeartbeatDelivery",2.25d);
 Call(isolated,"WriteRuntimeDiagnostics");
 Call(isolated,"RecordHeartbeatDelivery",3.5d);
 File.WriteAllText(flag,"enabled");
 Call(isolated,"WriteRuntimeDiagnostics");
 Call(isolated,"RecordHeartbeatDelivery",1.5d);
 Call(isolated,"WriteRuntimeDiagnostics");
 var samples=File.ReadLines(runtime).Select(line=>JsonElement.Parse(line))
     .Where(r=>r.GetProperty("eventName").GetString()=="host.runtime-sample")
     .Select(r=>r.GetProperty("details")).ToArray();
 Equal(samples.Length,3);
 Equal(samples[0].GetProperty("heartbeatHttpDelivered").GetInt64(),0L);
 foreach(var row in samples)
     Require(row.GetProperty("processResourcesWallMs").GetDouble() >= 0, "missing process resource timing");
 Require(samples[0].GetProperty("threadAttributionWallMs").GetDouble() >= 0, "missing initial attribution timing");
 Equal(samples[0].GetProperty("heartbeatHttpDeliveredWallTotalMs").GetDouble(),0d);
 Equal(samples[1].GetProperty("heartbeatHttpDelivered").GetInt64(),2L);
 Equal(samples[1].GetProperty("heartbeatHttpDeliveredWallTotalMs").GetDouble(),5.75d);
 Equal(samples[2].GetProperty("heartbeatHttpDelivered").GetInt64(),3L);
 Equal(samples[2].GetProperty("heartbeatHttpDeliveredWallTotalMs").GetDouble(),7.25d);
});
object Expected(string? phase=null){var copy=OldCopy(state);if(phase is not null)Set(copy,"State",phase);Call(engine,"ApplyDerivedSnapshotFields",copy);return copy;}
Check("all public writable Host fields survive complete Snapshot JSON oracle",()=>Equal(Json(Call(engine,"Snapshot")!),Json(Expected())));
Check("read path publishes the returned whole object and preserves complete fields",()=>{var actual=Call(engine,"SnapshotForRead")!;Equal(Json(actual),Json(Expected()));Require(ReferenceEquals(actual,Field(engine,"lastPublishedSnapshot")));});
Check("phase override occurs before deriving resume and control permission",()=>{lock(engineGate){var actual=Call(engine,"PublishSnapshotLocked","Resuming")!;Equal(Json(actual),Json(Expected("Resuming")));Equal(Get(state,"State"),"Ready");Equal(Get(actual,"ResumePhase"),"Resuming");Equal(Get(actual,"ControlAccepting"),false);}});
Check("write-side SnapshotUnlocked uses the same full derived state",()=>{lock(engineGate){Equal(Json(Call(engine,"SnapshotUnlocked")!),Json(Expected()));}});
foreach(var property in stateType.GetProperties(flags).Where(p=>p.SetMethod is not null&&!p.SetMethod.IsStatic))
 Check("changed field JSON oracle: "+property.Name,()=>{
  var old=property.GetValue(state);
  try{
   var changed=Nullable.GetUnderlyingType(property.PropertyType) is not null?null:property.PropertyType==typeof(bool)?!(bool)old!:Value(property.PropertyType,440);
   property.SetValue(state,changed);var actual=Call(engine,"Snapshot")!;Equal(Json(actual),Json(Expected()));
  }finally{property.SetValue(state,old);}
 });
Check("snapshots detach both dictionaries and curve nodes",()=>{
 var copy=Call(engine,"Snapshot")!;var before=Json(state);
 ((IDictionary)Get(copy,"DeviceIdentity")!)["a"]="consumer-change";
 ((IDictionary)Get(copy,"HcManagerStatuses")!)["a"]="consumer-change";
 var node=((IEnumerable)Get(copy,"ActiveCurve")!).Cast<object>().First();Set(node,"DutyPercent",1.0);
 Set(copy,"State","Suspended");Equal(Json(state),before);
});
Check("null omission and constructor defaults remain JSON-equivalent",()=>{
 var old=Get(state,"PowerState");try{Set(state,"PowerState",null);Equal(Json(Call(engine,"Snapshot")!),Json(Expected()));Equal(Get(Call(engine,"Snapshot")!,"PowerState"),"Unknown");}finally{Set(state,"PowerState",old);}
});
Check("lease expiry and generation remain fresh without mutating the earlier snapshot",()=>{
 var before=Call(engine,"Snapshot")!;var original=Json(before);Set(state,"Lease",Activator.CreateInstance(T("FanLease"),"fixture-lease",52L,123456L,"fixture"));Set(state,"LeaseGeneration",52L);
 var now=Call(engine,"Snapshot")!;Equal(Get(Get(now,"Lease")!,"Generation"),52L);Equal(Get(Get(now,"Lease")!,"ExpiresAtMonoMs"),123456L);Equal(Json(before),original);
});
Check("published read does not wait on a held engine gate",()=>{
 var published=Call(engine,"SnapshotForRead")!;using var entered=new ManualResetEventSlim();using var release=new ManualResetEventSlim();
 var holder=Task.Run(()=>{lock(engineGate){entered.Set();Require(release.Wait(TimeSpan.FromSeconds(3)),"fixture release timed out");}});
 Require(entered.Wait(TimeSpan.FromSeconds(2)),"fixture gate entry timed out");try{var reader=Task.Run(()=>Call(engine,"SnapshotForReadBounded",0));Require(reader.Wait(TimeSpan.FromSeconds(1)),"read wrongly waited for held gate");Require(ReferenceEquals(reader.Result,published));}finally{release.Set();holder.GetAwaiter().GetResult();}
});
var copierField=engine.GetType().GetField("snapshotJsonCopy",flags);
Check("engine uses its own reusable JSON scratch buffer",()=>Require(copierField is not null));
if(copierField is not null){
 var copier=copierField.GetValue(engine)!;var buffer=(ArrayBufferWriter<byte>)Field(copier,"buffer");
 object Active(){
  var active=Sample();
  foreach(var key in new[]{"LastError","RecoveryClaimEvidence","TemperatureSafetyHandoff","Win4OpenFailure","MonitorFan"})
   Set(active,key,null);
  Set(active,"HardwareWritesEnabled",true);
  Set(active,"UnknownState",false);
  Set(active,"FactoryType","HandheldCompanion.Devices.GPDWin5");
  return active;
 }
 Check("only supported active states take the typed path; fallback uses the exact JSON result",()=>{
  var input=Active();
  Require(Call(input,"TryCopyActiveCurve") is not null,"normal active snapshot did not use typed copy");
  foreach(var key in new[]{"RecoveryClaimEvidence","Win4OpenFailure","TemperatureSafetyHandoff","MonitorFan","LastError","UnknownState","State"}){
   var value=Active();
   Set(value,key,key=="State"?"Resuming":key=="UnknownState"?true:Value(stateType.GetProperty(key)!.PropertyType,1));
   Require(Call(value,"TryCopyActiveCurve") is null,"unexpected typed path: "+key);
   Equal(Json(Call(copier,"Copy",value)!),Json(OldCopy(value)));
  }
 });
 Check("all active string fields preserve missing defaults and malformed UTF-16 semantics",()=>{
  foreach(var p in stateType.GetProperties(flags).Where(p=>p.SetMethod is not null&&p.PropertyType==typeof(string))){
   foreach(var text in new string?[]{null,"invalid\ud800","valid\ud83d\ude00",
       new string('A', 127) + "\u98ce\u6247", new string('A', 128) + "\udfff"}){
    var input=Active();p.SetValue(input,text);
    var actual=Call(copier,"Copy",input)!;
    Equal(p.GetValue(actual),p.GetValue(OldCopy(input)));
   }
  }
 });
 Check("active nonfinite readings retain original strict JSON refusal",()=>{
  foreach(var key in new[]{"LastTemperatureC","CurrentDutyPercent"}){
   var input=Active();Set(input,key,double.PositiveInfinity);
   var rejected=false;try{Call(copier,"Copy",input);}catch(ArgumentException){rejected=true;}
   Require(rejected,key+" did not reject nonfinite data");
  }
 });
 Check("active curve uses independent nested data and preserves the full JSON contract",()=>{
  var input=Active();var copy=Call(copier,"Copy",input)!;
  Equal(Json(copy),Json(OldCopy(input)));
  foreach(var p in stateType.GetProperties(flags).Where(p=>p.SetMethod is not null&&!p.SetMethod.IsStatic)){
   if(p.PropertyType.IsValueType||p.PropertyType==typeof(string)||p.GetValue(input) is not {} value)continue;
   Require(!ReferenceEquals(value,p.GetValue(copy)),"shared reference: "+p.Name);
  }
  var nodes=(IList)Get(copy,"ActiveCurve")!;
  var original=Json(input);
  Set(nodes[0]!,"DutyPercent",99d);
  ((IDictionary)Get(copy,"DeviceIdentity")!)["a"]="new";
  ((IDictionary)Get(copy,"HcManagerStatuses")!)["a"]="new";
  Set(Get(copy,"Lease")!,"Generation",9001L);
  Equal(Json(input),original);
  Set(input,"ActiveCurve",nodes);
  var next=Call(copier,"Copy",input)!;
  Equal(Json(next),Json(OldCopy(input)));
  Require(!ReferenceEquals(((IList)Get(next,"ActiveCurve")!)[0],nodes[0]));
 });
 Check("active curve reads fresh lease, node and dictionary contents even without replacing their owners",()=>{
  var input=Active();var previous=Call(copier,"Copy",input)!;var old=Json(previous);
  Set(((IList)Get(input,"ActiveCurve")!)[0]!,"DutyPercent",42d);
  ((IDictionary)Get(input,"DeviceIdentity")!)["a"]="changed";
  Set(Get(input,"Lease")!,"ExpiresAtMonoMs",555L);
  var current=Call(copier,"Copy",input)!;
  Equal(Json(current),Json(OldCopy(input)));Equal(Json(previous),old);
 });
 Check("active copy preserves JSON string normalization and constructor defaults",()=>{
  foreach(var key in new[]{"PowerState","FanCapabilityEvidence","OemReleaseActionKind","ResumePhase","LastControlWriteEvidence"}){
   var input=Active();Set(input,key,null);
   Equal(Json(Call(copier,"Copy",input)!),Json(OldCopy(input)));
  }
  var malformed=Active();
  Set(malformed,"ProfileTemplateFingerprint","bad\ud800");
  ((IDictionary)Get(malformed,"DeviceIdentity")!)["device"]="\udc00";
  var copy=Call(copier,"Copy",malformed)!;
  Equal(Get(copy,"ProfileTemplateFingerprint"),Get(OldCopy(malformed),"ProfileTemplateFingerprint"));
  Equal(((IDictionary)Get(copy,"DeviceIdentity")!)["device"],"\ufffd");
 });
 Check("active copy rejects nonfinite nested values and recovers on the next call",()=>{
  foreach(var key in new[]{"TempC","DutyPercent"}){
   var input=Active();var node=((IList)Get(input,"ActiveCurve")!)[0]!;
   Set(node,key,double.NaN);var rejected=false;
   try{Call(copier,"Copy",input);}catch(ArgumentException){rejected=true;}
   Require(rejected);Set(node,key,11d);Equal(Json(Call(copier,"Copy",input)!),Json(OldCopy(input)));
  }
 });
 byte[]? Storage(){MemoryMarshal.TryGetArray(buffer.WrittenMemory,out ArraySegment<byte> segment);return segment.Array;}
 Check("stable shape reuses buffer and resets written length",()=>{Call(engine,"Snapshot");var storage=Storage();Require(storage is not null);for(var i=0;i<12;i++){Call(engine,"Snapshot");Require(ReferenceEquals(Storage(),storage));Equal(buffer.WrittenCount,0);}});
 Check("buffer growth retains old deep snapshots and later short state",()=>{
  var old=Get(state,"LastError");try{var earlier=Call(engine,"Snapshot")!;var bytes=Json(earlier);Set(state,"LastError",new string('x',20000)+"尾部");Equal(Json(Call(engine,"Snapshot")!),Json(Expected()));Set(state,"LastError","short");Equal(Json(Call(engine,"Snapshot")!),Json(Expected()));Equal(Json(earlier),bytes);}finally{Set(state,"LastError",old);}
 });
 foreach(var bad in new[]{double.NaN,double.PositiveInfinity,double.NegativeInfinity})Check("invalid number still rejects and next manual/state snapshot is usable: "+bad,()=>{
  var old=Get(state,"LastTemperatureC");Set(state,"LastTemperatureC",bad);var rejected=false;try{Call(engine,"Snapshot");}catch(ArgumentException){rejected=true;}finally{Set(state,"LastTemperatureC",old);}Require(rejected);Equal(buffer.WrittenCount,0);Equal(Json(Call(engine,"Snapshot")!),Json(Expected()));
 });
 Check("one shared copier keeps parallel independent source states isolated",()=>{
  var jobs=Enumerable.Range(1,24).Select(i=>Task.Run(()=>{var input=Sample(i*100);Equal(Json(Call(copier,"Copy",input)!),Json(OldCopy(input)));})).ToArray();Require(Task.WaitAll(jobs,TimeSpan.FromSeconds(3)),"copy fixture failed to settle");Equal(buffer.WrittenCount,0);
 });
 Check("consecutive states and explicit null fields cannot borrow cached values",()=>{var first=Sample(200);var second=Activator.CreateInstance(stateType)!;Call(copier,"Copy",first);Equal(Json(Call(copier,"Copy",second)!),Json(OldCopy(second)));});
 foreach(var method in new[]{"Snapshot","SnapshotForRead","SnapshotUnlocked"})Check("production copy site really uses scratch storage: "+method,()=>{
  var old=Get(state,"LastError");try{var capacity=buffer.Capacity;Set(state,"LastError",new string('x',capacity+32));lock(engineGate){Equal(Json(Call(engine,method)!),Json(Expected()));}Require(buffer.Capacity>capacity,"production site bypassed buffer");Equal(buffer.WrittenCount,0);}finally{Set(state,"LastError",old);}
 });
}
if (Environment.GetEnvironmentVariable("YMCC_TEST_FAN_DELIVERY_HTTP") == "1")
Check("mock loopback heartbeat accounts only delivered renewals",()=>{
 var dir=Directory.CreateDirectory(Path.Combine(evidence,"loopback-"+Guid.NewGuid().ToString("N"))).FullName;
 var flag=Path.Combine(dir,"fan-logging-enabled.flag");
 var key=Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
 var port=System.Security.Cryptography.RandomNumberGenerator.GetInt32(49152,65536);
 var config=new[]{"--mock-handshake","--port",port.ToString(),"--session-token",key};
 var opts=T("HostOptions").GetMethod("Parse",flags)!.Invoke(null,[config])!;
 var log=Activator.CreateInstance(T("HostDiagnosticLog"),[dir,1048576])!;
 using var mock=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),[opts,log])!;
 Require(mock.GetType().GetField("realBackend",flags)!.GetValue(mock) is null);
 using var server=(IDisposable)Activator.CreateInstance(T("LocalFanHostServer"),[mock,opts,log])!;
 var listener=(HttpListener)Field(server,"listener");
 var url=$"http://127.0.0.1:{port}/";
 Equal(listener.Prefixes.Single(),url);
 listener.Start();
 using var client=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false}){
     BaseAddress=new Uri(url),Timeout=TimeSpan.FromSeconds(5)};
 client.DefaultRequestHeaders.Add("X-YeMan-Fan-Session",key);
 JsonElement Request(string path,object? body=null,bool success=true){
  var accept=listener.GetContextAsync();
  var send=body is null ? client.GetAsync(path) :
      client.PostAsync(path,new StringContent(JsonSerializer.Serialize(body),System.Text.Encoding.UTF8,"application/json"));
  var context=accept.WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
  ((Task)Call(server,"HandleAsync",context)!).WaitAsync(TimeSpan.FromSeconds(5)).GetAwaiter().GetResult();
  using var reply=send.GetAwaiter().GetResult();
  var json=JsonElement.Parse(reply.Content.ReadAsStringAsync().GetAwaiter().GetResult());
  Require(reply.IsSuccessStatusCode==success && json.GetProperty("ok").GetBoolean()==success,
      path+" unexpected status "+(int)reply.StatusCode);
  if(!success){
   Equal((int)reply.StatusCode,400);
   Equal(json.GetProperty("error").GetProperty("code").GetString(),"INVALID_REQUEST");
  }
  return json;
 }
 var lease=Request("api/acquire-control",new{}).GetProperty("lease");
 var leaseId=lease.GetProperty("leaseId").GetString();
 (long count,double ms) Totals()=>((long,double))Call(mock,"ReadHeartbeatDelivery")!;
 Require(Totals()==(0L,0d));
 File.WriteAllText(flag,"enabled");
 Call(mock,"WriteRuntimeDiagnostics");
 Request("api/state");
 Request("api/heartbeat",new{},false);
 Require(Totals()==(0L,0d));
 foreach(var origin in new[]{"renderer","native"}){
  File.WriteAllText(flag,origin=="native"?"0":"enabled");
  var renewed=Request("api/heartbeat",new{leaseId,heartbeatOrigin=origin}).GetProperty("lease");
  Equal(renewed.GetProperty("leaseId").GetString(),leaseId);
  Equal(Totals().count,origin=="native"?2L:1L);
 }
 File.WriteAllText(flag,"enabled");
 Call(mock,"WriteRuntimeDiagnostics");
 Require(Totals().ms>0);
 var samples=File.ReadLines(Path.Combine(dir,"yeman-fan-host-runtime.log"))
     .Select(line=>JsonElement.Parse(line)).Where(r=>r.GetProperty("eventName").GetString()=="host.runtime-sample")
     .Select(r=>r.GetProperty("details")).ToArray();
 Equal(samples.Length,2);
 Equal(samples[0].GetProperty("heartbeatHttpDelivered").GetInt64(),0L);
 Equal(samples[1].GetProperty("heartbeatHttpDelivered").GetInt64(),2L);
 Equal(samples[1].GetProperty("heartbeatHttpDeliveredWallTotalMs").GetDouble(),Totals().ms);
 Equal(samples[1].GetProperty("heartbeatNativeRequests").GetInt64(),1L);
 Equal(samples[1].GetProperty("heartbeatRendererRequests").GetInt64(),1L);
 foreach(var size in new[]{255,256,257}){
  var payload=new{leaseId,padding=""};
  var extra=size-JsonSerializer.SerializeToUtf8Bytes(payload).Length;
  var padded=payload with {padding=new string('x',extra)};
  Equal(JsonSerializer.SerializeToUtf8Bytes(padded).Length,size);
  var renewed=Request("api/heartbeat",padded).GetProperty("lease");
  Equal(renewed.GetProperty("leaseId").GetString(),leaseId);
 }
 Equal(Totals().count,5L);
 if(Environment.GetEnvironmentVariable("YMCC_TEST_FAN_HTTP_PACED")=="1"){
  Call(mock,"WriteRuntimeDiagnostics");
  var start=Totals();
  var clock=System.Diagnostics.Stopwatch.StartNew();
  var timings=new List<object>();
  for(int i=1;i<=12;i++){
   var delay=5000*i-(int)clock.ElapsedMilliseconds;
   Require(delay>0,"missed scheduled heartbeat");
   Thread.Sleep(delay);
   var sent=clock.Elapsed.TotalMilliseconds;
   var prior=Totals();
   var renewed=Request("api/heartbeat",new{leaseId,heartbeatOrigin="renderer"}).GetProperty("lease");
   var end=Totals();
   Equal(renewed.GetProperty("leaseId").GetString(),leaseId);
   Equal(end.count,prior.count+1);
   timings.Add(new{sent,elapsedMs=clock.Elapsed.TotalMilliseconds-sent,handlerMs=end.ms-prior.ms});
   if(i==6)Call(mock,"WriteRuntimeDiagnostics");
  }
  Call(mock,"WriteRuntimeDiagnostics");
  var last=File.ReadLines(Path.Combine(dir,"yeman-fan-host-runtime.log"))
      .Select(line=>JsonElement.Parse(line)).Last(r=>r.GetProperty("eventName").GetString()=="host.runtime-sample")
      .GetProperty("details");
  Equal(last.GetProperty("heartbeatHttpDelivered").GetInt64()-start.count,12L);
  Equal(last.GetProperty("heartbeatRendererRequests").GetInt64(),13L);
  File.WriteAllText(Path.Combine(evidence,"paced.json"),JsonSerializer.Serialize(timings));
 }
 if(Environment.GetEnvironmentVariable("YMCC_TEST_FAN_HTTP_COST")=="1"){
  File.WriteAllText(flag,"0");
  var body=new{leaseId,heartbeatOrigin="renderer"};
  void Renew(){
   var reply=Request("api/heartbeat",body);
   Equal(reply.GetProperty("lease").GetProperty("leaseId").GetString(),leaseId);
  }
  for(int i=0;i<256;i++)Renew();
  const int n=2048;
  using var process=System.Diagnostics.Process.GetCurrentProcess();
  var start=Totals();
  var cpu=process.TotalProcessorTime;
  var clock=System.Diagnostics.Stopwatch.StartNew();
  var allocated=GC.GetTotalAllocatedBytes(true);
  for(int i=0;i<n;i++)Renew();
  var bytes=GC.GetTotalAllocatedBytes(true)-allocated;
  clock.Stop();
  var cpuMs=(process.TotalProcessorTime-cpu).TotalMilliseconds;
  var end=Totals();
  Equal(end.count-start.count,(long)n);
  File.WriteAllText(Path.Combine(evidence,"http-cost.json"),JsonSerializer.Serialize(new{
   n,bytes,cpuMs,elapsedMs=clock.Elapsed.TotalMilliseconds,handlerMs=end.ms-start.ms
  }));
 }
 // Reproduce the cold Win5 snapshot on the original HTTP handler, with
 // private shared memory only. Never access a live HWiNFO producer.
 var names=(string[])T("HWiNFOTemperatureMonitor").GetField("SharedMemoryNames",flags)!.GetValue(null)!;
 var savedNames=names.ToArray();var mapName=@"Local\YMCC-TemperatureReturn-"+Guid.NewGuid().ToString("N");
 using var map=System.IO.MemoryMappedFiles.MemoryMappedFile.CreateNew(mapName,2048);
 using var view=map.CreateViewAccessor();
 try{
  Array.Fill(names,mapName);
  var stamp=(ulong)DateTimeOffset.UtcNow.ToUnixTimeSeconds();
  view.Write(0,0x53695748U);view.Write(4,2U);view.Write(8,1U);view.Write(12,stamp-2);
  view.Write(20,48U);view.Write(24,392U);view.Write(28,0U);view.Write(32,64U);view.Write(36,316U);
  view.Write(40,1U);view.Write(44,500U);
  var label=System.Text.Encoding.ASCII.GetBytes("CPU Package");view.WriteArray(76,label,0,label.Length);view.Write(348,61d);
  var liveState=Field(mock,"state");var receiptId=new string('e',32);
  Set(liveState,"State","Ready");Set(liveState,"PowerState","Unknown");
  Set(liveState,"OpenCalled",true);Set(liveState,"OpenEventsCalled",true);
  Set(liveState,"HardwareWritesEnabled",false);Set(liveState,"OemRestoreConfirmed",true);
  Set(liveState,"RecoveryReadbackRequired",false);
  Set(liveState,"LastError",T("FanHostEngine").GetField("TemperatureSafetyHandoffStatus",flags)!.GetRawConstantValue());
  Set(liveState,"TemperatureSafetyHandoff",Activator.CreateInstance(T("FanTemperatureSafetyHandoff"),
    lease.GetProperty("generation").GetInt64(),0L,receiptId));
  JsonElement Beat(string origin)=>Request("api/heartbeat",new{leaseId,heartbeatOrigin=origin}).GetProperty("lease");
  Require(!Beat("renderer").TryGetProperty("temperatureRecoveryId",out _));
  view.Write(12,stamp-1);
  T("FanHostEngine").GetField("temperatureProbeAt",flags)!.SetValue(mock,Environment.TickCount64-5000);
  Require(!Beat("native").TryGetProperty("temperatureRecoveryId",out _));
  Equal(Beat("renderer").GetProperty("temperatureRecoveryId").GetString(),receiptId);
  var before=Request("api/state").GetProperty("state");
  Equal(before.GetProperty("temperatureSafetyHandoff").GetProperty("receiptId").GetString(),receiptId);
  Require(!before.GetProperty("lease").TryGetProperty("temperatureRecoveryId",out _));
  var nodes=new[]{new{tempC=0,dutyPercent=0},new{tempC=40,dutyPercent=30},
   new{tempC=70,dutyPercent=65},new{tempC=90,dutyPercent=100}};
  Request("api/enable",new{leaseId,nodes,temperatureSafetyReceiptId=receiptId});
  Equal(Get(liveState,"TemperatureSafetyHandoff"),null);
  Require(!Beat("renderer").TryGetProperty("temperatureRecoveryId",out _));
 }finally{savedNames.CopyTo(names,0);}
});
Check("HC loop stop retains settle and pending verification guards",()=>{
 var checks=(IReadOnlyList<string>)T("RealHcBackend").GetMethod("RunHcLoopTargetASelfTest",flags)!.Invoke(null,null)!;
 Require(checks.Count>=3);
});
Check("confirmed ended HC loop stays idle until a real reopen",()=>{
 var backend=Activator.CreateInstance(T("RealHcBackend"),[hostOptions])!;
 var device=new LoopFixture();
 backend.GetType().GetField("device",flags)!.SetValue(backend,device);
 void Tick()=>Call(backend,"StopHcControllerCpuLoops","runtime-sample",1L,"Ready",null);
 Tick(); Tick();
 Equal(device.Stops,0);
 Equal(device.Verifications,2);
 device.Ended=false;
 Tick(); Tick();
 Equal(device.Stops,1);
 device.Ended=true;
 Tick(); Tick();
 Equal(device.Stops,1);
 device.ReadLoopState="Running";
 Tick();
 Equal(device.Stops,2);
 Require(!device.BlockingWait);
});
// Retire only this null-backend engine; do not leave mock cleanup intent behind.
foreach(var name in new[]{"OpenCalled","OpenEventsCalled","UnknownState","HardwareWritesEnabled","HardwareWritesObserved","HcCloseCleanupPending"})Set(state,name,false);
Call(engine,"Dispose");
var report=new{status=passed?"passed":"failed",checks=rows.Count,results=rows,hostDll=hostPath,actualProductionEngine=true,jsonOracle=true,realHostProcess=false,realHcAssembly=false,physicalHardwareWrites=0,cpuMeasurements=false};
File.WriteAllText(Path.Combine(evidence,"result.json"),JsonSerializer.Serialize(report,new JsonSerializerOptions{WriteIndented=true}));Console.WriteLine($"Snapshot copy {report.status}: {rows.Count} checks");return passed?0:1;

sealed class LoopFixture
{
 public int LifecycleApiVersion=>1;
 public string ReadLoopState {get;set;}="Ended";
 public int Stops,Verifications;
 public bool Ended=true,BlockingWait;
 public bool RequestReadLoopStop(string source){Stops++;return true;}
 public bool TryWaitReadLoopEnded(int timeoutMs,out string detail){
  Verifications++;
  BlockingWait|=timeoutMs!=0;
  detail=Ended?"ended":"pending";
  return Ended;
 }
}
