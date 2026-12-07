using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using YeMan.Setup;

internal static class InstallerFileLockTest {
 static void Check(bool ok,string name) {if(!ok)throw new Exception(name);Console.WriteLine("PASS: "+name);}
 static string Put(string dir,string name,string value) {
  Directory.CreateDirectory(dir);string path=Path.Combine(dir,name);File.WriteAllText(path,value);return path;
 }
 static FileStream Open(string path,FileShare share) {return File.Open(path,FileMode.Open,FileAccess.Read,share);}
 static void AfterStaging(string path,Action action) {
  var clock=Stopwatch.StartNew();while(!File.Exists(path)&&clock.ElapsedMilliseconds<2500)Thread.Sleep(10);
  if(!File.Exists(path))throw new IOException("expected staged file before lock release");
  Thread.Sleep(150);action();
 }
 static void WithWorker(Action foreground,Action background) {
  Exception workerFailure=null;
  var worker=new Thread(()=>{try{background();}catch(Exception e){workerFailure=e;}}){IsBackground=true};
  worker.Start();try{foreground();}finally{if(!worker.Join(3500))throw new IOException("fixture worker timed out");}
  if(workerFailure!=null)throw workerFailure;
 }
 static void TestPublish(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string target=Put(install,"core.bin","old"), source=Put(dir,"source.bin","new");
  var tx=new FileTransaction(backup,dir);string staged=FileTransaction.StagingPath(target,dir);
  var clock=Stopwatch.StartNew();
  using(var hold=Open(target,FileShare.Read)) {
   WithWorker(()=>tx.Put(source,target),()=>AfterStaging(staged,hold.Dispose));
  }
  Check(clock.ElapsedMilliseconds>=140&&clock.ElapsedMilliseconds<3200&&File.ReadAllText(target)=="new"&&!File.Exists(staged),"transient real delete-sharing lock retries atomic replacement");
  Check(Directory.GetFiles(Path.Combine(backup,"file-journal.d"),"*.json").Length==1,"forward retry records exactly one durable preimage");
  tx.VerifyApplied();tx.Rollback();Check(File.ReadAllText(target)=="old","successful retry still rolls back byte-for-byte");
 }
 static void TestConcurrentWriter(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string target=Put(install,"core.bin","old"), source=Put(dir,"source.bin","new");
  var tx=new FileTransaction(backup,dir);string staged=FileTransaction.StagingPath(target,dir);
  bool refused=false;
  using(var hold=Open(target,FileShare.ReadWrite)) {
   WithWorker(()=>{try{tx.Put(source,target);}catch(IOException e){refused=e.Message.Contains("写入前检测到");}},()=>AfterStaging(staged,()=>{
    using(var writer=new FileStream(target,FileMode.Truncate,FileAccess.Write,FileShare.ReadWrite)) {
     byte[] bytes=Encoding.UTF8.GetBytes("external owner");writer.Write(bytes,0,bytes.Length);writer.Flush(true);
    }
    hold.Dispose();
   }));
  }
  Check(refused&&File.ReadAllText(target)=="external owner"&&!File.Exists(staged),"forward retry rechecks preimage and never overwrites a competing writer");
  refused=false;try{tx.Rollback();}catch(IOException){refused=true;}
  Check(refused&&File.ReadAllText(target)=="external owner","rollback preserves bytes owned by a competing writer");
 }
 static void TestRollback(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string source=Put(dir,"source.bin","new"), target=Put(install,"core.bin","old");
  var tx=new FileTransaction(backup,dir);tx.Put(source,target);
  using(var hold=Open(target,FileShare.None))WithWorker(tx.Rollback,()=>{Thread.Sleep(200);hold.Dispose();});
  Check(File.ReadAllText(target)=="old","rollback automatically recovers a transient exclusive read lock");
 }
 static void TestRemove(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string target=Put(install,"obsolete.bin","old");var tx=new FileTransaction(backup,dir);
  string intent=Path.Combine(backup,"file-journal.d","000000.json");
  using(var hold=Open(target,FileShare.Read))WithWorker(()=>tx.Remove(target),()=>AfterStaging(intent,hold.Dispose));
  Check(!File.Exists(target)&&File.Exists(intent),"transient lock retries a journaled removal without discarding its preimage");
  tx.VerifyApplied();tx.Rollback();Check(File.ReadAllText(target)=="old","journaled removal remains reversible after retry");
 }
 static void TestPreimageLock(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string target=Put(install,"obsolete.bin","original bytes");var tx=new FileTransaction(backup,dir);
  using(var hold=Open(target,FileShare.None))WithWorker(()=>tx.Remove(target),()=>{Thread.Sleep(200);hold.Dispose();});
  Check(!File.Exists(target)&&Directory.GetFiles(backup,"*.bak").Length==1,"transient exclusive lock before removal retries durable preimage capture");
  tx.VerifyApplied();FileTransaction.Recover(backup);
  Check(File.ReadAllText(target)=="original bytes","recovery replays the preimage captured after an exclusive lock");
 }
 static void TestPersistentPreimageLock(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string old=new string('x',200000),target=Put(install,"obsolete.bin",old);var tx=new FileTransaction(backup,dir);
  bool refused=false;var clock=Stopwatch.StartNew();
  using(var hold=Open(target,FileShare.Read)) {
   hold.Lock(130000,20);
   try{tx.Remove(target);}catch(IOException e){refused=(e.HResult&0xffff)==33;}
   finally{hold.Unlock(130000,20);}
  }
  Check(refused&&clock.ElapsedMilliseconds<3500&&File.ReadAllText(target)==old&&Directory.GetFiles(backup,"*.bak").Length==0&&Directory.GetFiles(Path.Combine(backup,"file-journal.d"),"*.json").Length==0,"persistent byte-range lock leaves no partial backup, intent, or target change");
  tx.Remove(target);tx.VerifyApplied();FileTransaction.Recover(backup);
  Check(File.ReadAllText(target)==old,"same transaction can capture and recover the original after the lock releases");
 }
 static void TestStagingChange(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string target=Put(install,"core.bin","old"), source=Put(dir,"source.bin","new");
  var tx=new FileTransaction(backup,dir);string staged=FileTransaction.StagingPath(target,dir);
  bool refused=false;
  using(var hold=Open(target,FileShare.Read)) {
   WithWorker(()=>{try{tx.Put(source,target);}catch(IOException e){refused=e.Message.Contains("暂存内容已改变");}},()=>AfterStaging(staged,()=>{
    File.WriteAllText(staged,"corrupt staged bytes");hold.Dispose();
   }));
  }
  Check(refused&&File.ReadAllText(target)=="old","forward retry refuses changed staging before publishing any bytes");
  tx.Rollback();
 }
 static void TestRecoveryStorm(string dir) {
  string install=Path.Combine(dir,"install"), backup=Path.Combine(dir,"backup");
  string source=Put(dir,"source.bin","new"), free=Put(install,"free.bin","old free");
  var tx=new FileTransaction(backup,dir);tx.Put(source,free);
  var locked=new List<string>();var handles=new List<FileStream>();
  for(int i=0;i<16;i++){string path=Put(install,"locked-"+i+".bin","old "+i);tx.Put(source,path);locked.Add(path);}
  var clock=Stopwatch.StartNew();
  bool refused=false;
  try{
   foreach(string path in locked)handles.Add(Open(path,FileShare.None));
   clock.Restart();try{FileTransaction.Recover(backup);}catch(IOException){refused=true;}clock.Stop();
   Check(refused&&clock.ElapsedMilliseconds<4200&&File.ReadAllText(free)=="old free","16 persistent locks share one wait budget and do not block an independent restore");
   var receipt=Json.Read<Dictionary<string,object>>(File.ReadAllText(Path.Combine(backup,"rollback.json")));
   var errors=(System.Collections.ArrayList)receipt["Errors"];
   Check(!(bool)receipt["Complete"]&&errors.Count==locked.Count,"persistent rollback reports every unresolved file once");
  }finally{foreach(var handle in handles)handle.Dispose();}
  FileTransaction.Recover(backup);
  for(int i=0;i<locked.Count;i++)if(File.ReadAllText(locked[i])!="old "+i)throw new IOException("explicit retry lost old file bytes");
  Check(File.ReadAllText(free)=="old free","unlock and replay restore all files without advancing another generation");
 }
 static int Main(string[] args) {
  try {
   AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
   AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
   if(args.Length!=1||Directory.Exists(args[0])||File.Exists(args[0]))return 2;
   string root=Path.GetFullPath(args[0]);
   TestPublish(Path.Combine(root,"publish"));TestConcurrentWriter(Path.Combine(root,"concurrent"));
   TestRollback(Path.Combine(root,"rollback"));TestRemove(Path.Combine(root,"remove"));
   TestPreimageLock(Path.Combine(root,"preimage"));TestPersistentPreimageLock(Path.Combine(root,"preimage-persistent"));TestStagingChange(Path.Combine(root,"staging"));TestRecoveryStorm(Path.Combine(root,"storm"));return 0;
  }catch(Exception e){Console.Error.WriteLine(e);return 1;}
 }
}
