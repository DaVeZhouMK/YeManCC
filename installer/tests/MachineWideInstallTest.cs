using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text;
using YeMan.Setup;

internal static class MachineWideInstallTest {
 sealed class Boundary : InstallPlatform {
  readonly string area;
  internal bool Elevated=true, RegistrationDenied, ProgramsUnavailable;
  internal bool EarlyStartDenied;
  internal override string PrepareEarlyStart(){
   if(EarlyStartDenied)throw new IOException("fixture service registration denied");
   return "fixture-ready";
  }
  internal int RecoveryReads, RegistryWrites, VersionReads, RuntimeCalls;
  internal bool CoreBusy, FinalCoreBusy, RestartBeforeRollback, UseRealShortcutGate;
  internal bool ShortcutBundle, RtssBundle, RtssStillRunning;
  internal Action RuntimeHook, CommittedHook;
  internal string InputBundle;
  internal bool TerminateAfterArchiveIntent;
  internal Boundary(string path) { area=path; Directory.CreateDirectory(area); }
  internal override string Root { get { return Path.Combine(area,"program"); } }
  internal override string Hw { get { return Path.Combine(area,"hw"); } }
  internal override string Rtss { get { return Path.Combine(area,"rtss"); } }
  internal override string Parent { get { return Path.Combine(area,"ops"); } }
  internal override string StartMenuFile { get { if(ProgramsUnavailable)throw new IOException("fixture folder unavailable"); return Path.Combine(area,"common-programs",DesktopShortcuts.YeManLinkName); } }
  internal override string ShortcutFile { get { return Path.Combine(area,"common-desktop",DesktopShortcuts.YeManLinkName); } }
  internal override string MutexName { get { return "YeManCC.ScopeTest."+Guid.NewGuid().ToString("N"); } }
  internal override bool Admin { get { return Elevated; } }
  internal override SystemObservation Compatibility() { return new SystemObservation { Allowed=true }; }
  internal override IDefenderClient Defender { get { return null; } }
  internal override void ConfirmCoreExit(string path,Action<string> log) {
   if(UseRealShortcutGate&&path==Root)base.ConfirmCoreExit(path,log);
   if(CoreBusy&&path==Root)throw new InstallTargetBusyException("fixture main process still running");
  }
  internal override void ClosePrograms(string path,Action<string> log) {
   if(UseRealShortcutGate&&path==Root)base.ClosePrograms(path,log);
   if(FinalCoreBusy&&path==Root)throw new InstallTargetBusyException("fixture main process restarted");
   if(RtssStillRunning&&path==Rtss)throw new InstallTargetBusyException("RTSS component is still running");
  }
  internal override void Space(string path,long bytes) { }
  internal override void AssertDirectory(string path) { RecoveryReads++; SafeFiles.NoLinks(path); }
  internal override void AssertFile(string path) { RecoveryReads++; SafeFiles.NoLinks(path); }
  internal override string Work() { return Directory.CreateDirectory(Path.Combine(Parent,"op-"+Guid.NewGuid().ToString("N"))).FullName; }
  internal override void BackupDirectory(string path) { Directory.CreateDirectory(path); }
  internal override void Save(string path,Receipt receipt) {
   base.Save(path,receipt);
   if(CommittedHook!=null&&receipt.Phase=="completed"&&receipt.FinishedUtc==null)CommittedHook();
   if(TerminateAfterArchiveIntent&&receipt.Phase=="completed"&&receipt.LegacyInputArchiveCleanup=="pending") {
    using(var self=Process.GetCurrentProcess()){self.Kill();}
   }
  }
  internal string ProgramArchive;
  internal bool OmitSettingsManifest, IncludeFactorySettingsBackup;
  internal override string Version(string path) {
   if(Path.GetFileName(path)!="app")throw new InvalidOperationException("Existing executable version must not be read");
   VersionReads++; return ProgramArchive==null?BuildInfo.ProgramVersion:base.Version(path);
  }
  internal override void Runtimes(string r,string w,bool online,Action<string> log,Action<bool> reboot,Action<string> warn) {
   if(online)throw new InvalidOperationException("Fixture must be offline");
   RuntimeCalls++;
   if(RuntimeHook!=null)RuntimeHook();
  }
  internal override void HidHide(string app,string work,HidHideRecord record,Action save,Action<string> log,Action<bool> reboot) {
   if(RestartBeforeRollback){CoreBusy=true;FinalCoreBusy=true;throw new IOException("injected fault after files were written and main restarted");}
  }
  internal override void PublishMaintenance(string app,string version,HashSet<string> mutable,Action<string> warn) {
   RegistryWrites++;
   if(RegistrationDenied)throw new UnauthorizedAccessException("fixture HKLM denied");
  }
  internal override Bundle Unpack(string path,Action<string> log) {
   Directory.CreateDirectory(path);
   var files=new Dictionary<string,string> {
    {"YeManCC/YeManCC.exe","new core"}, {"PowerControl/yeman-settings.json","factory"},
    {"PowerControl/settings-baseline.json","{\"formatVersion\":1,\"document\":{\"path\":\"yeman-settings.json\"}}"},
    {"PowerControl/settings-defaults-v1.json","managed factory defaults"}
   };
   if(RtssBundle)files.Add("YeManCC/YMCCOverlayBridge.dll","new bridge from program.zip");
   if(OmitSettingsManifest)files.Remove("PowerControl/settings-baseline.json");
   if(IncludeFactorySettingsBackup) {
    files.Add("PowerControl/yeman-settings.json.bak","factory backup");
    files.Add("PowerControl/game-custom.json","incoming per-game");
    files.Add("PowerControl/game-custom.json.bak","incoming per-game backup");
    files.Add("PowerControl/boot_config.json","incoming boot choice");
    files.Add("PowerControl/MG-AUTO/memreduct.ini","factory Mem Reduct preferences");
    files.Add("YeManCC/PowerControl/MG-AUTO/memreduct.ini","legacy layout factory INI");
    files.Add("PowerControl/ui-background/dynamic.json.before-upgrade-1","incoming recovery archive");
    files.Add("YeManCC/PowerControl/yeman-settings.json","incoming legacy primary");
    files.Add("YeManCC/PowerControl/yeman-settings.json.bak","incoming legacy backup");
    files.Add("YeManCC/PowerControl/managed-resource.dat","managed legacy sibling");
   }
   if(ShortcutBundle)files.Add(MaintenanceRegistration.SteamShortcutImage.Replace('\\','/'),"new isolated shortcut launcher bytes");
   if(InputBundle=="old")files.Add("PowerControl/redist/ymcc-input-payload.zip","supported by this old package");
   if(InputBundle=="new"||InputBundle=="incomplete"||InputBundle=="wrong-digest"){
    var manifest=new List<object>();
    foreach(string file in new[]{"HIDMaestro.Core.dll","YeManInputHost.exe","YeManInputHost.dll","YeManInputHost.deps.json","YeManInputHost.runtimeconfig.json"}){
     string relative="feature-assets/virtual-gamepad/"+file, body="verified new input "+file;
     if(InputBundle=="incomplete"&&file=="YeManInputHost.dll")continue;
     files.Add("PowerControl/"+relative,body);
     using(var stream=new MemoryStream(Encoding.UTF8.GetBytes(body)))manifest.Add(new {path=relative,sha256=InputBundle=="wrong-digest"?new string('0',64):SafeFiles.Hash(stream)});
    }
    files.Add("YeManCC/module-package.json",Json.Write(new {schemaVersion=1,owner="YMCC",packageVersion=BuildInfo.ProgramVersion,files=manifest}));
   }
   if(ProgramArchive==null)Zip(Path.Combine(path,"program.zip"),files);
   else File.Copy(ProgramArchive,Path.Combine(path,"program.zip"));
   Zip(Path.Combine(path,"hw.zip"),new Dictionary<string,string>{{"HWiNFO64.exe","mock HW"}});
   var rtss=new Dictionary<string,string>{{"RTSS.exe","mock RTSS"},
    {"Plugins/Client/YMCCOverlayBridge.dll","stale bridge from dependencies"},
    {"Plugins/Client/YMCCOverlayBridge.native","foreign machine anchor"},
    {"Profiles/Global","factory fps"}, {"Plugins/Client/Overlays/YeManOBS-W-1.ovl","factory layout"}};
   Zip(Path.Combine(path,"rtss.zip"),rtss);
   Write(Path.Combine(path,"launcher.exe"),"mock launcher");
   Write(Path.Combine(path,Resources.CssFile),"mock CSS backend");
   return new Bundle { Version=BuildInfo.ProgramVersion, CoreVersion=BuildInfo.CoreVersion };
  }
 }
 static void Write(string path,string text) {
  Directory.CreateDirectory(Path.GetDirectoryName(path)); File.WriteAllText(path,text);
 }
 static void Zip(string path,Dictionary<string,string> files) {
  using(var zip=ZipFile.Open(path,ZipArchiveMode.Create))
   foreach(var row in files)using(var writer=new StreamWriter(zip.CreateEntry(row.Key).Open()))writer.Write(row.Value);
 }
 static void Check(bool ok,string name) {
  if(!ok)throw new Exception(name); Console.WriteLine("PASS: "+name);
 }
 static Receipt Run(Boundary b,bool desktop) {
  var r=new Engine(b,s=>{}).Execute(new Plan { DesktopShortcut=desktop, DefenderExclusions=false });
  if(r.Phase!="completed")throw new Exception(r.Phase+": "+r.ErrorDetails);
  return r;
 }
 static bool HasWarning(Receipt r,string token) { return r.Warnings.Exists(w=>w.Contains(token)); }
 static string Image(Boundary b) { return Path.Combine(b.Root,MaintenanceRegistration.MainImage); }
 static string InputArchive(Boundary b) {return Path.Combine(b.Root,@"PowerControl\redist\ymcc-input-payload.zip");}
 static void TestCssBackend(string area){
  var b=new Boundary(Path.Combine(area,"fresh"));
  Run(b,false);
  Check(File.ReadAllText(b.CssBackend)=="mock CSS backend"&&!SafeFiles.Under(b.CssBackend,b.Root),"fresh install seeds external CSS backend");
  var settings=Path.Combine(Path.GetDirectoryName(b.CssBackend),"homebrew","settings.json");
  Write(settings,"user settings");Write(b.CssBackend,"user backend");
  Run(b,false);
  Check(File.ReadAllText(b.CssBackend)=="user backend"&&File.ReadAllText(settings)=="user settings","upgrade preserves existing CSSLoader and settings");
  var blocked=new Boundary(Path.Combine(area,"blocked"));Directory.CreateDirectory(blocked.CssBackend);
  Check(HasWarning(Run(blocked,false),"CSSLoader")&&Directory.Exists(blocked.CssBackend),"blocked optional backend warns without failing core");
  var c=new Boundary(Path.Combine(area,"interrupted"));
  string work=c.Work(),backup=Path.Combine(work,"backup"),source=Path.Combine(work,"fixture");
  Write(source,"seed");new FileTransaction(backup,work).Put(source,c.CssBackend,true);
  Json.Save(Path.Combine(work,"result.json"),new Receipt{Root=c.Root,Phase="applying"});
  Check(new Engine(c,s=>{}).RecoverInterrupted()==1&&!File.Exists(c.CssBackend),"interrupted CSS seed rolls back");
 }
 static void TestLegacyInputArchive(string root) {
  var b=new Boundary(Path.Combine(root,"normal")){InputBundle="new"};
  string archive=InputArchive(b), sibling=Path.Combine(Path.GetDirectoryName(archive),"neighbor.zip");
  Write(archive,"legacy");Write(sibling,"unrelated");
  var receipt=Run(b,false);
  Check(receipt.LegacyInputArchiveCleanup=="complete"&&!File.Exists(archive)&&File.ReadAllText(sibling)=="unrelated","committed direct input payload removes only the obsolete archive");

  Write(archive,"legacy locked");
  using(var hold=File.Open(archive,FileMode.Open,FileAccess.Read,FileShare.None))receipt=Run(b,false);
  Check(receipt.LegacyInputArchiveCleanup=="pending"&&File.ReadAllText(archive)=="legacy locked"&&HasWarning(receipt,"旧输入 ZIP")&&File.ReadAllText(Path.Combine(b.Root,".ymcc-setup","state.json")).Contains("pending"),"locked archive does not undo a good install and leaves durable cleanup status");
  Check(Run(b,false).LegacyInputArchiveCleanup=="complete"&&!File.Exists(archive),"same-version retry retires the archive after it unlocks");

  Write(Path.Combine(archive,"keep.txt"),"same-name directory");
  Check(Run(b,false).LegacyInputArchiveCleanup=="pending"&&File.ReadAllText(Path.Combine(archive,"keep.txt"))=="same-name directory","archive cleanup never deletes an unrelated same-name directory");
  var old=new Boundary(Path.Combine(root,"old")){InputBundle="old"};
  Check(Run(old,false).LegacyInputArchiveCleanup==null&&File.ReadAllText(InputArchive(old))=="supported by this old package","older bundle still using the archive retains it");
  foreach(string mode in new[]{"incomplete","wrong-digest"}){
   var bad=new Boundary(Path.Combine(root,mode)){InputBundle=mode};Write(InputArchive(bad),"legacy");
   Check(Run(bad,false).LegacyInputArchiveCleanup==null&&File.ReadAllText(InputArchive(bad))=="legacy",mode+" direct-module proof cannot retire the old archive");
  }

  var failed=new Boundary(Path.Combine(root,"failed")){InputBundle="new",RestartBeforeRollback=true};Write(InputArchive(failed),"legacy");
  var failure=new Engine(failed,s=>{}).Execute(new Plan{DefenderExclusions=false});
  Check(failure.Phase=="repair-required"&&failure.LegacyInputArchiveCleanup==null&&File.ReadAllText(InputArchive(failed))=="legacy","failure before commit leaves the old archive byte-for-byte");

  string interrupted=Path.Combine(root,"interrupted");
  string self=typeof(MachineWideInstallTest).Assembly.Location;
  using(var child=Process.Start(new ProcessStartInfo(self,"\""+interrupted+"\" --kill-at-archive-commit"){UseShellExecute=false,CreateNoWindow=true})) {
   if(!child.WaitForExit(10000)){child.Kill();child.WaitForExit(2000);throw new IOException("interrupted archive fixture hung");}
   Check(child.ExitCode!=0&&child.ExitCode!=2,"archive fixture was interrupted after writing the commit checkpoint");
  }
  var resumed=new Boundary(interrupted){InputBundle="new"};
  var ops=Directory.GetDirectories(resumed.Parent,"op-*");
  var previous=Json.Read<Receipt>(File.ReadAllText(Path.Combine(ops[0],"result.json")));
  Check(previous.Phase=="completed"&&previous.LegacyInputArchiveCleanup=="pending"&&File.ReadAllText(InputArchive(resumed))=="legacy","hard interruption before cleanup retained both archive and committed intent");
  Check(Run(resumed,false).LegacyInputArchiveCleanup=="complete"&&!File.Exists(InputArchive(resumed)),"next run resumes post-commit cleanup without rolling back the last install");
 }
 static void TestOwnedProcessGate(string root,string fixture) {
  string owned=Path.Combine(root,"owned",MaintenanceRegistration.MainImage), foreign=Path.Combine(root,"foreign",MaintenanceRegistration.MainImage);
  Directory.CreateDirectory(Path.GetDirectoryName(owned));Directory.CreateDirectory(Path.GetDirectoryName(foreign));
  File.Copy(fixture,owned);File.Copy(fixture,foreign);
  using(var outsider=Process.Start(new ProcessStartInfo(foreign,"hung"){UseShellExecute=false,CreateNoWindow=true}))
  using(var target=Process.Start(new ProcessStartInfo(owned,"hung"){UseShellExecute=false,CreateNoWindow=true})) {
   try {
    Check(!target.WaitForExit(150)&&!outsider.WaitForExit(0),"isolated processes started");
    InstalledProcesses.CloseCoreForInstall(Path.Combine(root,"owned"),s=>{});
    Check(target.WaitForExit(0)&&!outsider.WaitForExit(0),"real close gate waits for the exact installed image and leaves same-name foreign process alive");
   }finally{
    foreach(var proc in new[]{target,outsider})if(!proc.WaitForExit(0)){proc.Kill();proc.WaitForExit(3000);}
   }
  }
 }
 static Process HoldShortcut(string root) {
  string image=Path.Combine(root,MaintenanceRegistration.SteamShortcutImage);
  Directory.CreateDirectory(Path.GetDirectoryName(image));
  File.Copy(typeof(MachineWideInstallTest).Assembly.Location,image);
  return StartShortcut(image);
 }
 static Process StartShortcut(string image) {
  var child=Process.Start(new ProcessStartInfo(image,"--hold-shortcut") {
   UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true
  });
  if(child==null)throw new IOException("Missing shortcut fixture process");
  return child;
 }
 static void ReleaseShortcut(Process child) {
  if(child.WaitForExit(0))return;
  child.StandardInput.Close();
  if(child.WaitForExit(3000))return;
  child.Kill();child.WaitForExit(3000);
  throw new IOException("Shortcut fixture process did not exit after closing stdin");
 }
 static void TestSteamShortcutMaintenance(string dir) {
  var b=new Boundary(Path.Combine(dir,"owned")){UseRealShortcutGate=true};
  string image=Path.Combine(b.Root,MaintenanceRegistration.SteamShortcutImage);
  Write(Image(b),"old core");
  using(var outsider=HoldShortcut(Path.Combine(dir,"foreign")))
  using(var target=HoldShortcut(b.Root)) {
   try {
    Check(!target.WaitForExit(50)&&!outsider.WaitForExit(0),"both isolated shortcut launchers are live");
    string original=SafeFiles.Hash(image);
    var denied=new Engine(b,s=>{}).Execute(new Plan{DefenderExclusions=false});
    Check(denied.Phase=="failed"&&denied.ErrorType==typeof(InstallTargetBusyException).FullName&&b.RuntimeCalls==0&&b.RegistryWrites==0&&
     File.ReadAllText(Image(b))=="old core"&&SafeFiles.Hash(image)==original&&!target.WaitForExit(0),
     "installed Steam shortcut defers upgrade before touching program files, without ending the game");
    var oldInventory=new HashSet<string>(StringComparer.OrdinalIgnoreCase){MaintenanceRegistration.SteamShortcutImage};
    InstalledProcesses.Close(b.Root,true,s=>{},true,oldInventory);
    Check(!target.WaitForExit(0)&&!outsider.WaitForExit(0),"ordinary maintenance close cannot terminate either shortcut launcher");
    string other=@"YeManCC\Support\YeManSteamShortcut.exe";
    var files=new HashSet<string>(StringComparer.OrdinalIgnoreCase){MaintenanceRegistration.SteamShortcutImage.ToUpperInvariant(),other};
    Check(CoreRemoval.RetainSteamShortcutLauncher(b.Root,files)&&files.SetEquals(new[]{other})&&SafeFiles.Hash(image)==original,
     "uninstall retains only the exact stable shortcut path from its program inventory");
    ReleaseShortcut(target);
    Check(Run(b,false).Phase=="completed"&&!outsider.WaitForExit(0)&&SafeFiles.Hash(image)==original,
     "retry proceeds with foreign same-name launcher alive and older bundle leaves the stable path intact");
   } finally {ReleaseShortcut(target);ReleaseShortcut(outsider);}
  }
  var late=new Boundary(Path.Combine(dir,"late")){UseRealShortcutGate=true,ShortcutBundle=true};
  string lateImage=Path.Combine(late.Root,MaintenanceRegistration.SteamShortcutImage);
  Write(Image(late),"old core");Directory.CreateDirectory(Path.GetDirectoryName(lateImage));
  File.Copy(typeof(MachineWideInstallTest).Assembly.Location,lateImage);
  string lateHash=SafeFiles.Hash(lateImage);
  Process during=null;
  late.RuntimeHook=()=>{during=StartShortcut(lateImage);};
  try {
   var denied=new Engine(late,s=>{}).Execute(new Plan{DefenderExclusions=false});
   Check(denied.Phase=="failed"&&denied.ErrorType==typeof(InstallTargetBusyException).FullName&&late.RuntimeCalls==1&&late.RegistryWrites==0&&
    during!=null&&!during.WaitForExit(0)&&SafeFiles.Hash(lateImage)==lateHash&&File.ReadAllText(Image(late))=="old core",
    "shortcut started during prerequisites still blocks all file writes without ending the game");
  } finally {if(during!=null)using(during)ReleaseShortcut(during);}
  late.RuntimeHook=null;
  Check(Run(late,false).Phase=="completed"&&File.ReadAllText(lateImage)=="new isolated shortcut launcher bytes",
   "upgrade replaces the stable entry only after the launcher exits");

  var recovery=new Boundary(Path.Combine(dir,"interrupted")){UseRealShortcutGate=true};
  string recoveryImage=Path.Combine(recovery.Root,MaintenanceRegistration.SteamShortcutImage);
  Write(recoveryImage,"old shortcut bytes");
  string work=recovery.Work(),backup=Path.Combine(work,"backup"),receipt=Path.Combine(work,"result.json");
  new FileTransaction(backup,work).Put(typeof(MachineWideInstallTest).Assembly.Location,recoveryImage);
  Json.Save(receipt,new Receipt{Root=recovery.Root,Phase="applying"});
  string candidate=SafeFiles.Hash(recoveryImage);
  using(var active=StartShortcut(recoveryImage)) {
   try {
    bool refused=false;try{new Engine(recovery,s=>{}).RecoverInterrupted();}catch(IOException){refused=true;}
    Check(refused&&!active.WaitForExit(0)&&SafeFiles.Hash(recoveryImage)==candidate&&Json.Read<Receipt>(File.ReadAllText(receipt)).Phase=="repair-required",
     "interrupted recovery defers replacing a live shortcut and retains the journal");
   } finally {ReleaseShortcut(active);}
  }
  Check(new Engine(recovery,s=>{}).RecoverInterrupted()==1&&File.ReadAllText(recoveryImage)=="old shortcut bytes",
   "deferred recovery restores the exact pre-upgrade entry after the launcher exits");
 }
 static void TestConfigurationUpgrade(string dir,string oldZip,string newZip,string config,string backup) {
  if(Directory.Exists(dir)||File.Exists(dir))throw new IOException("Fixture directory already exists");
  var b=new Boundary(Path.GetFullPath(dir)){ProgramArchive=Path.GetFullPath(newZip)};
  SafeFiles.Extract(oldZip,b.Root,n=>n.StartsWith("YeManCC/",StringComparison.OrdinalIgnoreCase)||n.StartsWith("PowerControl/",StringComparison.OrdinalIgnoreCase),n=>n.Equals(MaintenanceUpdate.PackageEntry,StringComparison.OrdinalIgnoreCase));
  string oldVersion=Engine.InstalledVersion(b.Root),oldImage=SafeFiles.Hash(Image(b));
  string primary=Path.Combine(b.Root,@"PowerControl\yeman-settings.json"),secondary=primary+".bak";
  File.Copy(config,primary);File.Copy(backup,secondary);
  var receipt=Run(b,false);
  Check(oldVersion!=receipt.Version&&Engine.InstalledVersion(b.Root)==receipt.Version&&SafeFiles.Hash(Image(b))!=oldImage,
   "real core archive replaced old program: "+oldVersion+" -> "+receipt.Version);
  Check(SafeFiles.Hash(primary)==SafeFiles.Hash(config)&&SafeFiles.Hash(secondary)==SafeFiles.Hash(backup),
   "real archive overwrite preserves the exact primary configuration and backup");
 }
 static void TestConfigurationInterruptedUpgrade(string dir,string oldZip,string newZip,string newImageHash) {
  if(Directory.Exists(dir)||File.Exists(dir))throw new IOException("Fixture directory already exists");
  var b=new Boundary(Path.GetFullPath(dir)){ProgramArchive=Path.GetFullPath(newZip),RestartBeforeRollback=true};
  SafeFiles.Extract(oldZip,b.Root,n=>n.StartsWith("YeManCC/",StringComparison.OrdinalIgnoreCase)||n.StartsWith("PowerControl/",StringComparison.OrdinalIgnoreCase),n=>n.Equals(MaintenanceUpdate.PackageEntry,StringComparison.OrdinalIgnoreCase));
  string oldImage=SafeFiles.Hash(Image(b)),oldVersion=Engine.InstalledVersion(b.Root);
  string power=Path.Combine(b.Root,"PowerControl"), template=Path.Combine(power,"settings-defaults-v1.json"), primary=Path.Combine(power,"yeman-settings.json");
  Write(template,"pre-upgrade managed template fixture");
  var users=new Dictionary<string,string>{
   {primary+".bak","user primary backup"}, {Path.Combine(power,"game-custom.json"),"user game settings"},
   {Path.Combine(power,"game-custom.json.bak"),"user game backup"}, {Path.Combine(power,"boot_config.json"),"user legacy boot"},
   {Path.Combine(power,"yeman-settings.json.before-upgrade-fixture"),"user recovery archive"}
  };
  foreach(var row in users)Write(row.Key,row.Value);
  Func<bool> usersIntact=()=>{
   if(File.Exists(primary))return false;
   foreach(var row in users)if(!File.Exists(row.Key)||File.ReadAllText(row.Key)!=row.Value)return false;
   return true;
  };
  var engine=new Engine(b,s=>{});
  var result=engine.Execute(new Plan{DesktopShortcut=false,DefenderExclusions=false});
  Check(result.Phase=="repair-required"&&result.Error.Contains("injected fault after files were written"),"real archive reaches the injected post-copy interruption");
  Check(SafeFiles.Hash(Image(b)).Equals(newImageHash,StringComparison.OrdinalIgnoreCase)&&Engine.InstalledVersion(b.Root)==BuildInfo.ProgramVersion&&File.ReadAllText(template)!="pre-upgrade managed template fixture","candidate program and managed defaults were actually published before interruption");
  Check(usersIntact(),"interrupted copy leaves backup-only settings, per-game files and archives intact");
  var journal=Json.Read<FileTransaction.Change[]>(File.ReadAllText(Path.Combine(result.Backup,"file-journal.json")));
  Check(Array.Exists(journal,c=>c.Target==template)&&!Array.Exists(journal,c=>Config.IsUserSettingsTarget(b.Root,c.Target)),"durable journal contains the managed template but no user settings");
  b.CoreBusy=false;b.FinalCoreBusy=false;
  Check(engine.RecoverInterrupted()==1&&SafeFiles.Hash(Image(b))==oldImage&&Engine.InstalledVersion(b.Root)==oldVersion&&File.ReadAllText(template)=="pre-upgrade managed template fixture","original program and managed template return after interrupted recovery");
  Check(usersIntact(),"rollback preserves all user bytes and does not populate the absent primary");
  b.RestartBeforeRollback=false;
  b.EarlyStartDenied=true;
  var retry=Run(b,false);
  Check(retry.Phase=="completed"&&retry.EarlyStart=="FAILED"&&HasWarning(retry,"EarlyStart Service"),
   "retry after interrupted upgrade completes with an independent EarlyStart warning");
  Check(SafeFiles.Hash(Image(b)).Equals(newImageHash,StringComparison.OrdinalIgnoreCase)&&
   Engine.InstalledVersion(b.Root)==BuildInfo.ProgramVersion&&usersIntact(),
   "retry publishes the candidate without replacing user preferences or seeding a missing primary");
  Check(new Engine(b,s=>{}).RecoverInterrupted()==0&&usersIntact(),
   "reopening the completed retry cannot replay the old rollback");
 }
 static void TestSettingsPreservationWithoutManifestBackup(string dir) {
  foreach(bool omit in new[]{false,true}) {
   var b=new Boundary(Path.Combine(dir,omit?"missing":"partial")){OmitSettingsManifest=omit,IncludeFactorySettingsBackup=true};
   string primary=Path.Combine(b.Root,@"PowerControl\yeman-settings.json"),backup=primary+".bak";
   Write(Image(b),"old core");Write(primary,"user settings");Write(backup,"user backup");
   Run(b,false);
   Check(File.ReadAllText(Image(b))=="new core"&&File.ReadAllText(primary)=="user settings"&&File.ReadAllText(backup)=="user backup",
    (omit?"missing":"partial")+" manifest cannot overwrite the primary configuration or backup");
  }
 }
 static void TestUserSettingsOwnership(string dir) {
  foreach(bool backupOnly in new[]{true,false}) {
   var b=new Boundary(Path.Combine(dir,backupOnly?"backup-only":"clean")){OmitSettingsManifest=backupOnly,IncludeFactorySettingsBackup=true};
   string power=Path.Combine(b.Root,"PowerControl"), settings=Path.Combine(power,"yeman-settings.json"), game=Path.Combine(power,"game-custom.json");
   string legacy=Path.Combine(b.Root,@"YeManCC\PowerControl\yeman-settings.json");
   string memIni=Path.Combine(power,@"MG-AUTO\memreduct.ini");
   string legacyIni=Path.Combine(Path.GetDirectoryName(legacy),@"MG-AUTO\memreduct.ini");
   if(backupOnly){Write(memIni,"custom Mem Reduct preferences");Write(legacyIni,"custom legacy INI");}
   if(backupOnly)Write(legacy+".bak","existing legacy backup");
   if(backupOnly){Write(Image(b),"old core");Write(settings+".bak","user settings backup");Write(game+".bak","user game backup");}
   var installed=Run(b,false);
   Check(File.ReadAllText(Image(b))=="new core"&&File.ReadAllText(Path.Combine(power,"settings-defaults-v1.json"))=="managed factory defaults","managed files install");
   Check(File.ReadAllText(memIni)==(backupOnly?"custom Mem Reduct preferences":"factory Mem Reduct preferences")&&File.ReadAllText(legacyIni)==(backupOnly?"custom legacy INI":"legacy layout factory INI"),"installer preserves an existing Mem Reduct INI and seeds a missing one in both layouts");
   var journal=Json.Read<FileTransaction.Change[]>(File.ReadAllText(Path.Combine(installed.Backup,"file-journal.json")));
   Check(!Array.Exists(journal,c=>c.Target==memIni||c.Target==legacyIni),"optional INIs are not managed installer rollback targets");
   Check(!File.Exists(settings)&&!File.Exists(game)&&!File.Exists(Path.Combine(power,"boot_config.json"))&&!File.Exists(Path.Combine(power,@"ui-background\dynamic.json.before-upgrade-1")),"installer never populates absent user-owned paths");
   Check(backupOnly ? File.ReadAllText(settings+".bak")=="user settings backup"&&File.ReadAllText(game+".bak")=="user game backup" : !File.Exists(settings+".bak")&&!File.Exists(game+".bak"),"installed backup ownership is preserved");
   Check(!File.Exists(legacy)&&(backupOnly?File.ReadAllText(legacy+".bak")=="existing legacy backup":!File.Exists(legacy+".bak"))&&File.ReadAllText(Path.Combine(Path.GetDirectoryName(legacy),"managed-resource.dat"))=="managed legacy sibling","legacy user configuration is neither seeded nor replaced and managed sibling still installs");
  }
  var occupied=new Boundary(Path.Combine(dir,"occupied-ini")){IncludeFactorySettingsBackup=true};
  string occupiedIni=Path.Combine(occupied.Root,@"PowerControl\MG-AUTO\memreduct.ini");
  string lateIni=Path.Combine(occupied.Root,@"YeManCC\PowerControl\MG-AUTO\memreduct.ini");
  Write(Path.Combine(occupiedIni,"user.txt"),"user directory");
  occupied.CommittedHook=()=>{if(!File.Exists(lateIni))Write(lateIni,"late user preferences");};
  var occupiedReceipt=Run(occupied,false);
  Check(File.ReadAllText(Path.Combine(occupiedIni,"user.txt"))=="user directory"&&File.ReadAllText(lateIni)=="late user preferences"&&!HasWarning(occupiedReceipt,"memreduct.ini"),"occupied directory and late first writer survive optional seed without an installation warning");
  var unavailable=new Boundary(Path.Combine(dir,"ini-parent-blocked")){IncludeFactorySettingsBackup=true};
  string blockedParent=Path.Combine(unavailable.Root,@"PowerControl\MG-AUTO");
  Write(blockedParent,"user file in place of a directory");
  var unavailableReceipt=Run(unavailable,false);
  Check(File.ReadAllText(blockedParent)=="user file in place of a directory"&&File.ReadAllText(Image(unavailable))=="new core"&&HasWarning(unavailableReceipt,"memreduct.ini")&&File.ReadAllText(Path.Combine(unavailable.Root,@".ymcc-setup\state.json")).Contains("memreduct.ini"),"seed failure is recorded without undoing the committed program or touching the obstruction");
  var preCommit=new Boundary(Path.Combine(dir,"precommit-failure")){IncludeFactorySettingsBackup=true,RestartBeforeRollback=true};
  var preCommitReceipt=new Engine(preCommit,s=>{}).Execute(new Plan{DefenderExclusions=false});
  Check(preCommitReceipt.Phase=="repair-required"&&!File.Exists(Path.Combine(preCommit.Root,@"PowerControl\MG-AUTO\memreduct.ini"))&&!File.Exists(Path.Combine(preCommit.Root,@"YeManCC\PowerControl\MG-AUTO\memreduct.ini")),"an unsuccessful core transaction never publishes optional INIs");
  var oldSeedOnly=new Boundary(Path.Combine(dir,"obsolete-ini-only"));
  string seedWork=oldSeedOnly.Work(), seedBackup=Path.Combine(seedWork,"backup"), seedSource=Path.Combine(seedWork,"seed");
  string existingSeed=Path.Combine(oldSeedOnly.Root,@"PowerControl\MG-AUTO\memreduct.ini");
  Write(seedSource,"matching first writer bytes");new FileTransaction(seedBackup,seedWork).Put(seedSource,existingSeed);
  Json.Save(Path.Combine(seedWork,"result.json"),new Receipt{Root=oldSeedOnly.Root,Phase="applying"});
  Check(new Engine(oldSeedOnly,s=>{}).RecoverInterrupted()==1&&File.ReadAllText(existingSeed)=="matching first writer bytes"&&File.ReadAllText(Path.Combine(seedBackup,"rollback.json")).Contains("memreduct.ini"),"obsolete INI-only intent retains matching bytes without blocking installer recovery");
  var oldInventory=new HashSet<string>(StringComparer.OrdinalIgnoreCase){@"POWERCONTROL\YEMAN-SETTINGS.JSON",@"PowerControl\yeman-settings.json.bak",@"PowerControl\game-custom.json.bak",@"PowerControl\boot_config.json",@"PowerControl\ui-background\dynamic.json.before-upgrade-1",@"PowerControl\Sleep",@"PowerControl\settings-defaults-v1.json",MaintenanceRegistration.MainImage};
  oldInventory.UnionWith(new[]{@"PowerControl\MG-AUTO\memreduct.ini", "yEMANcc/POWERCONTROL/mg-auto/MEMREDUCT.INI", @"PowerControl\MG-AUTO\memreduct.exe", @"PowerControl\AnotherTool\memreduct.ini"});
  oldInventory.UnionWith(new[]{@"PowerControl\Sleep\quickapp_suspended.json",@"PowerControl\Sleep\manual-suspended\123.txt",@"YeManCC\PowerControl\Sleep\suspended\.123.resume.json"});
  Config.ExcludeUserSettingsPaths(oldInventory);
  Check(oldInventory.SetEquals(new[]{MaintenanceRegistration.MainImage,@"PowerControl\settings-defaults-v1.json",@"PowerControl\MG-AUTO\memreduct.exe",@"PowerControl\AnotherTool\memreduct.ini"}),"merged removal inventory protects exact Mem Reduct INI paths without excluding other managed files");

  var interrupted=new Boundary(Path.Combine(dir,"interrupted"));
  string work=interrupted.Work(), storage=Path.Combine(work,"backup"), source=Path.Combine(work,"candidate"), receipt=Path.Combine(work,"result.json");
  string boot=Path.Combine(interrupted.Root,@"PowerControl\boot_config.json"), gameSettings=Path.Combine(interrupted.Root,@"PowerControl\game-custom.json"), defaults=Path.Combine(interrupted.Root,@"PowerControl\settings-defaults-v1.json");
  string legacyBackup=Path.Combine(interrupted.Root,@"YeManCC\PowerControl\yeman-settings.json.bak");
  string interruptedIni=Path.Combine(interrupted.Root,@"PowerControl\MG-AUTO\memreduct.ini");
  string interruptedLegacyIni=Path.Combine(interrupted.Root,@"YeManCC\PowerControl\MG-AUTO\memreduct.ini");
  Write(boot,"old boot");Write(defaults,"old template");Write(interruptedLegacyIni,"older user INI");Write(source,"old installer publication");
  var tx=new FileTransaction(storage,work);
  tx.Put(source,boot);tx.Put(source,gameSettings);tx.Put(source,defaults);tx.Put(source,legacyBackup);tx.Put(source,interruptedIni);tx.Put(source,interruptedLegacyIni);
  Json.Save(receipt,new Receipt{Root=interrupted.Root,Phase="applying"});
  bool refused=false;
  try{new Engine(interrupted,s=>{}).RecoverInterrupted();}catch(IOException error){refused=error.Message.Contains("boot_config.json")&&error.Message.Contains("game-custom.json");}
  Check(refused&&Json.Read<Receipt>(File.ReadAllText(receipt)).Phase=="repair-required","old protected journal rows remain explicitly unresolved");
  Check(File.Exists(Path.Combine(storage,"file-journal.json"))&&File.ReadAllText(boot)=="old installer publication"&&File.ReadAllText(gameSettings)=="old installer publication","old recovery neither overwrites nor deletes user-owned files, even on matching candidate bytes");
  Check(File.ReadAllText(defaults)=="old template","old recovery still rolls back the managed template");
  Check(File.Exists(interruptedIni)&&File.ReadAllText(interruptedIni)=="old installer publication"&&File.ReadAllText(interruptedLegacyIni)=="old installer publication","old installer replay neither deletes nor restores Mem Reduct preferences, even with matching candidate bytes");
  Check(File.Exists(legacyBackup)&&File.ReadAllText(legacyBackup)=="old installer publication","old journal does not consume a legacy user backup");
 }
 static void TestRtssUpgrade(string dir) {
  var b=new Boundary(dir){RtssBundle=true,RtssStillRunning=true};
  string bridge=Path.Combine(b.Rtss,@"Plugins\Client\YMCCOverlayBridge.dll"), native=Path.ChangeExtension(bridge,"native"),
   profile=Path.Combine(b.Rtss,@"Profiles\Global"), layout=Path.Combine(b.Rtss,@"Plugins\Client\Overlays\YeManOBS-W-1.ovl"),
   source=Path.Combine(b.Root,@"YeManCC\YMCCOverlayBridge.dll");
  Write(bridge,"previous interrupted upgrade");Write(native,"current machine anchor");
  Write(profile,"Limit=89");Write(layout,"edited layout");
  var r=Run(b,false);
  Check(HasWarning(r,"从系统托盘退出 RTSS")&&File.ReadAllText(source)=="new bridge from program.zip"&&
   File.ReadAllText(bridge)=="previous interrupted upgrade","busy RTSS defers only its component; core retains the new bridge source");
  b.RtssStillRunning=false;
  r=Run(b,false);
  Check(!HasWarning(r,"RTSS 未更新")&&File.ReadAllText(bridge)=="previous interrupted upgrade"&&
   File.ReadAllText(native)=="current machine anchor"&&File.ReadAllText(profile)=="Limit=89"&&File.ReadAllText(layout)=="edited layout",
   "offline retry leaves the old bridge, settings and templates alone");
  b.RtssBundle=false;
  r=Run(b,false);
  Check(File.ReadAllText(bridge)=="previous interrupted upgrade"&&File.ReadAllText(native)=="current machine anchor",
   "historical package without a release bridge never reinstalls one from the bundled dependency tree");
  string work=b.Work(),backup=Path.Combine(work,"backup"),staged=Path.Combine(work,"old-rtss");
  Write(staged,"uncommitted bridge");new FileTransaction(backup,work).Put(staged,bridge);
  Json.Save(Path.Combine(work,"result.json"),new Receipt{Root=b.Root,Phase="applying"});
  b.RtssStillRunning=true;
  bool deferred=false;try{new Engine(b,s=>{}).RecoverInterrupted();}catch(IOException){deferred=true;}
  Check(deferred&&File.ReadAllText(bridge)=="uncommitted bridge","recovery will not roll back the RTSS component while the host is running");
  b.RtssStillRunning=false;
  Check(new Engine(b,s=>{}).RecoverInterrupted()==1&&File.ReadAllText(bridge)=="previous interrupted upgrade","recovery restores the RTSS component after confirmed exit");
  string heldRoot=Path.Combine(dir,"held-rtss"), foreignRoot=Path.Combine(dir,"foreign-rtss");
  Directory.CreateDirectory(heldRoot);Directory.CreateDirectory(foreignRoot);
  string fixture=typeof(MachineWideInstallTest).Assembly.Location;
  foreach(string leaf in new[]{"RTSS.exe","RTSSHooksLoader.exe","DesktopOverlayHost.exe","DesktopOverlayHost64.exe","DesktopOverlayHostLoader.exe"}) {
   string owned=Path.Combine(heldRoot,leaf), foreign=Path.Combine(foreignRoot,leaf);
   File.Copy(fixture,owned);File.Copy(fixture,foreign);
   using(var sameName=StartShortcut(foreign)){
    try{
     using(var child=StartShortcut(owned)){
      try{
       bool refused=false;
       try{InstalledProcesses.ConfirmRtssStopped(heldRoot);}catch(InstallTargetBusyException){refused=true;}
       Check(refused&&!child.HasExited,"RTSS maintenance refuses a live owned "+leaf+" without closing it");
      }finally{ReleaseShortcut(child);}
      Check(child.ExitCode==0,"owned "+leaf+" exits normally before maintenance proceeds");
     }
     InstalledProcesses.ConfirmRtssStopped(heldRoot);
     Check(!sameName.HasExited,"RTSS maintenance permits a foreign "+leaf+" after the owned process exits");
    }finally{ReleaseShortcut(sameName);}
   }
  }
 }
 [STAThread] static int Main(string[] args) {
  try {
   if(args.Length==1&&args[0]=="--hold-shortcut"){Console.ReadLine();return 0;}
   AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
   AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
   if(args.Length==2&&args[0]=="--settings-ownership"){TestUserSettingsOwnership(args[1]);return 0;}
   if(args.Length==2&&args[0]=="--css-backend"){TestCssBackend(args[1]);return 0;}
   if(args.Length==2&&args[0]=="--rtss-upgrade"){TestRtssUpgrade(args[1]);return 0;}
   if(args.Length==6&&args[0]=="--configuration-upgrade"){
    TestConfigurationUpgrade(args[1],args[2],args[3],args[4],args[5]);return 0;
   }
   if(args.Length==5&&args[0]=="--configuration-interrupted-upgrade"){
    TestConfigurationInterruptedUpgrade(args[1],args[2],args[3],args[4]);return 0;
   }
   if(args.Length<1||args.Length>2||Directory.Exists(args[0])||File.Exists(args[0]))return 2;
   string dir=Path.GetFullPath(args[0]);
   if(args.Length==2&&args[1]=="--kill-at-archive-commit"){
    var crashBoundary=new Boundary(dir){InputBundle="new",TerminateAfterArchiveIntent=true};
    Write(InputArchive(crashBoundary),"legacy");Run(crashBoundary,false);return 2;
   }
   var b=new Boundary(Path.Combine(dir,"green"));
   TestSettingsPreservationWithoutManifestBackup(Path.Combine(dir,"settings"));
   var oldInventory=new HashSet<string>(StringComparer.OrdinalIgnoreCase){@"POWERCONTROL\YEMAN-SETTINGS.JSON",@"PowerControl\yeman-settings.json.bak",MaintenanceRegistration.MainImage};
   Config.ExcludeUserSettingsPaths(oldInventory);
   Check(oldInventory.SetEquals(new[]{MaintenanceRegistration.MainImage}),"stale removal inventory cannot claim the primary configuration or backup");
   Write(Image(b),"a versionless portable executable");
   var settings=Path.Combine(b.Root,"PowerControl","yeman-settings.json");
   Write(settings,"user settings");
   Directory.CreateDirectory(b.Parent);
   b.Elevated=false;
   var assessment=Engine.AssessInstall(b);
   Check(assessment.Allowed&&assessment.Action=="overwrite"&&b.RecoveryReads==0&&b.VersionReads==0&&b.RegistryWrites==0,
    "standard-user preview admits an unregistered, versionless portable installation without reading protected records");
   b.Elevated=true; b.RegistrationDenied=true; b.EarlyStartDenied=true;
   var r=Run(b,false);
   Check(r.EarlyStart=="FAILED"&&HasWarning(r,"EarlyStart Service")&&r.Phase=="completed",
    "EarlyStart failure preserves the committed program");
   Check(b.VersionReads==1&&b.RegistryWrites==1&&File.ReadAllText(Image(b))=="new core"&&File.ReadAllText(settings)=="user settings",
    "portable overwrite preserves settings and attempts registration only after installation");
   Check(r.StartMenuShortcutVerified&&r.StartMenuShortcutPath==b.StartMenuFile&&!File.Exists(b.ShortcutFile)&&!r.DesktopShortcutVerified,
    "desktop opt-out still creates the common Start menu entry");
   Check(HasWarning(r,"卸载入口")&&File.ReadAllText(Path.Combine(b.Root,".ymcc-setup","state.json")).Contains("卸载入口"),
    "HKLM refusal is a post-commit warning and is persisted in the installation summary");
   var link=DesktopShortcuts.Read(b.StartMenuFile);
   Check(link.Target==Path.Combine(b.Root,MaintenanceRegistration.Launcher)&&link.Icon==Image(b)&&link.WorkingDirectory==b.Root,
    "real shell link stores one shared launcher, working directory and product icon");

   var fresh=new Boundary(Path.Combine(dir,"fresh"));
   Check(Engine.AssessInstall(fresh).Action=="install","a clean directory needs no app registration");
   r=Run(fresh,true);
   Check(r.EarlyStart=="fixture-ready"&&!HasWarning(r,"EarlyStart Service"),"EarlyStart success has an independent receipt");
   Check(r.StartMenuShortcutVerified&&r.DesktopShortcutVerified&&File.Exists(fresh.StartMenuFile)&&File.Exists(fresh.ShortcutFile),
    "fresh install creates both common shortcuts when requested");
   r=Run(fresh,true);
   Check(r.StartMenuShortcutVerified&&r.DesktopShortcutVerified,"same-package reinstall can refresh owned links");

   var collision=new Boundary(Path.Combine(dir,"collision"));
   Write(collision.StartMenuFile,"foreign entry");
   r=Run(collision,true);
   Check(!r.StartMenuShortcutVerified&&r.DesktopShortcutVerified&&HasWarning(r,"公共开始菜单")&&File.ReadAllText(collision.StartMenuFile)=="foreign entry",
    "foreign same-name Start menu entry survives; core and desktop still install");
   var missing=new Boundary(Path.Combine(dir,"missing-programs")){ProgramsUnavailable=true};
   r=Run(missing,true);
   Check(!r.StartMenuShortcutVerified&&r.DesktopShortcutVerified&&HasWarning(r,"公共开始菜单")&&File.Exists(Image(missing)),
    "missing Common Programs does not fall back to current-user paths or block core installation");

   var interrupted=new Boundary(Path.Combine(dir,"recovery"));
   string work=interrupted.Work(),backup=Path.Combine(work,"backup"),dummy=Path.Combine(work,"source");
   Write(dummy,"test pending link");
   new FileTransaction(backup,work).Put(dummy,interrupted.StartMenuFile);
   Json.Save(Path.Combine(work,"result.json"),new Receipt{Root=interrupted.Root,Phase="applying"});
   Check(new Engine(interrupted,s=>{}).RecoverInterrupted()==1&&!File.Exists(interrupted.StartMenuFile),
    "interrupted recovery recognizes only the exact common Start menu link as an owned target");

   var busy=new Boundary(Path.Combine(dir,"busy")){CoreBusy=true};
   Write(Image(busy),"old core");
   string ui=Path.Combine(busy.Root,"YeManCC","index.html");Write(ui,"old UI");
   var plan=new Plan{DefenderExclusions=false};
   var denied=new Engine(busy,s=>{}).Execute(plan);
   Check(denied.Phase=="failed"&&denied.ErrorType==typeof(InstallTargetBusyException).FullName&&busy.RuntimeCalls==0&&busy.RegistryWrites==0&&File.ReadAllText(Image(busy))=="old core"&&File.ReadAllText(ui)=="old UI",
    "busy main process defers manual install before prerequisites or any core writes");
   busy.CoreBusy=false;busy.FinalCoreBusy=true;
   denied=new Engine(busy,s=>{}).Execute(plan);
   Check(denied.Phase=="failed"&&busy.RuntimeCalls==1&&busy.RegistryWrites==0&&File.ReadAllText(Image(busy))=="old core"&&File.ReadAllText(ui)=="old UI",
    "main process restarted during prerequisites still prevents file writes");
   busy.FinalCoreBusy=false;
   Check(Run(busy,false).Phase=="completed"&&File.ReadAllText(Image(busy))=="new core","manual retry after the main process exits succeeds");

   var interruptedCore=new Boundary(Path.Combine(dir,"recovery-core")){FinalCoreBusy=true};
   Write(Image(interruptedCore),"old core");work=interruptedCore.Work();backup=Path.Combine(work,"backup");dummy=Path.Combine(work,"source");
   Write(dummy,"interrupted generation");new FileTransaction(backup,work).Put(dummy,Image(interruptedCore));
   string recoveryReceipt=Path.Combine(work,"result.json");Json.Save(recoveryReceipt,new Receipt{Root=interruptedCore.Root,Phase="applying"});
   bool refused=false;try{new Engine(interruptedCore,s=>{}).RecoverInterrupted();}catch(IOException){refused=true;}
   Check(refused&&File.ReadAllText(Image(interruptedCore))=="interrupted generation"&&Json.Read<Receipt>(File.ReadAllText(recoveryReceipt)).Phase=="repair-required","recovery keeps current files and evidence while the exact main process blocks");
   interruptedCore.FinalCoreBusy=false;
   Check(new Engine(interruptedCore,s=>{}).RecoverInterrupted()==1&&File.ReadAllText(Image(interruptedCore))=="old core","interrupted install rolls back after the main process exits");

   var rollback=new Boundary(Path.Combine(dir,"rollback-busy")){RestartBeforeRollback=true};Write(Image(rollback),"old core");
   denied=new Engine(rollback,s=>{}).Execute(plan);
   Check(denied.Phase=="repair-required"&&File.ReadAllText(Image(rollback))=="new core"&&File.Exists(Path.Combine(denied.Backup,"file-journal.json")),
    "post-write rollback stops if the main program restarted, retaining repair evidence");
   rollback.CoreBusy=false;rollback.FinalCoreBusy=false;
   Check(new Engine(rollback,s=>{}).RecoverInterrupted()==1&&File.ReadAllText(Image(rollback))=="old core","next run recovers the recorded core generation before new installation");
   if(args.Length==2)TestOwnedProcessGate(Path.Combine(dir,"real-process"),Path.GetFullPath(args[1]));
   TestSteamShortcutMaintenance(Path.Combine(dir,"steam-shortcut"));
   TestLegacyInputArchive(Path.Combine(dir,"legacy-archive"));
   TestRtssUpgrade(Path.Combine(dir,"rtss-upgrade"));
   TestCssBackend(Path.Combine(dir,"css-backend"));
   return 0;
  } catch(Exception e) { Console.Error.WriteLine(e); return 1; }
 }
}
