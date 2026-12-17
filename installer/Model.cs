using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace YeMan.Setup {
 public sealed class Blob { public string Path; public string Sha256; public long Length; }
 public sealed class Bundle { public int Schema; public string Version; public string CoreVersion; public Blob[] Files; }
 public sealed class Plan {
  public const string InstallRoot = @"C:\SOFT\YeMan";
  public string Root = InstallRoot;
  public string Mode = "install";
  // Legacy program-download and reset requests are explicitly rejected.
  public bool Online;
  public bool ResetSettings;
  public bool DesktopShortcut = true;
  public bool DefenderExclusions = true;
  public bool DownloadWebView;
  public static void Validate(Plan plan) {
   if(plan==null)throw new IOException("缺少安装计划");
   if(plan.Online)throw new IOException("YMCC 仅使用包内版本，不支持在线更新");
   if((plan.Mode!="install"&&plan.Mode!="first")||plan.ResetSettings)throw new IOException("此安装器支持本地安装或更新，不支持重新设置");
   if(!string.Equals(SafeFiles.Full(plan.Root),InstallRoot,StringComparison.OrdinalIgnoreCase))throw new IOException("此版本固定安装到 C:\\SOFT\\YeMan，暂不支持更换位置");
   plan.Root=InstallRoot;
  }
 }
 public sealed class Receipt {
  public string OperationId; public string Phase; public string Root; public string Version;
  public string CoreVersion; public string StartedUtc; public string FinishedUtc; public string Error;
  public string ErrorType,ErrorDetails;public int? ErrorHResult;
  public bool RebootRequired; public string Backup; public string SystemActions = "NOT_RUN";
  public string LegacyInputArchiveCleanup;
  public List<string> Events = new List<string>();
  public List<string> Warnings = new List<string>();
  public DefenderRecord Defender = new DefenderRecord();
  public HidHideRecord HidHide = new HidHideRecord();
  public string EarlyStart="NOT_RUN";
  public bool DesktopShortcutRequested,DesktopShortcutVerified;
  public string DesktopShortcutPath;
  public bool StartMenuShortcutVerified;
  public string StartMenuShortcutPath;
  public List<string> RemovedHidHideDesktopShortcuts = new List<string>();
 }
 public sealed class InstallAssessment {
  public string PackageVersion; public string Action; public string Label; public string Error; public bool Allowed;
 }
 public static class Json {
  public static string Write(object o) { return new JavaScriptSerializer { MaxJsonLength = 16000000 }.Serialize(o); }
  public static T Read<T>(string s) { return new JavaScriptSerializer { MaxJsonLength = 16000000 }.Deserialize<T>(s); }
  public static void Save(string p, object o) {
   string temp=p+".tmp-"+Guid.NewGuid().ToString("N");
   try{byte[] bytes=new UTF8Encoding(false).GetBytes(Write(o));using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){stream.Write(bytes,0,bytes.Length);stream.Flush(true);}SafeFiles.SharingIo(()=>{if(File.Exists(p))File.Replace(temp,p,null);else File.Move(temp,p);});WorkSecurity.Seal(p);}
   finally{if(File.Exists(temp))File.Delete(temp);}
  }
 }
 public static class Config {
  public sealed class SettingsPath {public string path;public string backup;}
  public sealed class SettingsBaseline {public int formatVersion;public SettingsPath document;public SettingsPath[] legacyImports;public SettingsPath[] independentUserFiles;}
  static readonly string[] RequiredSettingsPaths = { @"PowerControl\yeman-settings.json", @"PowerControl\yeman-settings.json.bak" };
  // Match the package and built-in updater ownership rules independently of the incoming manifest.
  static readonly System.Text.RegularExpressions.Regex OwnedSettings = new System.Text.RegularExpressions.Regex(
   @"\APowerControl\\(?:yeman-settings\.json|ui-settings\.json|summon\.json|music_player\.json|performance-schedule\.json|control-config\.json|tdp\.txt|fps-ac\.txt|autofloat\.json|tdp-auto-apply\.json|cpu_profiles\.json|cpu_autostart\.json|cpu_auto_enable\.json|cpu_lock\.json|Sleep\\sleepguard\.json|launch_apps\.json|boot_config\.json|yeman-power-scheme\.json|tray_resident\.json|autoclose\.json|ui-background\\(?:background|dynamic-online|dynamic)\.json|game-custom\.json)(?:\z|\\|\.bak|\.corrupt-|\.before-(?:user-reset|upgrade|auto-recovery|bounded-recovery|backup-replacement)-|\.ymcc-retired-)",
   System.Text.RegularExpressions.RegexOptions.IgnoreCase|System.Text.RegularExpressions.RegexOptions.CultureInvariant);
  internal static bool IsUserSettingsPath(string relative,bool protectContainers) {
   string path=relative.Replace('/','\\');
   // A deferred first-launch migration can still consume this older layout.
   const string legacyPrefix=@"YeManCC\";
   if(path.StartsWith(legacyPrefix,StringComparison.OrdinalIgnoreCase))path=path.Substring(legacyPrefix.Length);
   // Pause recovery state belongs to this installation, including rollback and maintenance.
   const string sleep= @"PowerControl\Sleep\";
   if(path.StartsWith(sleep,StringComparison.OrdinalIgnoreCase)){
    string local=path.Substring(sleep.Length);
    if(local.Equals("quickapp_suspended.json",StringComparison.OrdinalIgnoreCase)||
       local.Equals("manual-suspended",StringComparison.OrdinalIgnoreCase)||local.StartsWith(@"manual-suspended\",StringComparison.OrdinalIgnoreCase)||
       local.Equals("suspended",StringComparison.OrdinalIgnoreCase)||local.StartsWith(@"suspended\",StringComparison.OrdinalIgnoreCase))return true;
   }
   return OwnedSettings.IsMatch(path)||(protectContainers&&(path.Equals("PowerControl",StringComparison.OrdinalIgnoreCase)||path.Equals(@"PowerControl\Sleep",StringComparison.OrdinalIgnoreCase)||path.Equals(@"PowerControl\ui-background",StringComparison.OrdinalIgnoreCase)));
  }
  internal static bool IsUserSettingsTarget(string root,string target) {
   return SafeFiles.Under(target,root)&&IsUserSettingsPath(Path.GetFullPath(target).Substring(Path.GetFullPath(root).TrimEnd('\\').Length+1),false);
  }
  const string MemReductIni=@"PowerControl\MG-AUTO\memreduct.ini";
  const string LegacyMemReductIni=@"YeManCC\"+MemReductIni;
  internal static IEnumerable<string> MemReductIniPaths() { yield return MemReductIni; yield return LegacyMemReductIni; }
  internal static bool IsMemReductIni(string relative) {
   string path=relative.Replace('/','\\');
   return path.Equals(MemReductIni,StringComparison.OrdinalIgnoreCase)||path.Equals(LegacyMemReductIni,StringComparison.OrdinalIgnoreCase);
  }
  internal static bool IsMemReductIniTarget(string root,string target) {
   return SafeFiles.Under(target,root)&&IsMemReductIni(Path.GetFullPath(target).Substring(Path.GetFullPath(root).TrimEnd('\\').Length+1));
  }
  // The INI is an optional seed, not an owned removal or rollback target.
  internal static void ExcludeUserSettingsPaths(ISet<string> files) { files.ExceptWith(new List<string>(files).FindAll(p=>IsUserSettingsPath(p,true)||IsMemReductIni(p))); }
  public static HashSet<string> MutableProgramPaths(string app) {
   var paths=new HashSet<string>(RequiredSettingsPaths,StringComparer.OrdinalIgnoreCase);
   string file=Path.Combine(app,@"PowerControl\settings-baseline.json");
   if(!File.Exists(file))return paths;
   var baseline=Json.Read<SettingsBaseline>(File.ReadAllText(file));
   if(baseline==null||baseline.formatVersion!=1||baseline.document==null||baseline.document.path!="yeman-settings.json")throw new IOException("包内设置保留清单无效");
   var entries=new List<SettingsPath>{baseline.document};
   if(baseline.legacyImports!=null)entries.AddRange(baseline.legacyImports);
   if(baseline.independentUserFiles!=null)entries.AddRange(baseline.independentUserFiles);
   foreach(var entry in entries) {
    if(entry==null||string.IsNullOrEmpty(entry.path))throw new IOException("包内设置保留路径无效");
    foreach(string relative in new[]{entry.path,entry.backup})if(!string.IsNullOrEmpty(relative))paths.Add("PowerControl\\"+SafeFiles.EntryName(relative).Replace('/','\\'));
   }
   return paths;
  }
  public static Version StrictVersion(string s) {
   if (s == null || !System.Text.RegularExpressions.Regex.IsMatch(s, @"^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$")) throw new InvalidDataException("版本号格式无效");
   return new Version(s);
  }
 }
}
