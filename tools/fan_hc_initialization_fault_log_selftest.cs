using System.IO;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
internal static class Checks {
 const BindingFlags F=BindingFlags.Static|BindingFlags.Public|BindingFlags.NonPublic;
 static readonly List<object> rows=[];static readonly List<string> errors=[];
 static void Check(string name,Action work){try{work();rows.Add(new{name,ok=true});}catch(Exception error){rows.Add(new{name,ok=false,error=error.Message});errors.Add(name+": "+error.Message);}}
 static void Require(bool condition,string message){if(!condition)throw new InvalidOperationException(message);}
 static Exception Failure()=>new TargetInvocationException(new TypeInitializationException("HandheldCompanion.Managers.ManagerFactory",new ArgumentException("inert-secret-message-must-not-be-logged")));
 public static int Main(string[] args){try{
  var dll=Path.GetFullPath(args[0]);var resolver=new AssemblyDependencyResolver(dll);AssemblyLoadContext.Default.Resolving+=(_,name)=>resolver.ResolveAssemblyToPath(name) is { } p?AssemblyLoadContext.Default.LoadFromAssemblyPath(p):null;
  var host=AssemblyLoadContext.Default.LoadFromAssemblyPath(dll);var method=host.GetType("YeManFanHost.RealHcBackend",true)!.GetMethod("RunHcInitializationStage",F)!;
  void Invoke(string stage,Action action,Action<string,object?>? log){try{method.Invoke(null,[stage,action,log]);}catch(TargetInvocationException error)when(error.InnerException is not null){throw error.InnerException;}}
  foreach(var stage in new[]{"validation","assembly.load","assembly.configure","motherboard.collect","device.type","device.get-current","device.construct","device.initialize","device.identity"})Check(stage+": nested failure retains exact original exception and typed evidence",()=>{
   var original=Failure();var events=new List<(string Name,object? Value)>();Exception? caught=null;
   try{Invoke(stage,()=>throw original,(name,value)=>events.Add((name,value)));}catch(Exception error){caught=error;}
   Require(ReferenceEquals(original,caught),"original exception replaced");Require(events.Count==1&&events[0].Name=="hc.initialization.failure","missing/duplicated failure event");
   var json=JsonSerializer.Serialize(events[0].Value);using var doc=JsonDocument.Parse(json);var root=doc.RootElement;Require(root.GetProperty("stage").GetString()==stage&&root.GetProperty("phase").GetString()==stage,"stage missing");var chain=root.GetProperty("exceptionChain");Require(chain.GetArrayLength()==3,"nested root lost");Require(chain[1].GetProperty("typeInitializationType").GetString()=="HandheldCompanion.Managers.ManagerFactory","static type missing");Require(chain[2].GetProperty("exceptionType").GetString()==typeof(ArgumentException).FullName,"root exception missing");Require(chain[2].GetProperty("hResultHex").GetString()=="0x80070057","root HRESULT missing");Require(!json.Contains("inert-secret-message"),"exception message leaked");
  });
  Check("successful stage runs exactly once and writes no failure event",()=>{var calls=0;var events=0;Invoke("device.initialize",()=>calls++,(_,_)=>events++);Require(calls==1&&events==0,"success altered");});
  Check("logger failure cannot replace the initialization failure",()=>{var original=Failure();Exception? caught=null;try{Invoke("device.initialize",()=>throw original,(_,_)=>throw new InvalidOperationException("inert logger failure"));}catch(Exception error){caught=error;}Require(ReferenceEquals(original,caught),"logger exception took ownership");});
  Check("absent logger preserves the original failure",()=>{var original=Failure();Exception? caught=null;try{Invoke("device.get-current",()=>throw original,null);}catch(Exception error){caught=error;}Require(ReferenceEquals(original,caught),"null log changed exception");});
  var aclFailure=method.DeclaringType!.GetMethod("FormalSessionAclFailure",F)!;
  foreach(var reason in new[]{"token-not-visible","directory-not-private","file-not-private","inert-unlisted-reason"})Check("formal session ACL log: "+reason,()=>{
   var original=(Exception)aclFailure.Invoke(null,[reason])!;
   original.Data["private-path"]="inert-private-path";
   var dir=Path.Combine(Path.GetDirectoryName(args[1])!,"acl-fault-"+Guid.NewGuid().ToString("N"));
   Directory.CreateDirectory(dir);
   var logType=host.GetType("YeManFanHost.HostDiagnosticLog",true)!;
   var log=Activator.CreateInstance(logType,BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,[dir,0],null)!;
   var write=logType.GetMethod("Write",BindingFlags.Public|BindingFlags.Instance)!;
   Exception? caught=null;
   try{Invoke("validation",()=>throw original,(name,value)=>write.Invoke(log,[name,value]));}catch(Exception error){caught=error;}
   Require(caught is not null&&ReferenceEquals(original,caught)&&caught.GetType()==typeof(InvalidOperationException)&&caught.HResult==unchecked((int)0x80131509),"original ACL failure changed");
   var records=File.ReadAllLines(Path.Combine(dir,"fan-host-fault.log"));
   Require(records.Length==1,"expected exactly one default fault record");
   using var doc=JsonDocument.Parse(records[0]);
   var details=doc.RootElement.GetProperty("details");
   Require(details.GetProperty("stage").GetString()=="validation","validation stage changed");
   var hasReason=details.TryGetProperty("formalSessionAclFailure",out var actualReason);
   Require(reason=="inert-unlisted-reason"?!hasReason:hasReason&&actualReason.GetString()==reason,"wrong ACL reason on disk");
   Require(!records[0].Contains("inert-private-path")&&!records[0].Contains("inert-unlisted-reason"),"unlisted exception data leaked");
   Require(!File.Exists(Path.Combine(dir,"yeman-fan-host-runtime.log")),"ACL fault enabled detailed logging");
  });
  Check("real thrown target includes its software stack",()=>{object? value=null;try{Invoke("device.initialize",()=>ThrowRoot(),(_,v)=>value=v);}catch(ArgumentException){}using var doc=JsonDocument.Parse(JsonSerializer.Serialize(value));var root=doc.RootElement.GetProperty("exceptionChain")[0];Require(root.GetProperty("targetSite").GetString()?.Contains(nameof(ThrowRoot))==true,"target method lost");Require(root.GetProperty("stackTrace").GetString()?.Contains(nameof(ThrowRoot))==true,"software stack missing");});
  Check("failed static constructor is not re-executed by same-process retries",()=>{for(int i=0;i<2;i++){bool failed=false;try{Poisoned.Touch();}catch(TypeInitializationException){failed=true;}Require(failed,"cached type failure disappeared");}Require(StaticCounter.Calls==1,"static constructor was unexpectedly re-run");});
  bool? deployedHasStageHook=null;if(args.Length>2)Check("deployed identity is inspected as PE metadata without running it",()=>{using var stream=File.OpenRead(args[2]);using var pe=new PEReader(stream);var metadata=pe.GetMetadataReader();deployedHasStageHook=metadata.TypeDefinitions.Select(h=>metadata.GetTypeDefinition(h)).Where(t=>metadata.GetString(t.Name)=="RealHcBackend").SelectMany(t=>t.GetMethods()).Any(h=>metadata.GetString(metadata.GetMethodDefinition(h).Name)=="RunHcInitializationStage");Require(metadata.TypeDefinitions.Select(h=>metadata.GetTypeDefinition(h)).Count(t=>metadata.GetString(t.Name)=="RealHcBackend")==1,"deployed metadata target is missing or ambiguous");});
  foreach(var mode in new[]{"off","on","unreadable"})Check("initialization failure persists with detailed logging "+mode,()=>{
   var dir=System.IO.Path.Combine(System.IO.Path.GetDirectoryName(args[1])!,"ledger-"+mode+"-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);var logType=host.GetType("YeManFanHost.HostDiagnosticLog",true)!;var log=Activator.CreateInstance(logType,BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,[dir,0],null)!;var write=logType.GetMethod("Write",BindingFlags.Public|BindingFlags.Instance)!;var flag=System.IO.Path.Combine(dir,"fan-logging-enabled.flag");FileStream? held=null;
   if(mode=="on")File.WriteAllText(flag,"enabled");else if(mode=="unreadable"){held=new FileStream(flag,FileMode.Create,FileAccess.ReadWrite,FileShare.None);held.Write("enabled"u8);held.Flush();}
   var original=Failure();try{try{Invoke("device.get-current",()=>throw original,(name,value)=>write.Invoke(log,[name,value]));}catch(Exception error){Require(ReferenceEquals(error,original),"logger changed failure");}}
   finally{held?.Dispose();}
   var fault=System.IO.Path.Combine(dir,"fan-host-fault.log");Require(File.Exists(fault),"initialization failure lost from default fault ledger");var records=File.ReadAllLines(fault);Require(records.Length==1,"duplicate failure rows");using var doc=JsonDocument.Parse(records[0]);Require(doc.RootElement.GetProperty("eventName").GetString()=="hc.initialization.failure","wrong event");Require(doc.RootElement.GetProperty("details").GetProperty("stage").GetString()=="device.get-current","stage missing on disk");Require(!records[0].Contains("inert-secret-message"),"secret message logged");var runtime=System.IO.Path.Combine(dir,"yeman-fan-host-runtime.log");Require(mode=="on"?File.Exists(runtime)&&File.ReadAllLines(runtime).Length==1:!File.Exists(runtime),"detailed runtime gate changed");
  });
  Check("success and ordinary detail remain quiet while logging is off",()=>{var dir=System.IO.Path.Combine(System.IO.Path.GetDirectoryName(args[1])!,"quiet-"+Guid.NewGuid().ToString("N"));var logType=host.GetType("YeManFanHost.HostDiagnosticLog",true)!;var log=Activator.CreateInstance(logType,BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance,null,[dir,0],null)!;var write=logType.GetMethod("Write",BindingFlags.Public|BindingFlags.Instance)!;Invoke("device.initialize",()=>{},(name,value)=>write.Invoke(log,[name,value]));write.Invoke(log,["hc-operation.begin",new{operation="inert"}]);Require(Directory.GetFiles(dir,"*.log").Length==0,"success enabled log work");});
  Check("no HC assembly or device initialized",()=>Require(!AppDomain.CurrentDomain.GetAssemblies().Any(a=>a.GetName().Name=="HandheldCompanion"),"HC loaded"));
  var result=new{ok=errors.Count==0,checks=rows.Count,failures=errors,results=rows,deployedHasStageHook,scope="actual new diagnostic wrapper only; delegates throw inert nested exceptions, no Host Main/listener/HC/device execution"};var text=JsonSerializer.Serialize(result);File.WriteAllText(args[1],text);Console.WriteLine(text);return errors.Count==0?0:1;
 }catch(Exception error){Console.Error.WriteLine(error);return 2;}}
 static void ThrowRoot()=>throw new ArgumentException("inert secret value not for diagnostic output");
}
internal static class StaticCounter{public static int Calls;}
internal static class Poisoned{static Poisoned(){StaticCounter.Calls++;throw new ArgumentException("inert static failure");}public static void Touch(){}}
