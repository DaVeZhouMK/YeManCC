using System;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;

namespace YeMan.Setup {
 internal static class EarlyStart {
  const string Root=@"C:\EarlyStart";
  const string Image=Root+@"\EarlyStart.exe";
  const string Library=Root+@"\Cassia.dll";

  // A failed query must never be treated as permission to register a service.
  static bool Registered(){
   using(var query=new ManagementObjectSearcher("SELECT PathName,StartMode FROM Win32_Service WHERE Name='EarlyStartService'"))
   {
   query.Options.Timeout=TimeSpan.FromSeconds(5);
   using(var rows=query.Get()){
    foreach(ManagementObject row in rows)using(row){
     var path=Convert.ToString(row["PathName"]).Trim();
     if(!String.Equals(path,Image,StringComparison.OrdinalIgnoreCase)&&
        !String.Equals(path,"\""+Image+"\"",StringComparison.OrdinalIgnoreCase))
      throw new IOException("已保留其他路径的同名服务。");
     if(Convert.ToString(row["StartMode"])!="Auto")throw new IOException("已保留现有服务启动类型，请检查自动启动设置。");
     return true;
    }
    return false;
   }
   }
  }
  static Stream Resource(string path){
   var data=Assembly.GetExecutingAssembly().GetManifestResourceStream("early."+Path.GetFileName(path));
   if(data==null||data.Length==0)throw new IOException("缺少组件资源。");
   return data;
  }
  static bool Matches(string path){
   SafeFiles.NoLinks(path);
   if(!File.Exists(path))return false;
   using(var data=Resource(path)){
    if(new FileInfo(path).Length!=data.Length||SafeFiles.Hash(path)!=SafeFiles.Hash(data))
     throw new IOException("文件与安装包不一致，已保留原文件："+Path.GetFileName(path));
   }
   return true;
  }
  public static bool Ready(){
   return Registered()&&Matches(Image)&&Matches(Library);
  }
  static void EnsureDirectory(){
   SafeFiles.NoLinks(Root);
   if(!Directory.Exists(Root)){
    var acl=WorkSecurity.Acl();
    acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid,null),
     FileSystemRights.ReadAndExecute,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
     PropagationFlags.None,AccessControlType.Allow));
    Directory.CreateDirectory(Root,acl);
   }
   WorkSecurity.AssertDirectory(Root);
  }
  static void Supply(string path){
   var temp=Path.Combine(Root,Guid.NewGuid().ToString("N")+".tmp");
   bool created=false;
   try{
    using(var data=Resource(path))
    using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
     created=true;data.CopyTo(output);output.Flush(true);
    }
    using(var data=Resource(path))
     if(SafeFiles.Hash(temp)!=SafeFiles.Hash(data))throw new IOException("复制校验失败："+Path.GetFileName(path));
    File.Move(temp,path);
    created=false;
   }finally{if(created)File.Delete(temp);}
  }
  // Equivalent to cd /d C:\EarlyStart followed by the supplied 32-bit InstallUtil command.
  internal static ProcessStartInfo Command(){
   var utility=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),@"Microsoft.NET\Framework\v4.0.30319\InstallUtil.exe");
   return new ProcessStartInfo(utility,"\".\\EarlyStart.exe\""){
    WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true
   };
  }
  static void Register(ProcessStartInfo command){
   if(!File.Exists(command.FileName))throw new IOException("缺少 .NET Framework InstallUtil.exe。");
   using(var proc=Process.Start(command)){
    if(proc==null||!proc.WaitForExit(30000))throw new IOException("服务注册尚未确认，请稍后检查。");
    if(proc.ExitCode!=0)throw new IOException("服务注册返回 "+proc.ExitCode);
   }
  }
  public static string Prepare(){
   return PrepareCore(Registered,Matches,EnsureDirectory,Supply,WorkSecurity.AssertFile,Register);
  }
  static void CheckLocation(Action check,string path,string missing){
   try{check();}
   catch(Exception error){
    if(!(error is IOException || error is UnauthorizedAccessException || error is System.Security.SecurityException))throw;
    throw new IOException(missing+"无法确认 "+path+" 的路径或权限安全，请由管理员检查。",error);
   }
  }
  internal static string PrepareCore(Func<bool> registered,Func<string,bool> matches,Action ensureDirectory,
                                     Action<string> copy,Action<string> checkFile,Action<ProcessStartInfo> register){
   bool installed=registered();
   // Check both existing files before changing either. Never replace a foreign version.
   bool image=matches(Image),library=matches(Library);
   if(installed&&image&&library)return "已安装";
   string missing=image&&library?"":"缺少 "+(!image&&!library?"EarlyStart.exe 和 Cassia.dll":!image?"EarlyStart.exe":"Cassia.dll")+"。";
   CheckLocation(ensureDirectory,Root,missing);
   if(image)CheckLocation(()=>checkFile(Image),Image,missing);
   if(library)CheckLocation(()=>checkFile(Library),Library,missing);
   if(!library)copy(Library);
   if(!image)copy(Image);
   CheckLocation(()=>checkFile(Library),Library,"");
   CheckLocation(()=>checkFile(Image),Image,"");
   if(!matches(Library)||!matches(Image))throw new IOException("复制后未确认组件文件。");
   bool present=registered();
   if(installed&&!present)throw new IOException("服务状态已变化，请重新检查。");
   if(!present){
    // The service query can take seconds. Recheck both inputs before InstallUtil.
    if(!matches(Library)||!matches(Image))throw new IOException("注册前组件文件已变化。");
    register(Command());
   }
   if(!registered()||!matches(Image)||!matches(Library))throw new IOException("未确认服务注册、自动启动配置及运行文件。");
   return installed?"已补齐运行文件":"已注册，自动启动";
  }
 }
}
