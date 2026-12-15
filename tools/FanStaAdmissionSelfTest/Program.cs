using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text.Json;
using System.Diagnostics;
using System.Windows.Threading;
using System.Runtime.CompilerServices;
var publicPowerOnly=args.Length is 3 or 4&&args[2]=="--public-power-only";
if(args.Length is <2 or >4||(!publicPowerOnly&&args.Length>=3&&args[2]!="--scheduler-pressure")||(!publicPowerOnly&&args.Length==4&&args[3]!="--executing-timeout"&&args[3]!="--executing-timeout-only"))throw new ArgumentException("Expected HostAssembly OutputDirectory [--public-power-only [scenario] | --scheduler-pressure [--executing-timeout|--executing-timeout-only]]");
var schedulerPressure=!publicPowerOnly&&args.Length>=3;var executingTimeout=args.Length==4;var executingTimeoutOnly=executingTimeout&&args[3]=="--executing-timeout-only";
var hostPath=Path.GetFullPath(args[0]);var output=Path.GetFullPath(args[1]);Directory.CreateDirectory(output);
// Reserve the original result before doing any work; a repeated path cannot run again.
using var resultFile=new FileStream(Path.Combine(output,"result.json"),FileMode.CreateNew,FileAccess.Write,FileShare.Read);
var totalElapsed=Stopwatch.StartNew();
string SourcePath([CallerFilePath]string path="")=>path;
string Hash(string path)=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();
var sourcePath=SourcePath();var sourceSha=Hash(sourcePath);var hostSha=Hash(hostPath);
Environment.SetEnvironmentVariable("YEMANCC_SELFTEST_LOG_ROOT",Path.Combine(output,"logs"));
var host=AssemblyLoadContext.Default.LoadFromAssemblyPath(hostPath);
AssemblyLoadContext.Default.Resolving+=(c,n)=>{var p=Path.Combine(Path.GetDirectoryName(hostPath)!,n.Name+".dll");return File.Exists(p)?c.LoadFromAssemblyPath(p):null;};
const BindingFlags F=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static;
Type T(string n)=>host.GetType("YeManFanHost."+n,true)!;
object? Call(object o,string n,params object?[] a){try{var m=o.GetType().GetMethods(F).Single(m=>m.Name==n&&!m.IsGenericMethod&&m.GetParameters().Length>=a.Length&&m.GetParameters().Skip(a.Length).All(p=>p.IsOptional));return m.Invoke(o,a.Concat(Enumerable.Repeat<object?>(Type.Missing,m.GetParameters().Length-a.Length)).ToArray());}catch(TargetInvocationException e)when(e.InnerException!=null){throw e.InnerException;}}
object? Field(object o,string n)=>o.GetType().GetField(n,F)!.GetValue(o);
void Set(object o,string n,object? v)=>o.GetType().GetField(n,F)!.SetValue(o,v);
void Prop(object o,string n,object? v)=>o.GetType().GetProperty(n,F)!.SetValue(o,v);
string P(object o,string n)=>o.GetType().GetProperty(n,F)!.GetValue(o)?.ToString()??"null";
object Options(params string[] a)=>T("HostOptions").GetMethod("Parse",F)!.Invoke(null,new object[]{a})!;
object Backend()=>Activator.CreateInstance(T("RealHcBackend"),F,null,new[]{Options()},null)!;
Exception? Fail(Action a){try{a();return null;}catch(Exception e){return e;}}
string Code(Exception? e)=>e?.GetType().GetProperty("Code",F)?.GetValue(e)?.ToString()??e?.GetType().Name??"none";
int Status(Exception? e)=>e?.GetType().GetProperty("StatusCode",F)?.GetValue(e) is int n?n:0;
T("Program").GetProperty("IsSelfTestProcess",F)!.SetValue(null,true);
var checks=new List<object>();void C(string name,bool ok,string detail=""){checks.Add(new{name,ok,detail});Console.WriteLine((ok?"PASS ":"FAIL ")+name+(detail.Length>0?" "+detail:""));}
var scenarios=new List<object>();
bool Passed(object check)=>(bool)check.GetType().GetProperty("ok")!.GetValue(check)!;
int Finish(){
 var identityUnchanged=Hash(hostPath)==hostSha&&Hash(sourcePath)==sourceSha;
 var ok=checks.All(Passed)&&identityUnchanged;
 var result=new{ok,selection=publicPowerOnly?"public-power-only":schedulerPressure?(executingTimeoutOnly?"scheduler-pressure+executing-timeout-only":executingTimeout?"scheduler-pressure+executing-timeout":"scheduler-pressure"):"default",checks=checks.Count,actualPassed=checks.Count(Passed),actualFailed=checks.Count(c=>!Passed(c)),elapsedMs=totalElapsed.Elapsed.TotalMilliseconds,hostAssemblyPath=hostPath,hostAssemblySha256=hostSha,fixtureSourcePath=sourcePath,fixtureSourceSha256=sourceSha,identityUnchanged,scope=publicPowerOnly && args.Length == 4 && args[3].StartsWith("prepare-", StringComparison.Ordinal)?"actual Host MSI/OneX preparation predicates and actual pinned source Open session; public Native and kernel transport are explicit ports; no complete MSI/OneX lifecycle, HTTP or physical acceptance":publicPowerOnly && args.Length == 4 && args[3].StartsWith("host-asus-", StringComparison.Ordinal)?"actual Host OnStaPowerBounded and ApplyAsusCurveViaBackend with actual ASUS library; Native importer, profile object and kernel transport are explicit ports; no HTTP/native pipe/physical acceptance":publicPowerOnly && args.Length == 4 && args[3].StartsWith("queue-", StringComparison.Ordinal)?"actual Host Channel ingress and reader scope ownership; Native importer/facts/process are explicit ports; no STA, production pipe or physical acceptance":publicPowerOnly && args.Length == 4 && args[3].StartsWith("asus-", StringComparison.Ordinal)?"actual ASUS catalog session, controller lock, curve writer and receipts; Native authority callback and kernel transport are explicit ports; no STA, production pipe or physical acceptance":publicPowerOnly?"actual Host public scope context and real STA queue; Native importer/facts/process/SDK action are ports; no production transport, HC device or physical acceptance":schedulerPressure?"actual OnStaBounded and WPF dispatcher queue; inert barriers/actions only; no HC Open, EC, WMI, device or scheduler changes; default51 NOT_RUN":"actual Host engine heartbeat + actual message-pumped STA; fake session/owner actions; no HC Open or WMI/EC/ACPI or physical evidence",scenarios,results=checks};
 JsonSerializer.Serialize(resultFile,result,new JsonSerializerOptions{WriteIndented=true});resultFile.Flush(true);
 Console.WriteLine(JsonSerializer.Serialize(new{result.ok,result.selection,result.checks,result.actualPassed,result.actualFailed,result.elapsedMs,result.hostAssemblySha256,result.fixtureSourceSha256,scenarios=scenarios.Select(s=>s.GetType().GetProperty("name")!.GetValue(s))}));return ok?0:1;
}
var sta=T("RealHcBackend").GetMethods(F).Single(m=>m.Name=="OnStaBounded"&&!m.IsGenericMethod&&m.GetParameters()[0].ParameterType==typeof(Action));
void Run(object b,Action a,string n="fixture"){try{sta.Invoke(b,new object[]{a,n});}catch(TargetInvocationException e)when(e.InnerException!=null){throw e.InnerException;}}
if(publicPowerOnly&&args.Length==4&&args[3]=="runtime-closed-cost"){
 using var engine=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{Options("--mock-handshake"),null},null)!;
 var tick=engine.GetType().GetMethod("WriteRuntimeDiagnostics",F)!.CreateDelegate<Action>(engine);
 var counters=T("FanPerfCounters");
 long Counter(string name)=>(long)counters.GetField(name,F)!.GetValue(null)!;
 using var process=Process.GetCurrentProcess();
 for(var i=0;i<128;i++)tick();
 var skipped=Counter("RuntimeSamplesSkipped");
 var cpuBefore=process.TotalProcessorTime;
 const int count=16384;
 var bytes=GC.GetAllocatedBytesForCurrentThread();
 var stamp=Stopwatch.GetTimestamp();
 for(var i=0;i<count;i++)tick();
 var elapsed=Stopwatch.GetElapsedTime(stamp);
 bytes=GC.GetAllocatedBytesForCurrentThread()-bytes;
 var cpuAfter=process.TotalProcessorTime;
 C("closed gate skips every snapshot",Counter("RuntimeSamplesSkipped")==skipped+count);
 C("sample remains cumulative process CPU",Field(engine,"lastProcessCpuTime") is TimeSpan cpu&&cpu>=cpuBefore&&cpu<=cpuAfter);
 scenarios.Add(new{name="runtime-closed-cost",count,bytes,elapsedMs=elapsed.TotalMilliseconds,cpuMs=(cpuAfter-cpuBefore).TotalMilliseconds});
 return Finish();
}
if(publicPowerOnly&&args.Length==4&&args[3]=="peak-thread-pair"){
 var logs=Path.Combine(output,"logs");
 Directory.CreateDirectory(logs);
 File.WriteAllText(Path.Combine(logs,"fan-logging-enabled.flag"),"enabled");
 using var engine=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{Options("--mock-handshake"),null},null)!;
 using var ready=new ManualResetEventSlim();
 using var run=new ManualResetEventSlim();
 uint tid=0;
 // Ensure the idle worker can fall outside the first eight baseline rows.
 using var waiting=new CountdownEvent(8);
 var padding=Enumerable.Range(0,8).Select(_=>new Thread(()=>{
  waiting.Signal();
  run.Wait();
 }){IsBackground=true}).ToArray();
 foreach(var thread in padding)thread.Start();
 waiting.Wait();
 var worker=new Thread(()=>{
  tid=PeakWorker.GetCurrentThreadId();
  ready.Set();run.Wait();
  var work=Stopwatch.StartNew();
  while(work.ElapsedMilliseconds<400)Thread.SpinWait(500);
  Thread.Sleep(32000);
 }){IsBackground=true};
 worker.Start();ready.Wait();
 using var proc=Process.GetCurrentProcess();
 var samples=new List<double>();
 void Take(){
  var watch=Stopwatch.StartNew();
  Call(engine,"WriteRuntimeDiagnostics");
  samples.Add(watch.Elapsed.TotalMilliseconds);
 }
 for(int i=0;i<3;i++)Take();
 Set(engine,"lastProcessSampleTimestamp",Stopwatch.GetTimestamp()-30*Stopwatch.Frequency);
 Set(engine,"lastProcessCpuTime",proc.TotalProcessorTime-TimeSpan.FromSeconds(2));
 Take();
 run.Set();
 foreach(var thread in padding)thread.Join();
 Thread.Sleep(30000);
 Take();
 var rows=File.ReadLines(Path.Combine(logs,"yeman-fan-host-runtime.log")).Select(line=>JsonElement.Parse(line))
  .Where(r=>r.GetProperty("eventName").GetString()=="host.runtime-sample").Select(r=>r.GetProperty("details")).ToArray();
 C("peak pair recorded",rows.Length==5&&rows[3].GetProperty("threadCpuCollectionReason").GetString()=="peak-baseline"&&rows[4].GetProperty("threadCpuCollectionReason").GetString()=="peak-followup");
 C("worker in supplemental baseline",rows[3].TryGetProperty("peakThreadStarts",out var extra)&&extra.EnumerateArray().Any(r=>r.GetProperty("tid").GetUInt32()==tid));
 C("worker tops followup",rows[4].GetProperty("hotThreads")[0].GetProperty("tid").GetUInt32()==tid);
 scenarios.Add(new{name="peak-thread-pair",tid,samples});
 worker.Join();
 return Finish();
}
if(!publicPowerOnly&&!schedulerPressure){
 using var engine=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{Options("--mock-handshake"),null},null)!;
 string? Probe(bool enabled, double? rate, double percent=0.54){
  object?[] values={enabled,enabled,percent,rate,null};
  var selected=(bool)engine.GetType().GetMethod("ShouldAttributeRuntimeThreads",F)!.Invoke(engine,values)!;
  return selected?(string)values[4]!:null;
 }
 C("three initial samples",Enumerable.Range(0,3).All(_=>Probe(true,0)=="detailed-log-window"));
 C("short and quiet intervals ignored",Probe(true,null)==null&&Probe(true,49.9)==null);
 C("absolute CPU peak starts a baseline",Probe(true,52.6)=="peak-baseline");
 C("adjacent high interval captured",Probe(true,86.9)=="peak-followup");
 C("continued peaks cannot loop",Enumerable.Range(0,100).All(_=>Probe(true,86.9)==null));
 C("original percentage threshold preserved",Probe(true,170,1.1)=="cpu-threshold");
 C("disabled logging cannot arm peak",Probe(false,86.9)==null);
 for(int i=0;i<3;i++)Probe(true,0);
 C("new logging window rearms pair",Probe(true,50)=="peak-baseline");
 C("interruption cannot bridge a gap",Probe(true,null)==null&&Probe(true,60)==null);
 var state=Field(engine,"state")!;
 var gate=Field(engine,"gate")!;
 const string id="timer-early-fixture";
 const long generation=7;
 object Lease(long until)=>Activator.CreateInstance(T("FanLease"),id,generation,until,"YeManCC")!;
 var initial=Lease(Environment.TickCount64+200);
 Prop(state,"Lease",initial);Prop(state,"LeaseGeneration",generation);
 Prop(state,"State","Ready");Prop(state,"PowerState","On");
 using var returned=new ManualResetEventSlim();
 using var timer=new Timer(_=>{
  Call(engine,"ExpireLease",id,generation);
  if(P(state,"Lease")=="null")returned.Set();
 },null,Timeout.Infinite,Timeout.Infinite);
 Set(engine,"leaseTimer",timer);
 Call(engine,"ExpireLease",id,generation-1);
 Call(engine,"ExpireLease","another-owner",generation);
 C("stale generation and foreign owner cannot arm the current timer",!returned.Wait(500)&&ReferenceEquals(Field(state,"<Lease>k__BackingField"),initial));
 var expires=Environment.TickCount64+600;
 var lease=Lease(expires);
 Prop(state,"Lease",lease);
 Call(engine,"ExpireLease",id,generation);
 C("early expiry preserves owner and deadline",Environment.TickCount64<expires&&ReferenceEquals(Field(state,"<Lease>k__BackingField"),lease));
 var fired=returned.Wait(2000);
 lock(gate){
  C("early one-shot callback still reaches expiry",fired&&P(state,"Lease")=="null"&&P(state,"State")=="AwaitingControl"&&Field(engine,"leaseTimer")==null);
 }
}
if(publicPowerOnly&&args.Length==4&&args[3] is "heartbeat-queue-expiry" or "heartbeat-cold"){
 using var engine=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{Options("--real-backend"),null},null)!;
 var backend=Field(engine,"realBackend")!;
 var state=Field(engine,"state")!;
 var probe=new GrantProbe();
 var route=T("RealHcBackend").GetMethod("ResolveRouteForSelfTest",F)!.Invoke(null,new object[]{"HandheldCompanion.Devices.GPDWin5"})!;
 var counter=T("FanPerfCounters").GetField("StaVerifyRequests",F)!;
 using var started=new ManualResetEventSlim();
 using var release=new ManualResetEventSlim();
 int owner=0,reader=0;
 try{
  Call(backend,"InstallSelfTestRouteSessionForSelfTest",probe,route,true);
  Set(backend,"activeCurveDuties",new double[11]);
  Prop(state,"State","Ready");Prop(state,"PowerState","On");
  foreach(var flag in new[]{"HardwareCapable","HardwareWriteAuthorizationGranted","OpenCalled","OpenEventsCalled"})Prop(state,flag,true);
  probe.OnRead=()=>reader=Environment.CurrentManagedThreadId;
  if(args[3]=="heartbeat-cold"){
   C("no lifecycle STA before first heartbeat",Field(backend,"staThread")==null);
   var coldReads=probe.Reads;
   var coldProperty=state.GetType().GetProperty("Lease",F)!;
   var coldLease=Activator.CreateInstance(T("FanLease"),"cold",1L,Environment.TickCount64+15000,"YeManCC");
   Prop(state,"Lease",coldLease);
   var heartbeat=engine.GetType().GetMethod("Heartbeat",F)!.CreateDelegate<Func<string,long,object>>(engine);
   double Renew(){
    var before=coldProperty.GetValue(state);
    var reads=probe.Reads;
    var start=Stopwatch.GetTimestamp();
    var result=heartbeat("cold",0L);
    var ms=Stopwatch.GetElapsedTime(start).TotalMilliseconds;
    if(result==null||ReferenceEquals(result,before)||!ReferenceEquals(result,coldProperty.GetValue(state))||
       probe.Reads!=reads+1||reader==0||reader==Environment.CurrentManagedThreadId)
     throw new InvalidOperationException("heartbeat did not perform one live STA read and renew");
    return ms;
   }
   var firstMs=Renew();
   var firstThread=reader;
   var cycleMode=Environment.GetEnvironmentVariable("YMCC_TEST_HEARTBEAT_CYCLES");
   var paced=cycleMode=="paced";
   // Match the completed OpenEvents state already advertised by the engine.
   // Otherwise the 30s abandoned-open detector sees a half-open fixture.
   if(paced)Set(backend,"hcOpenEventsInvoked",true);
   var timings=new double[paced?0:64];
   for(var i=0;i<timings.Length;i++)timings[i]=Renew();
   var expectedReads=coldReads+1+timings.Length;
   C("cold renewal and configured repeats complete",probe.Reads==expectedReads&&reader==firstThread);
   Call(engine,"BlockWritesForSuspendNow");
   var rejected=Fail(()=>Call(engine,"Heartbeat","cold",0L));
   C("blocked renewal skips device",Code(rejected)=="POWER_SUSPENDING"&&probe.Reads==expectedReads);
   C("release after simulated suspend",Call(backend,"TryAllowWritesAfterResume",Field(backend,"suspendGateEpoch")) is true);
   var releasedMs=Renew();
   C("first released renewal succeeds",probe.Reads==expectedReads+1&&P(state,"State")=="Ready");
   scenarios.Add(new{name="heartbeat-cold",firstMs,timings,releasedMs,firstThread,reader});
   if(cycleMode=="1"||paced){
    [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]
    static extern bool QueryProcessCycleTime(nint process,out ulong cycles);
    static ulong Cycles()=>QueryProcessCycleTime(-1,out var value)?value:
     throw new System.ComponentModel.Win32Exception(System.Runtime.InteropServices.Marshal.GetLastWin32Error());
    if(paced){
     const int intervalMs=5000;
     uint deviceId=0;
     Run(backend,()=>deviceId=PeakWorker.GetCurrentThreadId());
     using var requestThread=OpenThread(0x0800,false,PeakWorker.GetCurrentThreadId());
     using var deviceThread=OpenThread(0x0800,false,deviceId);
     var samples=new List<object>(12);
     var otherReads=new System.Collections.Concurrent.ConcurrentQueue<string>();
     probe.OnRead=()=>{
      reader=Environment.CurrentManagedThreadId;
      if(reader!=firstThread)otherReads.Enqueue(Environment.StackTrace);
     };
     var lastReads=probe.Reads;
     var extraReads=0;
     var originalThread=true;
     var previous=Stopwatch.GetTimestamp();
     var lastSta=ThreadCycles(deviceThread);
     _=ThreadCycles(requestThread);
     for(int n=0;n<12;n++){
      Thread.Sleep(intervalMs);
      var gapReads=probe.Reads-lastReads;
      extraReads+=gapReads;
      var gapReader=reader;
      var now=Stopwatch.GetTimestamp();
      var callerStart=ThreadCycles(requestThread);
      var deviceStart=ThreadCycles(deviceThread);
      var elapsed=Renew();
      var deviceEnd=ThreadCycles(deviceThread);
      var callerEnd=ThreadCycles(requestThread);
      lastReads=probe.Reads;
      originalThread&=reader==firstThread;
      samples.Add(new{gapMs=Stopwatch.GetElapsedTime(previous,now).TotalMilliseconds,elapsed,gapReads,gapReader,reader,
       caller=checked(callerEnd-callerStart),device=checked(deviceEnd-deviceStart),between=checked(deviceStart-lastSta)});
      lastSta=deviceEnd;
      previous=now;
     }
     C("paced renewals use original STA",originalThread,$"first={firstThread} last={reader}");
     C("no extra device reads between renewals",probe.Reads==expectedReads+1+samples.Count&&otherReads.IsEmpty,$"reads={probe.Reads} extra={extraReads}");
     Set(backend,"hcOpenEventsInvoked",false);
     scenarios.Add(new{name="heartbeat-paced",intervalMs,samples,otherReads});
     return Finish();
    }
    const int count=4096;
    var wallMs=new double[count];
    var cycles=new ulong[count];
    var empty=new ulong[count];
    var startReads=probe.Reads;
    _=Cycles();
    for(var i=0;i<count;i++){
     var baseline=Cycles();
     empty[i]=checked(Cycles()-baseline);
     var begin=Cycles();
     var stamp=Stopwatch.GetTimestamp();
     var renewed=heartbeat("cold",0L);
     wallMs[i]=Stopwatch.GetElapsedTime(stamp).TotalMilliseconds;
     cycles[i]=checked(Cycles()-begin);
     if(!ReferenceEquals(renewed,coldProperty.GetValue(state))||probe.Reads!=startReads+i+1||reader!=firstThread)
      throw new InvalidOperationException("cycle sample lost live STA verification");
    }
    C("every cycle sample performed a live verification",probe.Reads==startReads+count);
    scenarios.Add(new{name="heartbeat-cycles",wallMs,cycles,empty});
    const int batchSize=64;
    [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]
    static extern Microsoft.Win32.SafeHandles.SafeWaitHandle OpenThread(uint access,bool inherit,uint id);
    [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]
    static extern bool QueryThreadCycleTime(Microsoft.Win32.SafeHandles.SafeWaitHandle thread,out ulong value);
    static ulong ThreadCycles(Microsoft.Win32.SafeHandles.SafeWaitHandle thread)=>
     QueryThreadCycleTime(thread,out var value)?value:
      throw new System.ComponentModel.Win32Exception(System.Runtime.InteropServices.Marshal.GetLastWin32Error());
    uint staId=0;
    Run(backend,()=>{
     if(Environment.CurrentManagedThreadId!=firstThread)throw new InvalidOperationException("STA changed");
     staId=PeakWorker.GetCurrentThreadId();
    });
    var callerId=PeakWorker.GetCurrentThreadId();
    using var callerHandle=OpenThread(0x0800,false,callerId);
    using var staHandle=OpenThread(0x0800,false,staId);
    _=ThreadCycles(callerHandle);
    _=ThreadCycles(staHandle);
    var batches=new ulong[count/batchSize];
    var callerCycles=new ulong[batches.Length];
    var staCycles=new ulong[batches.Length];
    var callerEmpty=new ulong[batches.Length];
    var staEmpty=new ulong[batches.Length];
    var controls=new ulong[batches.Length];
    var batchReads=probe.Reads;
    for(var i=0;i<batches.Length;i++){
     var baseline=Cycles();
     controls[i]=checked(Cycles()-baseline);
     var c0=ThreadCycles(callerHandle);
     var s0=ThreadCycles(staHandle);
     staEmpty[i]=checked(ThreadCycles(staHandle)-s0);
     callerEmpty[i]=checked(ThreadCycles(callerHandle)-c0);
     var begin=Cycles();
     var c1=ThreadCycles(callerHandle);
     var s1=ThreadCycles(staHandle);
     for(var j=0;j<batchSize;j++)heartbeat("cold",0L);
     staCycles[i]=checked(ThreadCycles(staHandle)-s1);
     callerCycles[i]=checked(ThreadCycles(callerHandle)-c1);
     batches[i]=checked(Cycles()-begin);
     if(probe.Reads!=batchReads+(i+1)*batchSize||reader!=firstThread)
      throw new InvalidOperationException("batch lost live STA verification");
    }
    C("batched samples preserve live verification",probe.Reads==batchReads+count);
    C("caller and STA are separate active threads",callerId!=staId&&callerCycles.All(x=>x>0)&&staCycles.All(x=>x>0));
    scenarios.Add(new{name="heartbeat-batches",batchSize,batches,controls,callerId,staId,callerCycles,staCycles,callerEmpty,staEmpty});
    // Counterfactual only: one outer dispatch vs one dispatch per heartbeat.
    var queued=new ulong[batches.Length];
    var inline=new ulong[batches.Length];
    var queuedSta=new ulong[batches.Length];
    var queuedBytes=new long[batches.Length];
    var inlineSta=new ulong[batches.Length];
    void RenewBatch(){
     for(var j=0;j<batchSize;j++)heartbeat("cold",0L);
    }
    Action runBatch=RenewBatch;
    void MeasureBatch(int index,bool onSta){
     var before=probe.Reads;
     var previousLease=coldProperty.GetValue(state);
     var begin=Cycles();
     var staStart=ThreadCycles(staHandle);
     var allocated=GC.GetAllocatedBytesForCurrentThread();
     if(onSta)Run(backend,runBatch);
     else runBatch();
     if(!onSta)queuedBytes[index]=GC.GetAllocatedBytesForCurrentThread()-allocated;
     (onSta?inlineSta:queuedSta)[index]=checked(ThreadCycles(staHandle)-staStart);
     (onSta?inline:queued)[index]=checked(Cycles()-begin);
     if(probe.Reads!=before+batchSize||reader!=firstThread||ReferenceEquals(previousLease,coldProperty.GetValue(state)))
      throw new InvalidOperationException("paired verification lost STA reads or lease renewal");
    }
    for(var i=0;i<queued.Length;i++){
     MeasureBatch(i,i%2==0);
     MeasureBatch(i,i%2!=0);
    }
    C("both dispatch paths renew on the same STA",queuedSta.All(x=>x>0)&&inlineSta.All(x=>x>0));
    scenarios.Add(new{name="heartbeat-dispatch-pairs",batchSize,queued,inline,queuedSta,inlineSta,queuedBytes});
   }
   return Finish();
  }
  var busy=Task.Run(()=>Fail(()=>Run(backend,()=>{
   owner=Environment.CurrentManagedThreadId;started.Set();
   if(!release.Wait(5000))throw new TimeoutException();
  },"win5-queue-owner")));
  C("prior STA action entered",started.Wait(2000));
  var before=(long)counter.GetValue(null)!;
  var reads=probe.Reads;
  var deadline=Environment.TickCount64+1200;
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"old",1L,deadline,"YeManCC"));
  var waiting=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","old",0L)));
  C("heartbeat admitted before expiry and waiting for STA",
    SpinWait.SpinUntil(()=>(long)counter.GetValue(null)!>before,1000)&&Environment.TickCount64<deadline&&!waiting.IsCompleted);
  while(Environment.TickCount64<=deadline)Thread.Sleep(5);
  C("no concurrent device query",probe.Reads==reads);
  C("expired admission returns before prior STA action releases",waiting.Wait(500)&&!busy.IsCompleted);
  release.Set();
  Task.WaitAll(busy,waiting);
  C("prior action returned normally",busy.Result==null,Code(busy.Result));
  C("expired waiter refused",Code(waiting.Result)=="LEASE_INVALID"&&Status(waiting.Result)==409,Code(waiting.Result));
  var retained=Field(state,"<Lease>k__BackingField");
  C("no extension after expiry",retained==null||P(retained,"ExpiresAtMonoMs")==deadline.ToString());
  var lateReads=probe.Reads-reads;
  C("expired queue item never probes device",lateReads==0);
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"next",2L,Environment.TickCount64+15000,"YeManCC"));
  reader=0;
  var next=Fail(()=>Call(engine,"Heartbeat","next",0L));
  C("next lease checks once on same STA",next==null&&owner!=0&&reader==owner&&probe.Reads==reads+lateReads+1,Code(next));
  scenarios.Add(new{name="heartbeat-queue-expiry",owner,reader,lateReads});
  var hardware=Field(backend,"hardwareGate")!;
  var staGate=Field(backend,"staGate")!;
  var priorReads=probe.Reads;
  Task<Exception?> waitingOnLock;
  lock(hardware){
   var expires=Environment.TickCount64+1000;
   Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"locked",3L,expires,"YeManCC"));
   waitingOnLock=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","locked",0L)));
   bool executing=SpinWait.SpinUntil(()=>{
    lock(staGate) return Field(backend,"activeStaWorkItem") is object item && P(item,"Started")=="True";
   },700);
   C("live heartbeat reaches busy hardware lock before expiry",executing&&Environment.TickCount64<expires&&!waitingOnLock.IsCompleted);
   while(Environment.TickCount64<=expires)Thread.Sleep(5);
   C("expired heartbeat returns while hardware lock stays held",waitingOnLock.Wait(500));
  }
  var expired=waitingOnLock.GetAwaiter().GetResult();
  C("hardware lock expiry is not a device fault",Code(expired)=="LEASE_INVALID"&&Status(expired)==409&&P(state,"State")=="Ready",Code(expired));
  C("expired lock waiter skips device read",probe.Reads==priorReads,"reads="+(probe.Reads-priorReads));
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"fresh",4L,Environment.TickCount64+15000,"YeManCC"));
  reader=0;
  var fresh=Fail(()=>Call(engine,"Heartbeat","fresh",0L));
  C("fresh lease after lock timeout reaches original STA",fresh==null&&reader==owner&&probe.Reads==priorReads+1,Code(fresh));
  var pump=(Dispatcher)Field(backend,"staDispatcher")!;
  using var held=new ManualResetEventSlim();
  using var unblock=new ManualResetEventSlim();
  using var drained=new ManualResetEventSlim();
  _=pump.BeginInvoke(DispatcherPriority.Send,new Action(()=>{held.Set();unblock.Wait(5000);}));
  if(!held.Wait(2000))throw new TimeoutException("pump fixture");
  var initialReads=probe.Reads;
  var until=Environment.TickCount64+1000;
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"queued",5L,until,"YeManCC"));
  var pending=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","queued",0L)));
  try{
   var queued=SpinWait.SpinUntil(()=>{
    lock(staGate) return Field(backend,"activeStaWorkItem") is object item && P(item,"Started")=="False";
   },700);
   C("dispatcher holds an unstarted live renewal",queued&&Environment.TickCount64<until);
   C("queued expiry returns before pump release",pending.Wait(1500)&&Environment.TickCount64>=until);
   lock(staGate) C("queued owner retired while pump blocked",Field(backend,"activeStaWorkItem")==null);
  }finally{unblock.Set();}
  var pendingError=pending.GetAwaiter().GetResult();
  C("queued expiry returns lease refusal",Code(pendingError)=="LEASE_INVALID"&&Status(pendingError)==409,Code(pendingError));
  _=pump.BeginInvoke(DispatcherPriority.Background,new Action(drained.Set));
  C("drained pump has no delayed device read or fault",drained.Wait(2000)&&probe.Reads==initialReads&&
    !(bool)Field(backend,"operationTimedOut")!&&P(state,"State")=="Ready");
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),"after-drain",6L,Environment.TickCount64+15000,"YeManCC"));
  reader=0;
  var afterDrain=Fail(()=>Call(engine,"Heartbeat","after-drain",0L));
  C("first post-drain renewal succeeds on same STA",afterDrain==null&&reader==owner&&probe.Reads==initialReads+1,Code(afterDrain));
  var publishedBefore=Field(engine,"lastPublishedSnapshot");
  var snapshot=Activator.CreateInstance(T("HostState"),true)!;
  Prop(snapshot,"State","Resuming");
  var leaseProperty=state.GetType().GetProperty("Lease",F)!;
  var priorLease=leaseProperty.GetValue(state);
  var readsBeforeReject=probe.Reads;
  lock(Field(engine,"gate")!){
   Set(engine,"lastPublishedSnapshot",snapshot);
   try{
    var rejected=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","after-drain",0L)));
    if(!rejected.Wait(2000))throw new TimeoutException("resume rejection waited for engine gate");
    var error=rejected.Result;
    C("resume rejects while another thread holds gate",Code(error)=="POWER_RESUMING",Code(error));
    var details=error?.GetType().GetProperty("Details",F)?.GetValue(error);
    C("fast rejection reports no gate span",details!=null&&P(details,"gateWaited")=="False"&&
      details.GetType().GetProperty("waitedForGateMs",F)?.GetValue(details) is 0d);
    C("fast rejection preserves lease and skips device",priorLease!=null&&
      ReferenceEquals(priorLease,leaseProperty.GetValue(state))&&probe.Reads==readsBeforeReject);
   }finally{Set(engine,"lastPublishedSnapshot",publishedBefore);}
  }
  var preWakeReads=probe.Reads;
  using var pausedPump=new ManualResetEventSlim();
  using var resumePump=new ManualResetEventSlim();
  _=pump.BeginInvoke(DispatcherPriority.Send,new Action(()=>{pausedPump.Set();resumePump.Wait(5000);}));
  if(!pausedPump.Wait(2000))throw new TimeoutException("pump not paused");
  Task<Exception?> staleQueued;
  lock(hardware){
   try{
    staleQueued=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","after-drain",0L)));
    if(!SpinWait.SpinUntil(()=>{
     lock(staGate)return Field(backend,"activeStaWorkItem") is object item&&P(item,"Started")=="False";
    },1500))throw new TimeoutException("heartbeat did not queue");
    Call(engine,"BlockWritesForSuspendNow");
    C("release while stale heartbeat queued",Call(backend,"TryAllowWritesAfterResume",Field(backend,"suspendGateEpoch")) is true);
   }finally{resumePump.Set();}
   C("retired queued verification returns while hardware lock held",staleQueued.Wait(1000));
  }
  var retired=staleQueued.GetAwaiter().GetResult();
  C("retired queued heartbeat neither reads nor renews",Code(retired)=="POWER_SUSPENDING"&&
    probe.Reads==preWakeReads&&ReferenceEquals(priorLease,leaseProperty.GetValue(state)),Code(retired));
  Task<Exception?> spanningWake;
  lock(hardware){
   spanningWake=Task.Run(()=>Fail(()=>Call(engine,"Heartbeat","after-drain",0L)));
   C("pre-wake heartbeat queued behind hardware lock",SpinWait.SpinUntil(()=>{
    lock(staGate) return Field(backend,"activeStaWorkItem") is object item && P(item,"Started")=="True";
   },1500)&&!spanningWake.IsCompleted);
   Call(engine,"BlockWritesForSuspendNow");
   C("release gate before stale verification runs",Call(backend,"TryAllowWritesAfterResume",Field(backend,"suspendGateEpoch")) is true);
  }
  var staleResult=spanningWake.GetAwaiter().GetResult();
  C("pre-wake verification skips device even after release",Code(staleResult)=="POWER_SUSPENDING"&&
    probe.Reads==preWakeReads&&ReferenceEquals(priorLease,leaseProperty.GetValue(state))&&P(state,"State")=="Ready",
    Code(staleResult)+" reads="+(probe.Reads-preWakeReads));
  foreach(var closing in new[]{false,true}){
   var beforeBoundary=leaseProperty.GetValue(state);
   var beforeReads=probe.Reads;
   probe.OnRead=()=>Call(engine,closing?"BlockWritesForClose":"BlockWritesForSuspendNow");
   var late=Fail(()=>Call(engine,"Heartbeat","after-drain",0L));
   probe.OnRead=null;
   C($"no renewal across {(closing?"close":"suspend")} during verification",
     Code(late)==(closing?"HOST_CLOSING":"POWER_SUSPENDING")&&probe.Reads==beforeReads+1&&
     ReferenceEquals(beforeBoundary,leaseProperty.GetValue(state))&&P(state,"State")=="Ready",Code(late));
   if(!closing){
    var gatedReads=probe.Reads;
    var gated=Fail(()=>Call(engine,"Heartbeat","after-drain",0L));
    C("suspend ingress blocks new verification before transition worker",Code(gated)=="POWER_SUSPENDING"&&
      probe.Reads==gatedReads&&ReferenceEquals(beforeBoundary,leaseProperty.GetValue(state)),Code(gated));
    C("resume releases current epoch",Call(backend,"TryAllowWritesAfterResume",Field(backend,"suspendGateEpoch")) is true);
    var resumed=Fail(()=>Call(engine,"Heartbeat","after-drain",0L));
    C("fresh verification renews after release",resumed==null&&probe.Reads==gatedReads+1&&
      !ReferenceEquals(beforeBoundary,leaseProperty.GetValue(state)),Code(resumed));
   }
  }
 }finally{
  release.Set();Set(engine,"realBackend",null);Set(backend,"activeCurveDuties",null);
  Prop(state,"OpenCalled",false);Prop(state,"OpenEventsCalled",false);Call(backend,"Dispose");
 }
 return Finish();
}
if(publicPowerOnly&&args.Length==4&&args[3]=="heartbeat-live-grant"){
 using var engine=(IDisposable)Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{Options("--real-backend"),null},null)!;
 var backend=Field(engine,"realBackend")!;
 var state=Field(engine,"state")!;
 var probe=new GrantProbe();
 var route=T("RealHcBackend").GetMethod("ResolveRouteForSelfTest",F)!.Invoke(null,new object[]{"HandheldCompanion.Devices.GPDWin5"})!;
 const string id="grant-probe";
 var logs=Path.Combine(output,"logs");
 Directory.CreateDirectory(logs);
 File.WriteAllText(Path.Combine(logs,"fan-logging-enabled.flag"),"enabled");
 Call(engine,"WriteRuntimeDiagnostics");
 var totals=T("FanRemotePowerScope").GetMethod("CurrentTotals",F)!;
 (long all,long failed,double ms,long verify,long rejected,double wall) ReadTotals() =>
  ((long,long,double,long,long,double))totals.Invoke(null,null)!;
 try{
  Call(backend,"InstallSelfTestRouteSessionForSelfTest",probe,route,true);
  Set(backend,"activeCurveDuties",new double[11]);
  Prop(state,"State","Ready");Prop(state,"PowerState","On");
  foreach(var flag in new[]{"HardwareCapable","HardwareWriteAuthorizationGranted","OpenCalled","OpenEventsCalled"})Prop(state,flag,true);
  Prop(state,"Lease",Activator.CreateInstance(T("FanLease"),id,1L,Environment.TickCount64+15000,"YeManCC"));
  foreach(var stage in new[]{"normal","revoked","retry"}){
   using var port=FanPublicPowerScopePort.Create(host);
   var start=ReadTotals();
   var before=Field(state,"<Lease>k__BackingField");
   var atRead=0;
   var reads=probe.Reads;
   probe.OnRead=()=>{atRead=port.CurrentCalls;if(stage=="revoked")port.Revoke();};
   Exception? error;
   int imported;
   using((IDisposable)Call(backend,"BindImportedPowerForRequest",port,port.Purpose)!){
    imported=port.CurrentCalls;
    var body=JsonElement.Parse(stage switch {
     "normal"=>"""{"heartbeatOrigin":"native"}""",
     "revoked"=>"""{"heartbeatOrigin":"renderer"}""",
     _=>"{}"
    });
    error=Fail(()=>Call(engine,"HeartbeatFromHttp",id,body));
   }
   var after=Field(state,"<Lease>k__BackingField");
   var checksAfter=port.CurrentCalls-atRead;
   C(stage+" single queue borrow with live pre/post checks",atRead-imported==3&&checksAfter==1);
   var end=ReadTotals();
   C(stage+" isolated verification accounting",end.all-start.all==port.CurrentCalls &&
      end.verify-start.verify==port.CurrentCalls-imported && imported==1 &&
      end.rejected-start.rejected==(stage=="revoked"?1:0) && end.wall>start.wall &&
      end.wall-start.wall<=end.ms-start.ms+0.000001);
   C(stage+" live device checked once between permission checks",probe.Reads==reads+1&&atRead>imported&&checksAfter>0);
   C(stage+" lease outcome",stage=="revoked"?
     Code(error)=="FAN_PUBLIC_POWER_SUPERSEDED"&&ReferenceEquals(before,after):
     error==null&&after!=null&&!ReferenceEquals(before,after)&&P(after,"LeaseId")==id,Code(error));
   C(stage+" no false device fault",P(state,"State")=="Ready"&&P(state,"OpenCalled")=="True");
   C(stage+" grant returned",port.Disposals==1&&port.HandlesClosed);
   scenarios.Add(new{name=stage,imported,preRead=atRead-imported,postRead=checksAfter,total=port.CurrentCalls});
  }
 }finally{
  Set(engine,"realBackend",null);Set(backend,"activeCurveDuties",null);
  Prop(state,"OpenCalled",false);Prop(state,"OpenEventsCalled",false);Call(backend,"Dispose");
 }
 Call(engine,"WriteRuntimeDiagnostics");
 var samples=File.ReadLines(Path.Combine(logs,"yeman-fan-host-runtime.log"))
  .Select(line=>System.Text.Json.JsonElement.Parse(line))
  .Where(row=>row.GetProperty("eventName").GetString()=="host.runtime-sample").ToArray();
 C("baseline before imported requests",samples.Length==2&&samples[0].GetProperty("details").GetProperty("powerCurrentChecks").GetInt64()==0);
 var sample=samples.Last().GetProperty("details");
 C("heartbeat origins include rejected attempts and legacy requests",
   sample.GetProperty("heartbeatNativeRequests").GetInt64()==1 &&
   sample.GetProperty("heartbeatRendererRequests").GetInt64()==1 &&
   sample.GetProperty("heartbeatUnmarkedRequests").GetInt64()==1);
 var final=ReadTotals();
 C("runtime sample separates verification and import",sample.GetProperty("powerCurrentChecks").GetInt64()==final.all &&
   sample.GetProperty("heartbeatVerifyCurrentChecks").GetInt64()==final.verify &&
   sample.GetProperty("heartbeatVerifyCurrentUnconfirmed").GetInt64()==1 &&
   sample.GetProperty("heartbeatVerifyCurrentWallTotalMs").GetDouble()==final.wall);
 return Finish();
}
if(publicPowerOnly){
 FanPublicPowerStaCases.Run(host,Backend,Run,C,scenarios.Add,args.Length==4?args[3]:null);
 return Finish();
}
if(schedulerPressure){
 // This mode is exclusive: neither the old ownership substitutes nor the
 // default51 (including its other 15s cases) execute on this path.
 if(!executingTimeoutOnly){
  RunQueuedDeadline();
  RunSequentialJitter();
 }
 if(executingTimeout)RunExecutingTimeout();
 C("scheduler pressure loads no real hardware assembly",!AppDomain.CurrentDomain.GetAssemblies().Any(a=>a.GetName().Name is "HandheldCompanion" or "LibreHardwareMonitorLib" or "System.Management"));
 return Finish();
}
void RunQueuedDeadline(){
 var watch=Stopwatch.StartNew();var firstCheck=checks.Count;object? b=null;Dispatcher? dispatcher=null;Thread? ownerThread=null;Thread? caller=null;
 using var barrierEntered=new ManualResetEventSlim();using var release=new ManualResetEventSlim();using var queued=new ManualResetEventSlim();using var drained=new ManualResetEventSlim();
 DispatcherHookEventHandler? posted=null;DispatcherOperation? queuedOperation=null;
 Exception? response=null;string? failure=null;string? disposeFailure=null;
 int warmActions=0,warmThread=0,barrierActions=0,barrierThread=0,postedCount=0,expiredActions=0,expiredAtDeadline=-1,freshActions=0,timeoutDiagnostics=0;
 bool genuineSta=false,barrierWithoutOwner=false,pendingObserved=false,callerReturned=false,queueRetired=false,drainCompleted=false,freshSucceeded=false,callerJoined=true,staJoined=true,disposed=false;
 bool timeoutBefore=false,timeoutAtDeadline=true,timeoutAfter=true;int blockedBefore=0,blockedAtDeadline=-1,blockedAfter=-1;long epochBefore=0,epochAtDeadline=-1,epochAfter=-1;
 double callMs=0,releaseAtMs=0;string? queuedStatusAtDeadline=null,queuedStatusAfterDrain=null;object? responseDetails=null;
 try{
  b=Backend();var backend=b;
  Prop(backend,"Diagnostic",new Action<string,object?>((name,_)=>{if(name=="hc-operation.timeout")Interlocked.Increment(ref timeoutDiagnostics);}));
  Run(backend,()=>{warmActions++;warmThread=Environment.CurrentManagedThreadId;genuineSta=Thread.CurrentThread.GetApartmentState()==ApartmentState.STA&&Dispatcher.CurrentDispatcher.CheckAccess();},"pressure-queue-warmup");
  dispatcher=(Dispatcher)Field(backend,"staDispatcher")!;ownerThread=(Thread)Field(backend,"staThread")!;
  timeoutBefore=(bool)Field(backend,"operationTimedOut")!;blockedBefore=(int)Field(backend,"suspendWriteBlocked")!;epochBefore=(long)Field(backend,"suspendGateEpoch")!;
  // Direct WPF work holds the message pump. It never enters OnStaBounded and
  // never writes activeStaWorkItem, so this is genuine queued, unstarted work.
  _=dispatcher.BeginInvoke(DispatcherPriority.Send,new Action(()=>{Interlocked.Increment(ref barrierActions);barrierThread=Environment.CurrentManagedThreadId;barrierEntered.Set();release.Wait();}));
  if(!barrierEntered.Wait(2000))throw new TimeoutException("Direct dispatcher barrier did not enter");
  barrierWithoutOwner=Field(backend,"activeStaWorkItem")==null;
  posted=(_,eventArgs)=>{if(Thread.CurrentThread==caller){queuedOperation=eventArgs.Operation;Interlocked.Increment(ref postedCount);queued.Set();}};
  dispatcher.Hooks.OperationPosted+=posted;
  caller=new Thread(()=>{var timer=Stopwatch.StartNew();try{response=Fail(()=>Run(backend,()=>Interlocked.Increment(ref expiredActions),"pressure-queued-expired-action"));}finally{callMs=timer.Elapsed.TotalMilliseconds;}}){IsBackground=true,Name="FanStaAdmissionSelfTest.queued-caller"};
  caller.Start();
  if(!queued.Wait(2000))throw new TimeoutException("Original OnStaBounded did not post a dispatcher operation");
  pendingObserved=queuedOperation?.Status==DispatcherOperationStatus.Pending&&Field(backend,"activeStaWorkItem")!=null&&expiredActions==0;
  callerReturned=caller.Join(17500);
  if(!callerReturned)throw new TimeoutException("Original queued call did not return within its existing deadline allowance");
  expiredAtDeadline=Volatile.Read(ref expiredActions);queuedStatusAtDeadline=queuedOperation?.Status.ToString();
  responseDetails=response?.GetType().GetProperty("Details",F)?.GetValue(response);
  timeoutAtDeadline=(bool)Field(backend,"operationTimedOut")!;blockedAtDeadline=(int)Field(backend,"suspendWriteBlocked")!;epochAtDeadline=(long)Field(backend,"suspendGateEpoch")!;
  queueRetired=Field(backend,"activeStaWorkItem")==null;
  releaseAtMs=watch.Elapsed.TotalMilliseconds;release.Set();
  // Background priority proves the original Send-priority callback has either
  // run (old bug) or been cancelled/rejected; a short arbitrary sleep cannot.
  _=dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(drained.Set));
  drainCompleted=drained.Wait(2000);if(!drainCompleted)throw new TimeoutException("Dispatcher did not drain after releasing the barrier");
  queuedStatusAfterDrain=queuedOperation?.Status.ToString();
  var freshError=Fail(()=>Run(backend,()=>Interlocked.Increment(ref freshActions),"pressure-fresh-after-queue-expiry"));
  freshSucceeded=freshError==null&&freshActions==1&&Field(backend,"activeStaWorkItem")==null;
  timeoutAfter=(bool)Field(backend,"operationTimedOut")!;blockedAfter=(int)Field(backend,"suspendWriteBlocked")!;epochAfter=(long)Field(backend,"suspendGateEpoch")!;
 }catch(Exception ex){failure=ex.ToString();}
 finally{
  release.Set();
  if(caller is {IsAlive:true})callerJoined=caller.Join(2000);
  if(dispatcher!=null&&posted!=null)dispatcher.Hooks.OperationPosted-=posted;
  if(b!=null){try{Call(b,"Dispose");disposed=true;}catch(Exception ex){disposeFailure=ex.ToString();}}
  if(ownerThread is {IsAlive:true})staJoined=ownerThread.Join(2000);
 }
 bool FalseDetail(string name)=>responseDetails?.GetType().GetProperty(name,F)?.GetValue(responseDetails) is false;
 C("scheduler pressure warmup uses real message-pumped STA",failure==null&&genuineSta&&warmActions==1&&warmThread!=Environment.CurrentManagedThreadId);
 C("scheduler pressure barrier owns pump without fabricated backend work",barrierWithoutOwner&&barrierActions==1&&barrierThread==warmThread);
 C("scheduler pressure original request is pending in WPF queue",pendingObserved&&postedCount==1);
 C("scheduler pressure queued deadline returns unsubmitted busy",callerReturned&&Code(response)=="HC_OPERATION_BUSY"&&Status(response)==409&&FalseDetail("submitted")&&FalseDetail("hardwareFailureClaimed"),$"status={Status(response)} code={Code(response)} details={JsonSerializer.Serialize(responseDetails)}");
 C("scheduler pressure queued deadline keeps original15s budget",callerReturned&&callMs>=14000&&callMs<17500,$"elapsedMs={callMs:F3}");
 C("scheduler pressure queued expiry preserves timeout/write/epoch state",!timeoutBefore&&!timeoutAtDeadline&&!timeoutAfter&&blockedBefore==0&&blockedAtDeadline==blockedBefore&&blockedAfter==blockedBefore&&epochAtDeadline==epochBefore&&epochAfter==epochBefore&&timeoutDiagnostics==0,$"timeout={timeoutAtDeadline}/{timeoutAfter} blocked={blockedAtDeadline}/{blockedAfter} epoch={epochBefore}/{epochAtDeadline}/{epochAfter} timeoutDiagnostics={timeoutDiagnostics}");
 C("scheduler pressure expired queue ownership is retired",queueRetired);
 C("scheduler pressure released barrier never executes expired action",drainCompleted&&expiredAtDeadline==0&&expiredActions==0,$"atDeadline={expiredAtDeadline} afterDrain={expiredActions} queue={queuedStatusAtDeadline}/{queuedStatusAfterDrain}");
 C("scheduler pressure fresh action succeeds after queue expiry",freshSucceeded);
 C("scheduler pressure queued scenario releases all owned resources",failure==null&&disposeFailure==null&&disposed&&callerJoined&&staJoined&&caller?.IsAlive!=true&&ownerThread?.IsAlive!=true,failure??disposeFailure??"");
 scenarios.Add(new{name="queued-dispatcher-deadline",ok=checks.Skip(firstCheck).All(Passed),elapsedMs=watch.Elapsed.TotalMilliseconds,callMs,totalDeadlineMs=15000,callReturnLimitMs=17500,releaseAtMs,warmActions,barrierActions,postedCount,expiredAtDeadline,expiredActions,freshActions,warmThread,barrierThread,pendingObserved,queuedStatusAtDeadline,queuedStatusAfterDrain,response=new{status=Status(response),code=Code(response),details=responseDetails},before=new{operationTimedOut=timeoutBefore,suspendWriteBlocked=blockedBefore,suspendGateEpoch=epochBefore},atDeadline=new{operationTimedOut=timeoutAtDeadline,suspendWriteBlocked=blockedAtDeadline,suspendGateEpoch=epochAtDeadline},afterFresh=new{operationTimedOut=timeoutAfter,suspendWriteBlocked=blockedAfter,suspendGateEpoch=epochAfter},timeoutDiagnostics,callerJoined,staJoined,disposed,failure,disposeFailure});
}
void RunSequentialJitter(){
 var watch=Stopwatch.StartNew();var firstCheck=checks.Count;object? b=null;Thread? ownerThread=null;string? failure=null;string? disposeFailure=null;
 const int count=100;var executionCounts=new int[count];var order=new List<int>();var durationsMs=new List<double>();int attempts=0,jitterActions=0,actionThread=0,freshActions=0;bool sameSta=true,ownersRetired=true,gatesPreserved=true,freshSucceeded=false,disposed=false,staJoined=true;
 long epochBefore=0;int blockedBefore=0;bool timeoutBefore=false;
 try{
  b=Backend();var backend=b;
  Run(backend,()=>actionThread=Environment.CurrentManagedThreadId,"pressure-sequential-warmup");
  var dispatcher=(Dispatcher)Field(backend,"staDispatcher")!;ownerThread=(Thread)Field(backend,"staThread")!;
  epochBefore=(long)Field(backend,"suspendGateEpoch")!;blockedBefore=(int)Field(backend,"suspendWriteBlocked")!;timeoutBefore=(bool)Field(backend,"operationTimedOut")!;
  for(int i=0;i<count;i++){
   int current=i;var timer=Stopwatch.StartNew();attempts++;
   _=dispatcher.BeginInvoke(DispatcherPriority.Send,new Action(()=>{Interlocked.Increment(ref jitterActions);Thread.Sleep(current%4);}));
   Run(backend,()=>{executionCounts[current]++;order.Add(current);sameSta&=Environment.CurrentManagedThreadId==actionThread&&Thread.CurrentThread.GetApartmentState()==ApartmentState.STA;},"pressure-sequential-"+current);
   durationsMs.Add(timer.Elapsed.TotalMilliseconds);
   ownersRetired&=Field(backend,"activeStaWorkItem")==null;
   gatesPreserved&=(bool)Field(backend,"operationTimedOut")! == timeoutBefore&&(int)Field(backend,"suspendWriteBlocked")! == blockedBefore&&(long)Field(backend,"suspendGateEpoch")! == epochBefore;
  }
  freshSucceeded=Fail(()=>Run(backend,()=>freshActions++,"pressure-sequential-fresh"))==null&&freshActions==1&&Field(backend,"activeStaWorkItem")==null;
 }catch(Exception ex){failure=ex.ToString();}
 finally{
  if(b!=null){try{Call(b,"Dispose");disposed=true;}catch(Exception ex){disposeFailure=ex.ToString();}}
  if(ownerThread is {IsAlive:true})staJoined=ownerThread.Join(2000);
 }
 C("scheduler pressure sequential 100 executes each action once",failure==null&&attempts==count&&jitterActions==count&&executionCounts.All(n=>n==1),$"attempts={attempts} jitter={jitterActions} executed={executionCounts.Sum()}");
 C("scheduler pressure sequential 100 preserves order and STA identity",sameSta&&actionThread!=0&&order.SequenceEqual(Enumerable.Range(0,count)));
 C("scheduler pressure sequential 100 preserves gates and retires owners",gatesPreserved&&ownersRetired&&!timeoutBefore&&blockedBefore==0);
 C("scheduler pressure sequential 100 accepts following fresh action",freshSucceeded);
 C("scheduler pressure sequential scenario releases all owned resources",failure==null&&disposeFailure==null&&disposed&&staJoined&&ownerThread?.IsAlive!=true,failure??disposeFailure??"");
 scenarios.Add(new{name="sequential-jitter-100",ok=checks.Skip(firstCheck).All(Passed),elapsedMs=watch.Elapsed.TotalMilliseconds,requestedActions=count,attempts,jitterActions,executedActions=executionCounts.Sum(),freshActions,actionThread,executionCounts,order,durationsMs,jitterDelayMs="index % 4",perCallDeadlineMs=15000,ownersRetired,gatesPreserved,staJoined,disposed,failure,disposeFailure});
}
// The original default51 genuine executing-timeout case is shared here, not
// copied into another tester. Explicit opt-in adds it to the After pressure arm.
void RunExecutingTimeout(){
 var watch=Stopwatch.StartNew();var firstCheck=checks.Count;object? b=null;Thread? caller=null;Thread? ownerThread=null;
 using var entered=new ManualResetEventSlim();using var release=new ManualResetEventSlim();using var drained=new ManualResetEventSlim();
 Exception? response=null;Exception? secondResponse=null;string? failure=null;string? disposeFailure=null;
 int executingActions=0,secondWrites=0,forbiddenWrites=-1;double callMs=0;long epochBefore=0,epochAtTimeout=0;int blockedAtTimeout=0;bool timedOutFlag=false,admitted=false,returned=false,retired=false,freshSucceeded=false,disposed=false,callerJoined=true,staJoined=true,exactOwnerRetained=false;
 try{
  b=Backend();var backend=b;Run(backend,()=>{},"executing-timeout-warmup");ownerThread=(Thread)Field(backend,"staThread")!;
  epochBefore=(long)Field(backend,"suspendGateEpoch")!;
  caller=new Thread(()=>{var timer=Stopwatch.StartNew();try{response=Fail(()=>Run(backend,()=>{Interlocked.Increment(ref executingActions);entered.Set();release.Wait();},"real-timeout-fixture"));}finally{callMs=timer.Elapsed.TotalMilliseconds;}}){IsBackground=true,Name="FanStaAdmissionSelfTest.executing-caller"};
  caller.Start();admitted=entered.Wait(2000);
  if(!admitted)throw new TimeoutException("Original executing-timeout fixture did not enter");
  var exactOwner=Field(backend,"activeStaWorkItem");
  returned=caller.Join(17500);if(!returned)throw new TimeoutException("Original executing-timeout caller did not return");
  timedOutFlag=(bool)Field(backend,"operationTimedOut")!;blockedAtTimeout=(int)Field(backend,"suspendWriteBlocked")!;epochAtTimeout=(long)Field(backend,"suspendGateEpoch")!;
  secondResponse=Fail(()=>Run(backend,()=>secondWrites++,"forbidden-concurrent"));
  forbiddenWrites=secondWrites;
  exactOwnerRetained=exactOwner!=null&&ReferenceEquals(exactOwner,Field(backend,"activeStaWorkItem"));
  release.Set();
  var dispatcher=(Dispatcher)Field(backend,"staDispatcher")!;
  _=dispatcher.BeginInvoke(DispatcherPriority.Background,new Action(drained.Set));
  retired=drained.Wait(2000)&&Field(backend,"activeStaWorkItem")==null&&!(bool)Field(backend,"operationTimedOut")!;
  freshSucceeded=Fail(()=>Run(backend,()=>secondWrites++,"after-return"))==null&&secondWrites==1;
 }catch(Exception ex){failure=ex.ToString();}
 finally{
  release.Set();if(caller is {IsAlive:true})callerJoined=caller.Join(2000);
  if(b!=null){try{Call(b,"Dispose");disposed=true;}catch(Exception ex){disposeFailure=ex.ToString();}}
  if(ownerThread is {IsAlive:true})staJoined=ownerThread.Join(2000);
 }
 C("real timeout fixture entered",admitted&&executingActions==1);
 C("genuine15s call still classified timeout",returned&&Code(response)=="HC_OPERATION_TIMEOUT"&&Status(response)==504&&callMs>=14000&&callMs<17500&&timedOutFlag&&blockedAtTimeout==1&&epochAtTimeout==epochBefore+1,$"status={Status(response)} code={Code(response)} elapsedMs={callMs:F3} blocked={blockedAtTimeout} epoch={epochBefore}/{epochAtTimeout}");
 C("pending timed-out call cannot overlap cleanup",Code(secondResponse)=="HC_OPERATION_TIMEOUT"&&Status(secondResponse)==504&&exactOwnerRetained&&forbiddenWrites==0);
 C("actual return clears exact pending ownership",retired);
 C("next operation only after actual owner return",freshSucceeded&&failure==null&&disposeFailure==null&&disposed&&callerJoined&&staJoined&&caller?.IsAlive!=true&&ownerThread?.IsAlive!=true,failure??disposeFailure??"");
 scenarios.Add(new{name="executing-timeout-isolation",ok=checks.Skip(firstCheck).All(Passed),elapsedMs=watch.Elapsed.TotalMilliseconds,callMs,totalDeadlineMs=15000,executingActions,forbiddenWrites,secondWrites,status=Status(response),code=Code(response),secondStatus=Status(secondResponse),secondCode=Code(secondResponse),timedOutFlag,blockedAtTimeout,epochBefore,epochAtTimeout,exactOwnerRetained,retired,freshSucceeded,callerJoined,staJoined,disposed,failure,disposeFailure});
}
using(var entered=new ManualResetEventSlim())using(var release=new ManualResetEventSlim()){
 var b=Backend();int owner=0,reader=0,overlap=0,max=0;var errors=new List<Exception>();
 var first=Task.Run(()=>Fail(()=>Run(b,()=>{owner=Environment.CurrentManagedThreadId;Interlocked.Increment(ref overlap);entered.Set();release.Wait();Interlocked.Decrement(ref overlap);},"profile-replay-fixture")));
 C("replay occupies real message-pumped STA",entered.Wait(2000));
 var second=Task.Run(()=>Fail(()=>Run(b,()=>{reader=Environment.CurrentManagedThreadId;max=Math.Max(max,Volatile.Read(ref overlap));},"heartbeat-metadata-fixture")));
 Thread.Sleep(100);C("heartbeat waits for admitted replay instead of reporting timeout",!second.IsCompleted);release.Set();Task.WaitAll(first,second);
 C("admitted replay returns naturally",first.Result==null,Code(first.Result));C("heartbeat accepted after replay",second.Result==null,Code(second.Result));C("single STA owner and no overlapping actions",owner!=0&&reader==owner&&max==0);
 C("completed call already retired before next entry",Field(b,"activeStaWorkItem")==null);
 C("nested STA entry does not deadlock",Fail(()=>Run(b,()=>Run(b,()=>{},"nested"),"outer"))==null);
 Call(b,"Dispose");
}
foreach(var family in new[]{"HandheldCompanion.Devices.ClawA1M","HandheldCompanion.Devices.ClawA2VM","HandheldCompanion.Devices.MSI.ClawCG3EM","HandheldCompanion.Devices.ROGAlly","HandheldCompanion.Devices.GPDWin5"}){
 var opt=Options("--real-backend");var e=Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{opt,null},null)!;
 var b=Field(e,"realBackend")!;var s=Field(e,"state")!;var route=T("RealHcBackend").GetMethod("ResolveRouteForSelfTest",F)!.Invoke(null,new object[]{family})??throw new InvalidOperationException("Missing fixture route: "+family);
 Call(b,"InstallSelfTestRouteSessionForSelfTest",new SessionFixture(),route,true);Prop(s,"State","Ready");Prop(s,"PowerState","On");Prop(s,"HardwareCapable",true);Prop(s,"HardwareWriteAuthorizationGranted",true);Prop(s,"OpenCalled",true);Prop(s,"OpenEventsCalled",true);
 var id="fixture-exact-lease";var lease=Activator.CreateInstance(T("FanLease"),id,1L,Environment.TickCount64+15000,"YeManCC")!;Prop(s,"Lease",lease);
 using var started=new ManualResetEventSlim();using var done=new ManualResetEventSlim();
 var op=Task.Run(()=>Fail(()=>Run(b,()=>{started.Set();done.Wait();},"family-replay-fixture")));C(family+" owner admitted",started.Wait(2000));
 var hb=Task.Run(()=>Fail(()=>Call(e,"Heartbeat",id,0L)));Thread.Sleep(80);done.Set();Task.WaitAll(op,hb);
 C(family+" actual engine heartbeat not faulted by admitted HC call",hb.Result==null,Code(hb.Result));
 C(family+" no false fault/restore/Close",P(s,"State")=="Ready"&&P(s,"UnknownState")=="False"&&P(s,"OpenCalled")=="True");
 C(family+" exact lease retained",P(Field(s,"<Lease>k__BackingField")!,"LeaseId")==id);
 if(family=="HandheldCompanion.Devices.GPDWin5"){
  var delayed=new LeaseProbe();
  Call(b,"InstallSelfTestRouteSessionForSelfTest",delayed,route,true);
  Set(b,"activeCurveDuties",new double[11]);
  var deadline=Environment.TickCount64+500;
  delayed.Deadline=deadline;
  var shortLease=Activator.CreateInstance(T("FanLease"),id,1L,deadline,"YeManCC")!;
  Prop(s,"Lease",shortLease);
  var late=Fail(()=>Call(e,"Heartbeat",id,0L));
  C("Win5 live probe crosses lease expiry",delayed.Entered>0&&delayed.Entered<deadline&&delayed.Returned>=deadline);
  C("Win5 late readiness cannot revive expired lease",Code(late)=="LEASE_INVALID"&&Status(late)==409,Code(late));
  var retained=Field(s,"<Lease>k__BackingField");
  C("Win5 late heartbeat never extends expiry",retained==null||P(retained,"ExpiresAtMonoMs")==deadline.ToString());
  Set(b,"activeCurveDuties",null);
 }
 Set(e,"realBackend",null);Prop(s,"HardwareWritesEnabled",false);Prop(s,"HardwareWritesObserved",false);Prop(s,"OpenCalled",false);Prop(s,"OpenEventsCalled",false);Call(e,"Dispose");Call(b,"Dispose");
}
{
 var b=Backend();Call(b,"MarkOperationTimedOutForSelfTest");int writes=0;var x=Fail(()=>Run(b,()=>writes++,"must-not-enter"));C("actual timed-out owner remains504 and forbids a second write",Code(x)=="HC_OPERATION_TIMEOUT"&&Status(x)==504&&writes==0);Call(b,"Dispose");
}
RunExecutingTimeout();
// Admission-budget exhaustion is an unsubmitted request, not evidence of a
// vendor failure. The busy slot below is an explicit ownership fixture: no HC.
{
 var opt=Options("--real-backend");var e=Activator.CreateInstance(T("FanHostEngine"),F,null,new object?[]{opt,null},null)!;
 var b=Field(e,"realBackend")!;var s=Field(e,"state")!;var route=T("RealHcBackend").GetMethod("ResolveRouteForSelfTest",F)!.Invoke(null,new object[]{"HandheldCompanion.Devices.MSI.ClawCG3EM"})!;
 Call(b,"InstallSelfTestRouteSessionForSelfTest",new SessionFixture(),route,true);Prop(s,"State","Ready");Prop(s,"PowerState","On");Prop(s,"HardwareCapable",true);Prop(s,"HardwareWriteAuthorizationGranted",true);Prop(s,"OpenCalled",true);Prop(s,"OpenEventsCalled",true);
 var id="busy-budget-fixture";var lease=Activator.CreateInstance(T("FanLease"),id,1L,Environment.TickCount64+30000,"YeManCC")!;Prop(s,"Lease",lease);
 Run(b,()=>{},"warm-before-busy-fixture");var busyOwner=new object();Set(b,"activeStaWorkItem",busyOwner);var beforeExpiry=P(lease,"ExpiresAtMonoMs");
 var started=Stopwatch.StartNew();var x=Fail(()=>Call(e,"Heartbeat",id,0L));
 C("unsubmitted busy heartbeat is409 distinct from hardware timeout",Code(x)=="HC_OPERATION_BUSY"&&Status(x)==409,Code(x));
 C("admission waiting remains bounded within15s",started.ElapsedMilliseconds>=14000&&started.ElapsedMilliseconds<17500);
 C("busy cannot retire current owner or mark it timed out",ReferenceEquals(Field(b,"activeStaWorkItem"),busyOwner)&&!(bool)Field(b,"operationTimedOut")!);
 C("busy heartbeat neither restores nor faults actual engine",P(s,"State")=="Ready"&&P(s,"UnknownState")=="False"&&P(s,"OpenCalled")=="True");
 C("busy rejection does not claim a renewed lease",P(Field(s,"<Lease>k__BackingField")!,"ExpiresAtMonoMs")==beforeExpiry);
 Set(b,"activeStaWorkItem",null);C("following heartbeat remains actionable",Fail(()=>Call(e,"Heartbeat",id,0L))==null);
 var duties=Array.CreateInstance(b.GetType().GetField("activeCurveDuties",F)!.FieldType.GetElementType()!,101);Set(b,"activeCurveDuties",duties);
 C("current MSI mode revision arms replay",Call(b,"NotifyMsiFirmwareModeChanged",1L) is true);
 C("ordinary duplicate pending revision stays read-only",Call(b,"NotifyMsiFirmwareModeChanged",1L) is false);
 if(b.GetType().GetField("msiFirmwareModeDeferredRevision",F)!=null)Set(b,"msiFirmwareModeDeferredRevision",1L);
 C("explicitly deferred same revision can rearm after unsubmitted busy",Call(b,"NotifyMsiFirmwareModeChanged",1L) is true);
 Set(b,"msiFirmwareModeSettledRevision",1L);C("settled revision cannot duplicate write",Call(b,"NotifyMsiFirmwareModeChanged",1L) is false);
 C("new revision retained",Call(b,"NotifyMsiFirmwareModeChanged",2L) is true);
 C("older revision cannot rearm latest one",Call(b,"NotifyMsiFirmwareModeChanged",1L) is false);
 Set(b,"activeCurveDuties",null);Set(e,"realBackend",null);Prop(s,"HardwareWritesEnabled",false);Prop(s,"HardwareWritesObserved",false);Prop(s,"OpenCalled",false);Prop(s,"OpenEventsCalled",false);Call(e,"Dispose");Call(b,"Dispose");
}
{
 var b=Backend();Run(b,()=>{},"dispose-warmup");Set(b,"activeStaWorkItem",new object());
 var waiting=Task.Run(()=>Fail(()=>Run(b,()=>{},"must-not-enter-after-dispose")));Thread.Sleep(60);var timer=Stopwatch.StartNew();Call(b,"Dispose");waiting.Wait();
 C("disposing dispatcher wakes waiting admission without a late action",waiting.Result is ObjectDisposedException&&timer.ElapsedMilliseconds<1500);Set(b,"activeStaWorkItem",null);
}
// Real admission-budget boundary: owner retirement wins just before the
// deadline, but acquiring its monitor completes after the deadline. This
// fixture must never start a stale/unsubmitted HC operation.
{
 var b=Backend();Run(b,()=>{},"deadline-warmup");var ownerGate=Field(b,"staGate")!;Set(b,"activeStaWorkItem",new object());
 int lateActions=0;using var entered=new ManualResetEventSlim();var elapsed=Stopwatch.StartNew();
 var waiting=Task.Run(()=>{entered.Set();return Fail(()=>Run(b,()=>Interlocked.Increment(ref lateActions),"expired-admission"));});entered.Wait();
 while(elapsed.ElapsedMilliseconds<14850)Thread.Sleep(20);
 lock(ownerGate){Set(b,"activeStaWorkItem",null);Monitor.PulseAll(ownerGate);Thread.Sleep(350);}
 waiting.Wait();
 C("expired admission never executes a late action",lateActions==0);
 C("expired admission returns unsubmitted busy",Code(waiting.Result)=="HC_OPERATION_BUSY"&&Status(waiting.Result)==409);
 C("expired waiter cannot fabricate a timed-out owner",!(bool)Field(b,"operationTimedOut")!);
 C("deadline response remains bounded",elapsed.ElapsedMilliseconds<17000);
 C("current request after expired admission remains usable",Fail(()=>Run(b,()=>{},"current-after-expired"))==null);Call(b,"Dispose");
}
return Finish();
static class PeakWorker {
 [System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
class GrantProbe {
 public Action? OnRead;
 public int Reads;
 public bool IsOpen {get{Reads++;OnRead?.Invoke();return true;}}
}
class LeaseProbe {
 public long Deadline,Entered,Returned;
 public bool IsOpen {get{
  if(Deadline!=0&&Entered==0){
   Entered=Environment.TickCount64;
   while(Environment.TickCount64<Deadline)Thread.Sleep(5);
   Returned=Environment.TickCount64;
  }
  return true;
 }}
}
class SessionFixture {public bool IsOpen {get;set;}=true;public bool IsSupported {get;set;}=true;public bool UseOpenLib {get;set;}=true;public void SetFanControl(bool on){}public void Close(){IsOpen=false;}}
