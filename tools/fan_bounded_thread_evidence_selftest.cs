using System.IO;
using System.Buffers;
using System.Collections;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
internal static class Checks
{
 const BindingFlags All=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static;
 static Assembly host=null!;static Type engineType=null!,logType=null!;static string root="";static bool bounded;static readonly List<object> Results=[];static readonly List<string> Failures=[];
 static object? Get(object target,string name)=>target.GetType().GetField(name,All)!.GetValue(target);
 static void Set(object target,string name,object? value)=>target.GetType().GetField(name,All)!.SetValue(target,value);
 static void Static(string name,object value)=>engineType.GetField(name,All)!.SetValue(null,value);
 static int Count(string name)=>(int)engineType.GetField(name,All)!.GetValue(null)!;
 static void Assert(bool yes,string why){if(!yes)throw new InvalidOperationException(why);}
 static List<JsonElement> Rows(string path)=>!File.Exists(path)?[]:File.ReadAllLines(path).Where(x=>!string.IsNullOrWhiteSpace(x)).Select(x=>JsonDocument.Parse(x.TrimStart('\uFEFF')).RootElement.Clone()).ToList();
 sealed class Fixture:IDisposable
 {
  internal readonly object Engine,Log;internal readonly string Dir;long stamp=Stopwatch.Frequency*1000;double cpu;
  internal Fixture(string name){Dir=Path.Combine(root,name);Directory.CreateDirectory(Dir);Log=Activator.CreateInstance(logType,All,null,[Dir,0],null)!;var options=host.GetType("YeManFanHost.HostOptions",true)!.GetMethod("Parse",All)!.Invoke(null,[Array.Empty<string>()]);Engine=Activator.CreateInstance(engineType,All,null,[options,Log],null)!;(Get(Engine,"runtimeDiagnosticsTimer") as Timer)?.Dispose();Set(Engine,"runtimeDiagnosticsTimer",null);Static("RuntimeThreadProbeCallsForFixture",0);Static("RuntimeThreadProbeDetailsForFixture",0);Static("RuntimeThreadProbeThrowForFixture",false);Set(Engine,"lastProcessCpuTime",TimeSpan.Zero);Set(Engine,"lastProcessSampleTimestamp",stamp);}
  internal string Flag=>Path.Combine(Dir,"fan-logging-enabled.flag");
  internal void Gate(string value)=>File.WriteAllText(Flag,value);
  internal int Probes=>Count("RuntimeThreadProbeCallsForFixture");internal int Details=>Count("RuntimeThreadProbeDetailsForFixture");
  internal long Maintenance=>(long)engineType.GetProperty("RuntimeLoopMaintenanceRunsForSelfTest",All)!.GetValue(Engine)!;
  internal List<JsonElement> Samples=>Rows((string)logType.GetProperty("Path",All)!.GetValue(Log)!).Where(x=>x.GetProperty("eventName").GetString()=="host.runtime-sample").Select(x=>x.GetProperty("details").Clone()).ToList();
  internal void StateValue(string name,object value){var state=Get(Engine,"state")!;state.GetType().GetProperty(name,All)!.SetValue(state,value);}
  internal void Step(double percent=.3,int seconds=30){stamp+=Stopwatch.Frequency*seconds;cpu+=percent/100d*Environment.ProcessorCount*seconds*1000d;Static("RuntimeThreadProbeTimestampForFixture",stamp);Static("RuntimeThreadProbeCpuMsForFixture",cpu);try{engineType.GetMethod("WriteRuntimeDiagnostics",All)!.Invoke(Engine,null);}catch(TargetInvocationException ex)when(ex.InnerException is not null){throw ex.InnerException;}}
  public void Dispose(){(Get(Engine,"runtimeDiagnosticsTimer") as Timer)?.Dispose();Set(Engine,"runtimeDiagnosticsTimer",null);((IDisposable)Engine).Dispose();}
 }
 static void Check(string name,Action work){try{work();Results.Add(new{name,ok=true});Console.WriteLine("PASS "+name);}catch(Exception error){Failures.Add(name+": "+error.Message);Results.Add(new{name,ok=false,error=error.Message});Console.WriteLine("FAIL "+name+": "+error.Message);}}
 static bool Attributed(JsonElement row)=>row.GetProperty("threadsAttributed").GetBoolean();
 static void CheckRuntimeJson()
 {
  var contextType=host.GetType("YeManFanHost.FanSampleJson",true)!;
  var context=(System.Text.Json.Serialization.JsonSerializerContext)contextType.GetProperty("Default",All)!.GetValue(null)!;
  var options=(JsonSerializerOptions)host.GetType("YeManFanHost.JsonDefaults",true)!.GetField("Options",All)!.GetValue(null)!;
  foreach(var name in new[]{"RealHcBackend+HcStaThreadIdentity","RealHcBackend+ProfileWatchdogSample",
      "RealHcBackend+ReadyWaitSample","RealHcBackend+LoopMaintenanceSample","HWiNFOTemperatureMonitor+MonitorSample",
      "FanHostEngine+StaCpuSample"})
  {
   var type=host.GetType("YeManFanHost."+name,true)!;
   var metadata=context.GetTypeInfo(type)??throw new InvalidOperationException("missing generated JSON: "+name);
   foreach(var omit in new[]{false,true})
   {
    object? Value(ParameterInfo p)
    {
     var t=p.ParameterType;
     if(omit && (t==typeof(string)||Nullable.GetUnderlyingType(t)!=null))return null;
     if(t==typeof(string))return "温度\"\\\n<test>";
     if(t==typeof(string[]))return new[]{"a","b\\c"};
     if(t==typeof(bool))return !omit;
     if(t==typeof(long))return long.MaxValue-1;
     if(t==typeof(ulong))return ulong.MaxValue;
     if(t==typeof(int))return -19;
     if(t==typeof(uint))return uint.MaxValue;
     if(t==typeof(double))return 17.125;
     if(t==typeof(DateTimeOffset?))return new DateTimeOffset(2026,12,14,0,0,0,TimeSpan.FromHours(8));
     throw new InvalidOperationException("unexpected runtime property "+p.Name);
    }
    var ctor=type.GetConstructors().Single();
    var row=ctor.Invoke(ctor.GetParameters().Select(Value).ToArray());
    var expected=JsonSerializer.Serialize(row,options);
    Assert(JsonSerializer.Serialize(row,metadata)==expected,"generated JSON differs: "+name);
   }
  }
 }
 static void Metadata(JsonElement row,bool baseline,double? interval){Assert(row.GetProperty("threadCpuIdKind").GetString()=="os-thread-id","managed/OS identity not explicit");Assert(row.GetProperty("threadCpuIntervalBasis").GetString()=="collection-start-to-start","thread interval basis absent");Assert(row.GetProperty("threadCpuBaseline").GetBoolean()==baseline,"baseline label wrong");var present=row.TryGetProperty("threadCpuIntervalMs",out var value);Assert(interval is null?(!present||value.ValueKind==JsonValueKind.Null):(present&&Math.Abs(value.GetDouble()-interval.Value)<.01),"thread CPU interval differs from attribution start interval");}
 public static int Main(string[] args){try{
  var dll=Path.GetFullPath(args[0]);root=Path.GetFullPath(args[1]);bounded=args[2]=="bounded";Directory.CreateDirectory(root);AssemblyLoadContext.Default.Resolving+=(_,name)=>{var p=Path.Combine(Path.GetDirectoryName(dll)!,name.Name+".dll");return File.Exists(p)?AssemblyLoadContext.Default.LoadFromAssemblyPath(p):null;};host=AssemblyLoadContext.Default.LoadFromAssemblyPath(dll);engineType=host.GetType("YeManFanHost.FanHostEngine",true)!;logType=host.GetType("YeManFanHost.HostDiagnosticLog",true)!;
  var capture=logType.GetProperty("SelfTestCaptureEnabled",All)!;capture.SetValue(null,false);
  Check("closed logging: count high CPU work discarded by the actual output gate",()=>{using var f=new Fixture("closed");for(int i=0;i<5;i++)f.Step(2);Assert(f.Probes==(bounded?0:5)&&f.Details==(bounded?0:5),"unexpected closed-gate heavy work");Assert(f.Samples.Count==0&&f.Maintenance==5,"closed gate changed output or skipped maintenance");Console.WriteLine($"OBSERVED closed-high-cpu: probes={f.Probes} details={f.Details} samples={f.Samples.Count} maintenance={f.Maintenance}");});
  Check("detailed logging: low CPU receives at most three thread snapshots",()=>{using var f=new Fixture("bounded");f.Gate("enabled");for(int i=0;i<10;i++)f.Step();Assert(f.Probes==(bounded?3:0)&&f.Details==10,"thread snapshot budget missing or unbounded");var rows=f.Samples;Assert(rows.Count==10&&rows.Count(Attributed)==(bounded?3:0),"low CPU observation coverage wrong");if(bounded){Metadata(rows[0],true,null);Metadata(rows[1],false,30000);Metadata(rows[2],false,30000);Assert(rows.Skip(3).All(x=>!Attributed(x)),"budget repeats without a new logging window");}Assert(f.Maintenance==10,"extra evidence changed maintenance windows");});
  Check("observed logging off/on starts one fresh bounded baseline",()=>{using var f=new Fixture("toggle");f.Gate("enabled");f.Step();f.Gate("disabled");f.Step(2);f.Gate("enabled");for(int i=0;i<4;i++)f.Step();Assert(f.Probes==(bounded?4:1),"off/on window not isolated");Assert(f.Samples.Count==5,"ordinary logging gate changed");if(bounded){Metadata(f.Samples[1],true,null);Assert(!Attributed(f.Samples[^1]),"new window did not stop at three");}});
  Check("high CPU attribution remains after the low CPU budget ends",()=>{using var f=new Fixture("high");f.Gate("enabled");for(int i=0;i<3;i++)f.Step();f.Step(2);f.Step(2);Assert(f.Probes==(bounded?5:2),"original high CPU threshold weakened");var rows=f.Samples;Assert(rows.TakeLast(2).All(Attributed),"high CPU threads lost");if(bounded)Assert(rows[^1].GetProperty("threadCpuCollectionReason").GetString()=="cpu-threshold","high CPU reason wrong");});
  Check("selftest capture keeps original closed-gate high CPU evidence",()=>{using var f=new Fixture("capture");logType.GetMethod("ResetSelfTestCapture",All)!.Invoke(null,null);capture.SetValue(null,true);try{f.Step(4.5);Assert(f.Probes==1&&f.Details==1&&f.Samples.Count==0,"selftest capture changed");var values=((IEnumerable)logType.GetProperty("SelfTestCaptured",All)!.GetValue(null)!).Cast<object>().ToArray();Assert(values.Length>=3,"sample/warning/hot-thread capture lost");}finally{capture.SetValue(null,false);logType.GetMethod("ResetSelfTestCapture",All)!.Invoke(null,null);}});
  Check("unreadable logging flag cannot skip maintenance or create probes",()=>{using var f=new Fixture("locked");f.Gate("enabled");using(var held=new FileStream(f.Flag,FileMode.Open,FileAccess.ReadWrite,FileShare.None)){f.Step(2);}Assert(f.Probes==0&&f.Maintenance==1&&(int)Get(f.Engine,"runtimeSampleInFlight")! ==0,"flag exception changed responsibilities");f.Step();Assert(f.Probes==(bounded?1:0)&&f.Maintenance==2,"next sample cannot recover");});
  Check("failed thread collection consumes an attempt and retains honest time span",()=>{using var f=new Fixture("probe-fails");f.Gate("enabled");f.Step();Static("RuntimeThreadProbeThrowForFixture",true);f.Step();f.Step();f.Step();Assert(f.Probes==(bounded?3:0)&&f.Maintenance==4,"failed probe budget/maintenance wrong");if(bounded){var rows=f.Samples;Assert(rows.Count==3,"failed probe invented a runtime sample");Metadata(rows[1],false,60000);Assert(!Attributed(rows[2]),"failure retried indefinitely outside threshold");}});
  Check("diagnostic reentry never claims the prior owner or spends its budget",()=>{using var f=new Fixture("reentry");f.Gate("enabled");Set(f.Engine,"runtimeSampleInFlight",1);f.Step();Assert(f.Probes==0&&f.Maintenance==0&&(int)Get(f.Engine,"runtimeSampleInFlight")! ==1,"reentry ran work or retired another owner");Set(f.Engine,"runtimeSampleInFlight",0);f.Step();Assert(f.Probes==(bounded?1:0)&&f.Maintenance==1,"first valid attempt disappeared");});
  Check("logging value 1 remains supported with the same bounded window",()=>{using var f=new Fixture("legacy-flag");f.Gate("1");for(int i=0;i<5;i++)f.Step();Assert(f.Samples.Count==5&&f.Probes==(bounded?3:0),"legacy flag or budget changed");});
  Check("sampling never grants a lease, changes control, or loads HC",()=>{using var f=new Fixture("control");f.Gate("enabled");var state=Get(f.Engine,"state")!;var before=(string)state.GetType().GetProperty("State",All)!.GetValue(state)!;for(int i=0;i<5;i++)f.Step();Assert((string)state.GetType().GetProperty("State",All)!.GetValue(state)! == before,"sampling changed control state");Assert(state.GetType().GetProperty("Lease",All)!.GetValue(state) is null&&!(bool)state.GetType().GetProperty("HardwareWritesEnabled",All)!.GetValue(state)!,"sampling granted writes/lease");Assert(!AppDomain.CurrentDomain.GetAssemblies().Any(x=>x.GetName().Name=="HandheldCompanion"),"HC loaded during diagnostic-only gate");});
  if(bounded){
  Check("runtime JSON storage belongs to one engine, clears after publishing and retires at gate close",()=>{
   using var a=new Fixture("scratch-a");
   using var b=new Fixture("scratch-b");
   ArrayBufferWriter<byte>? Buffer(Fixture target)=>(ArrayBufferWriter<byte>?)Get(target.Engine,"runtimeSampleBuffer");
   a.Step();
   Assert(Buffer(a) is null,"closed logging allocated scratch");
   a.Gate("enabled");b.Gate("enabled");a.Step();b.Step();
   var first=Buffer(a)!;
   Assert(first is not null && first.WrittenCount==0,"sample retained JSON bytes");
   Assert(!ReferenceEquals(first,Buffer(b)),"engines share storage");
   a.Step();
   Assert(ReferenceEquals(first,Buffer(a)) && first!.WrittenCount==0,"stable sample did not reuse clean storage");
   Assert(a.Samples.Count==2 && b.Samples.Count==1,"engine sample ownership changed");
   a.Gate("disabled");a.Step();
   Assert(Buffer(a) is null && Buffer(b) is not null && a.Maintenance==4,"gate closure did not release local storage");
  });
  Check("failed JSON emission and large records cannot contaminate a later sample",()=>{
   using var f=new Fixture("scratch-failure");f.Gate("enabled");f.Step();
   var buffer=(ArrayBufferWriter<byte>)Get(f.Engine,"runtimeSampleBuffer")!;
   buffer.GetSpan(1)[0]=(byte)'!';
   buffer.Advance(1);
   Set(f.Engine,"runtimeSampleInFlight",1);
   f.Step();
   Assert(buffer.WrittenCount==1,"reentrant attempt touched the owner's bytes");
   Set(f.Engine,"runtimeSampleInFlight",0);
   f.Step();
   Assert(f.Samples.Count==1 && f.Maintenance==2,"invalid sample was published or skipped maintenance");
   f.Step();
   Assert(f.Samples.Count==2 && f.Maintenance==3,"dirty bytes poisoned the next sample");
   var large=(ArrayBufferWriter<byte>)Get(f.Engine,"runtimeSampleBuffer")!;
   large.GetMemory(65536);
   f.Step();
   Assert(f.Samples.Count==3 && !ReferenceEquals(large,Get(f.Engine,"runtimeSampleBuffer")),"oversized buffer lost the sample or was retained");
  });
  Check("six generated runtime records preserve JSON escaping, numeric limits, time and omitted nulls",CheckRuntimeJson);
  Check("runtime sample preserves first baseline, current counters and omitted inactive sections",()=>{
   using var f=new Fixture("runtime-json");
   Set(f.Engine,"lastProcessSampleTimestamp",0L);
   f.Gate("enabled");f.Step();f.Step();
   var rows=f.Samples;
   Assert(rows.Count==2 && !rows[0].TryGetProperty("cpuMsPerSec",out _) && !rows[0].TryGetProperty("intervalMs",out _),"first baseline was fabricated");
   Assert(rows[1].GetProperty("intervalMs").GetDouble()==30000,"second interval was lost");
   foreach(var row in rows){
    foreach(var key in new[]{"jitTimeTotalMs","jitMethodCount","runtimeSampleMonoMs","gcPauseTotalMs","processCpuTimeMs","gcHeapBytes","privateMemoryBytes","workingSetBytes","threadCount"})
      Assert(row.GetProperty(key).GetDouble()>=0,"missing runtime counter "+key);
    foreach(var key in new[]{"hcStaCpu","hcStaThread","temperatureMonitor","profileWatchdog","hcLoopStopEvidence","hcReadyWaitEvidence"})
      Assert(!row.TryGetProperty(key,out _),"inactive section was fabricated: "+key);
   }
  });
  Check("stable fault snapshots become sparse while all maintenance ticks remain",()=>{foreach(var mode in new[]{"FaultLocked","Suspended","Unknown","UnknownState"}){using var f=new Fixture("stable-"+mode);f.Gate("enabled");if(mode=="UnknownState")f.StateValue("UnknownState",true);else f.StateValue("State",mode);for(int i=0;i<120;i++)f.Step(.3,1);Assert(f.Samples.Count==33&&f.Details==33,"stable fault kept unbounded1Hz snapshots: "+mode+" rows="+f.Samples.Count);Assert(f.Maintenance==120,"snapshot thinning skipped maintenance: "+mode);Assert(f.Probes==3,"stable fault restarted thread evidence budget");Assert(f.Samples.All(x=>x.GetProperty("sampleCadenceMs").GetInt32()==1000),"fault maintenance cadence was slowed");}});
  Check("generation phase state and unknown changes each preserve immediate fault evidence",()=>{using var f=new Fixture("fault-transition");f.Gate("enabled");f.StateValue("State","FaultLocked");for(int i=0;i<40;i++)f.Step(.3,1);foreach(var item in new (string Name,object Value)[]{("PowerOperationGeneration",1L),("ResumePhase","Reopening"),("State","Suspended"),("UnknownState",true)}){var before=f.Samples.Count;f.StateValue(item.Name,item.Value);f.Step(.3,1);Assert(f.Samples.Count==before+1,"transition snapshot delayed: "+item.Name);for(int i=0;i<40;i++)f.Step(.3,1);}Assert(f.Maintenance==204,"transition affected maintenance ticks");});
  Check("high CPU evidence bypasses stable fault thinning without periodic catchup",()=>{using var f=new Fixture("fault-high-cpu");f.Gate("enabled");f.StateValue("State","FaultLocked");for(int i=0;i<40;i++)f.Step(.3,1);var before=f.Samples.Count;f.Step(2,1);f.Step(2,1);Assert(f.Samples.Count==before+2&&f.Samples.TakeLast(2).All(Attributed),"high CPU evidence throttled");Assert(f.Probes==5,"high CPU lost original thread attribution");f.Step(.3,1);Assert(f.Samples.Count==before+2&&f.Maintenance==43,"low CPU caused catchup or skipped maintenance");});
  Check("logging reenable and healthy state clear only diagnostic thinning",()=>{using var f=new Fixture("fault-window-reset");f.Gate("enabled");f.StateValue("State","FaultLocked");for(int i=0;i<40;i++)f.Step(.3,1);var before=f.Samples.Count;f.Gate("disabled");f.Step(2,1);Assert(f.Samples.Count==before,"closed gate emitted a fault snapshot");f.Gate("enabled");f.Step(.3,1);Assert(f.Samples.Count==before+1&&f.Samples[^1].GetProperty("threadCpuBaseline").GetBoolean(),"logging reenable did not retain immediate bounded evidence");f.StateValue("State","Ready");f.Step(.3,1);f.Step(.3,1);Assert(f.Samples.Count==before+3&&f.Samples[^1].GetProperty("sampleCadenceMs").GetInt32()==30000,"healthy sampling or maintenance cadence changed");Assert(f.Maintenance==44,"logging/state reset altered maintenance");});
  }
  var result=new{ok=Failures.Count==0,checks=Results.Count,mode=args[2],failures=Failures,results=Results,hardwareCalls=0,cpuBenchmark=false,scope="Actual scratch-instrumented runtime diagnostics/logging/maintenance scheduling; synthetic CPU/time/thread-probe only; own process metadata reads; no Host Main/HC/devices/user CPU timing"};var json=JsonSerializer.Serialize(result);File.WriteAllText(args[3],json);Console.WriteLine(json);return Failures.Count==0?0:1;
 }catch(Exception error){Console.Error.WriteLine(error);return 1;}}
}
