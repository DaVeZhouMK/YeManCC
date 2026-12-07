# Embedded alongside the Decky transaction primitives. The package is authenticated
# by the updater ZIP SHA256 before any manifest here is read.
# Read identity from the process handle without enumerating loaded modules.
# Hooked/elevated tools must not force an upgrade to wait on their loader state.
function Initialize-YmccUpdaterProcessIdentity {
  if('Ymcc.UpdaterProcessIdentity' -as [type]){return}
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.ComponentModel;
using System.Runtime.InteropServices;
namespace Ymcc {
 public sealed class UpdaterIdentity { public string Image; public string Creation; }
 public static class UpdaterProcessIdentity {
  delegate bool EnumWindow(IntPtr window,IntPtr value);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindow callback,IntPtr value);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int count);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint timeout);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr h,out long birth,out long exit,out long kernel,out long user);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr h,uint flags,StringBuilder image,ref uint size);
  public static UpdaterIdentity ReadHandle(IntPtr handle) {
   uint wait=WaitForSingleObject(handle,0);if(wait==0)return null;if(wait!=258)throw new Win32Exception(Marshal.GetLastWin32Error());
   long birth,exit,kernel,user;if(!GetProcessTimes(handle,out birth,out exit,out kernel,out user))throw new Win32Exception(Marshal.GetLastWin32Error());
   uint size=32768;var image=new StringBuilder((int)size);if(!QueryFullProcessImageName(handle,0,image,ref size))throw new Win32Exception(Marshal.GetLastWin32Error());
   return new UpdaterIdentity {Image=image.ToString(),Creation=birth.ToString(System.Globalization.CultureInfo.InvariantCulture)};
  }
  public static UpdaterIdentity ReadId(uint pid) {
   IntPtr handle=OpenProcess(0x1000u|0x100000u,false,pid);
   if(handle==IntPtr.Zero){int error=Marshal.GetLastWin32Error();if(error==87)return null;throw new Win32Exception(error);}
   try{return ReadHandle(handle);}finally{CloseHandle(handle);}
  }
  public static bool RequestMaintenanceExit(IntPtr handle,uint pid) {
   uint message=RegisterWindowMessage("YeManCC.Maintenance.RequestExit.v1");
   if(message==0)return false;
   bool sent=false;
   EnumWindows(delegate(IntPtr window,IntPtr value) {
    uint owner;
    if(GetWindowThreadProcessId(window,out owner)==0||owner!=pid)return true;
    var name=new StringBuilder(32);
    if(GetClassName(window,name,name.Capacity)==0||name.ToString()!="QQ")return true;
    if(WaitForSingleObject(handle,0)!=258)return false;
    sent=PostMessage(window,message,IntPtr.Zero,IntPtr.Zero);
    return !sent;
   },IntPtr.Zero);
   return sent;
  }
 }
}
"@
}
function Get-YmccUpdaterProcessIdentity([Diagnostics.Process]$Process,[int]$ProcessId=0) {
  Initialize-YmccUpdaterProcessIdentity
  if($Process){return [Ymcc.UpdaterProcessIdentity]::ReadHandle($Process.Handle)}
  if($ProcessId -le 0){throw 'UPDATE_PROCESS_IDENTITY_MISSING'}
  return [Ymcc.UpdaterProcessIdentity]::ReadId([uint32]$ProcessId)
}

function Stop-YmccUpdaterParent([int]$ProcessId, [string]$ExpectedPath, [string]$CreationFileTime,
  [ValidateRange(0,60000)][int]$GraceMilliseconds=20000, [ValidateRange(1,60000)][int]$ForceMilliseconds=15000) {
  $process=$null
  try {
    try { $process=[Diagnostics.Process]::GetProcessById($ProcessId) } catch [ArgumentException] { return 'already-exited' }
    # Bind a handle before validating identity; never kill an unrelated reused PID.
    $null=$process.Handle
    if ($process.HasExited) { return 'already-exited' }
    $identity=Get-YmccUpdaterProcessIdentity -Process $process
    if (!$identity) { return 'already-exited' }
    if ([IO.Path]::GetFullPath($identity.Image) -ine [IO.Path]::GetFullPath($ExpectedPath) -or
        $identity.Creation -cne $CreationFileTime) {
      throw 'UPDATE_PARENT_IDENTITY_CHANGED'
    }
    $grace=[Diagnostics.Stopwatch]::StartNew()
    if ($GraceMilliseconds -gt 0 -and [IO.Path]::GetFileName($identity.Image) -ieq 'YeManCC.exe') {
      try {
        if ([Ymcc.UpdaterProcessIdentity]::RequestMaintenanceExit($process.Handle,[uint32]$ProcessId) -and
            $process.WaitForExit([int][Math]::Max(0,[Math]::Min(750,$GraceMilliseconds-$grace.ElapsedMilliseconds)))) {
          return 'graceful'
        }
      } catch { }
    }
    try { $null=$process.CloseMainWindow() } catch { }
    if ($process.WaitForExit([int][Math]::Max(0,$GraceMilliseconds-$grace.ElapsedMilliseconds))) { return 'graceful' }
    # Only the authenticated outgoing YMCC process is force-stopped, under the
    # module maintenance lease. Driver installers and foreign processes are excluded.
    if (!$process.HasExited) { $process.Kill() }
    if (!$process.WaitForExit($ForceMilliseconds)) { throw 'UPDATE_PARENT_EXIT_TIMEOUT' }
    return 'forced-owned-parent'
  } finally { if ($process) { $process.Dispose() } }
}
function Confirm-YmccRollbackChildExit($Process,[string]$ExpectedPath,[ValidateRange(1,60000)][int]$ForceMilliseconds=30000) {
  # Keep using the launched process handle as the exit authority. A missing
  # identity, or the PID lookup returning "already exited", is not that proof.
  if ($Process.WaitForExit(0)) { return }
  try {
    $identity=Get-YmccUpdaterProcessIdentity -Process $Process
    if (!$identity) { throw 'UPDATE_ROLLBACK_CHILD_IDENTITY_MISSING' }
    $null=Stop-YmccUpdaterParent $Process.Id $ExpectedPath $identity.Creation 0 $ForceMilliseconds
  } catch {
    # Identity lookup can race with a natural exit. Only accept that race
    # if the original handle is now signalled, not if the PID disappeared.
    if ($Process.WaitForExit(0)) { return }
    throw
  }
  if (!$Process.WaitForExit(0)) { throw 'UPDATE_ROLLBACK_CHILD_STILL_RUNNING' }
}
function Test-YmccModuleFile([string]$Relative) {
  return $Relative -cmatch '^feature-assets/(virtual-gamepad|gyro-motion)/[A-Za-z0-9_-][A-Za-z0-9_./-]*$' -and
    $Relative -cnotmatch '(^|/)(\.\.?|logs?|cache|settings|user-data)(/|$)|\.(log|tmp|bak)$'
}
# Persistent module records are bounded proof, not defaults. Validate duplicate
# keys before PowerShell's JSON conversion can discard them (including PS 5.1).
function Initialize-YmccModuleJournalJson {
  if('Ymcc.ModuleJournalJson' -as [type]){return}
  Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Globalization;
namespace Ymcc {
 public static class ModuleJournalJson {
  sealed class Frame { internal bool Object; internal bool Key=true; internal HashSet<string> Keys=new HashSet<string>(StringComparer.OrdinalIgnoreCase); }
  static string String(string text, ref int i) {
   var value=new StringBuilder();
   while(++i<text.Length) {
    char c=text[i]; if(c=='"')return value.ToString();
    if(c<32)throw new IOException("MODULE_JSON_CONTROL_CHARACTER");
    if(c!='\\'){value.Append(c);continue;}
    if(++i>=text.Length)break;c=text[i];
    switch(c) {
     case '"':case '\\':case '/':value.Append(c);break;
     case 'b':value.Append('\b');break;case 'f':value.Append('\f');break;
     case 'n':value.Append('\n');break;case 'r':value.Append('\r');break;case 't':value.Append('\t');break;
     case 'u':
      if(i+4>=text.Length)throw new IOException("MODULE_JSON_UNICODE_TRUNCATED");
      value.Append((char)int.Parse(text.Substring(i+1,4),NumberStyles.HexNumber,CultureInfo.InvariantCulture));i+=4;break;
     default:throw new IOException("MODULE_JSON_ESCAPE_INVALID");
    }
   }
   throw new IOException("MODULE_JSON_STRING_TRUNCATED");
  }
  public static void AssertObject(string text) {
   var stack=new Stack<Frame>();bool started=false;
   for(int i=0;i<text.Length;i++) {
    char c=text[i];if(char.IsWhiteSpace(c))continue;
    if(started&&stack.Count==0)throw new IOException("MODULE_JSON_TRAILING_DATA");
    if(!started){if(c!='{')throw new IOException("MODULE_JSON_ROOT_INVALID");started=true;}
    if(c=='"') {
     string key=String(text,ref i);
     if(stack.Count>0&&stack.Peek().Object&&stack.Peek().Key) {
      if(!stack.Peek().Keys.Add(key))throw new IOException("MODULE_JSON_DUPLICATE_FIELD");
      stack.Peek().Key=false;
     }
    } else if(c=='{'||c=='[') {
     if(stack.Count>=64)throw new IOException("MODULE_JSON_DEPTH_LIMIT");
     stack.Push(new Frame{Object=c=='{'});
    } else if(c=='}'||c==']') {
     if(stack.Count==0||stack.Pop().Object!=(c=='}'))throw new IOException("MODULE_JSON_STRUCTURE_INVALID");
    } else if(c==','&&stack.Count>0&&stack.Peek().Object)stack.Peek().Key=true;
   }
   if(!started||stack.Count!=0)throw new IOException("MODULE_JSON_INCOMPLETE");
  }
 }
}
"@
}
function Test-YmccModuleJournalExists([string]$Path){
  try{$null=[IO.File]::GetAttributes($Path);return $true}
  catch [IO.FileNotFoundException]{return $false}
  catch [IO.DirectoryNotFoundException]{return $false}
}
function Read-YmccModuleJournalJson([string]$Path){
  $safe=Resolve-YmccDeckyPath ([IO.Path]::GetDirectoryName($Path)) ([IO.Path]::GetFileName($Path))
  if(([IO.File]::GetAttributes($safe) -band ([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)) -ne 0){throw 'MODULE_JSON_NOT_REGULAR'}
  $moduleJournalStream=[IO.File]::Open($safe,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{
    if($moduleJournalStream.Length -lt 1 -or $moduleJournalStream.Length -gt 4194304){throw 'MODULE_JSON_SIZE_INVALID'}
    $moduleJournalReader=[IO.StreamReader]::new($moduleJournalStream,[Text.UTF8Encoding]::new($false,$true),$true)
    try{$text=$moduleJournalReader.ReadToEnd()}finally{$moduleJournalReader.Dispose()}
  }finally{$moduleJournalStream.Dispose()}
  Initialize-YmccModuleJournalJson;[Ymcc.ModuleJournalJson]::AssertObject($text)
  return ($text|ConvertFrom-Json -ErrorAction Stop)
}
function Test-YmccModuleInteger($Value){return $Value -is [byte] -or $Value -is [int16] -or $Value -is [int32] -or $Value -is [int64]}
function Test-YmccModuleObject($Value){return $null -ne $Value -and ($Value -is [pscustomobject] -or $Value -is [Collections.IDictionary])}
function Assert-YmccModuleManifest($Manifest, [string]$Version='') {
  if (!(Test-YmccModuleObject $Manifest) -or !(Test-YmccModuleInteger $Manifest.schemaVersion) -or $Manifest.schemaVersion -ne 1 -or
      $Manifest.owner -isnot [string] -or $Manifest.owner -cne 'YMCC' -or $Manifest.packageVersion -isnot [string] -or [string]::IsNullOrWhiteSpace($Manifest.packageVersion) -or
      ($Version -and $Manifest.packageVersion -cne $Version) -or $Manifest.files -isnot [array] -or $Manifest.files.Count -lt 6 -or $Manifest.files.Count -gt 10000) { throw 'MODULE_MANIFEST_INVALID' }
  $seen=@{};$rows=New-Object 'System.Collections.Generic.List[string]'
  foreach ($file in $Manifest.files) {
    if (!(Test-YmccModuleObject $file) -or $file.path -isnot [string] -or !(Test-YmccModuleFile $file.path) -or $file.path.Contains('//') -or $seen.ContainsKey($file.path) -or
        $file.sha256 -isnot [string] -or $file.sha256 -cnotmatch '^[a-fA-F0-9]{64}$' -or !(Test-YmccModuleInteger $file.bytes) -or $file.bytes -lt 0 -or $file.bytes -gt 2147483648) { throw 'MODULE_MANIFEST_FILE_INVALID' }
    $seen[$file.path]=$true;$rows.Add($file.path+'|'+$file.bytes.ToString([Globalization.CultureInfo]::InvariantCulture)+'|'+$file.sha256)
  }
  foreach ($name in @('YeManInputHost.exe','YeManInputHost.dll','YeManInputHost.deps.json','YeManInputHost.runtimeconfig.json','HIDMaestro.Core.dll')) {
    if (!$seen.ContainsKey('feature-assets/virtual-gamepad/'+$name)) { throw ('MODULE_REQUIRED_FILE_MISSING '+$name) }
  }
  if (!@($Manifest.files | Where-Object { $_.path.StartsWith('feature-assets/gyro-motion/') }).Count) { throw 'MODULE_GYRO_PAYLOAD_MISSING' }
  if($Manifest.PSObject.Properties['compatibility']){
    $compat=$Manifest.compatibility
    if(!(Test-YmccModuleObject $compat) -or $compat.sourceKind -isnot [string] -or $compat.sourceKind -cne 'full-package-v1' -or
       $compat.payloadHashScope -isnot [string] -or $compat.payloadHashScope -cne 'manifest-files-v1' -or
       $compat.payloadSha256 -isnot [string] -or $compat.payloadSha256 -cnotmatch '^[a-fA-F0-9]{64}$' -or
       $compat.scriptSha256 -isnot [string] -or $compat.scriptSha256 -cnotmatch '^[a-fA-F0-9]{64}$' -or $compat.applyAfterYmccCommit -isnot [bool] -or !$compat.applyAfterYmccCommit){throw 'MODULE_COMPATIBILITY_INVALID'}
    $ordered=$rows.ToArray();[Array]::Sort($ordered,[StringComparer]::Ordinal);$sha=[Security.Cryptography.SHA256]::Create()
    try{$identity=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($ordered -join "`n"))))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
    if($identity -ine $compat.payloadSha256){throw 'MODULE_PAYLOAD_IDENTITY_INVALID'}
  }
}
function Test-YmccModuleInventoryEqual($Left,$Right){
  Assert-YmccModuleManifest $Left;Assert-YmccModuleManifest $Right
  if($Left.files.Count -ne $Right.files.Count){return $false}
  $known=@{};foreach($file in $Left.files){$known[$file.path]=$file}
  foreach($file in $Right.files){if(!$known.ContainsKey($file.path) -or $known[$file.path].bytes -ne $file.bytes -or $known[$file.path].sha256 -ine $file.sha256){return $false}}
  return $true
}
function Merge-YmccModuleManifestAnnotations($Manifest,$Previous){
  # Incoming records are the baseline; legacy annotations may be discarded.
  $copy=$Manifest|ConvertTo-Json -Depth 64 -Compress|ConvertFrom-Json
  Assert-YmccModuleManifest $copy;return $copy
}
function New-YmccModuleManifest([string]$Source, [string]$Version) {
  $moduleFixtureRoot=Resolve-YmccDeckyPath $Source; $files=@()
  foreach ($relative in @('feature-assets/virtual-gamepad','feature-assets/gyro-motion')) {
    $folder=Resolve-YmccDeckyPath $moduleFixtureRoot $relative
    foreach ($file in @(Get-ChildItem -LiteralPath $folder -Recurse -File -Force -ErrorAction Stop | Sort-Object FullName)) {
      $name=$file.FullName.Substring($moduleFixtureRoot.Length+1).Replace('\','/')
      if (!(Test-YmccModuleFile $name)) { throw ('MODULE_UNOWNED_PACKAGE_FILE '+$name) }
      $safe=Resolve-YmccDeckyPath $moduleFixtureRoot $name
      $files += [pscustomobject]@{path=$name;bytes=$file.Length;sha256=(Get-YmccDeckyHash $safe)}
    }
  }
  $manifest=[pscustomobject]@{schemaVersion=1;owner='YMCC';packageVersion=$Version;files=$files}
  Assert-YmccModuleManifest $manifest $Version
  return $manifest
}
function Get-YmccModulePlan([string]$Source, [string]$Target, $Manifest, [string]$Version, [switch]$InstalledPayload) {
  Assert-YmccModuleManifest $Manifest $Version
  $sourceHome=Resolve-YmccDeckyPath $Source; $targetHome=Resolve-YmccDeckyPath $Target
  if($InstalledPayload){
    # Reconcile only an already verified, complete installed tuple. No archive
    # or copy from an old receipt is needed to retire obsolete owned files.
    if($sourceHome -ine $targetHome){throw 'MODULE_CURRENT_PAYLOAD_TARGET_INVALID'}
  }elseif ($sourceHome -ieq $targetHome -or $sourceHome.StartsWith($targetHome+'\',[StringComparison]::OrdinalIgnoreCase) -or $targetHome.StartsWith($sourceHome+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'MODULE_SOURCE_TARGET_OVERLAP' }
  # Validate the complete incoming tuple before any legacy metadata is retired.
  foreach($file in @($Manifest.files)){
    $sourceFile=Resolve-YmccDeckyPath $sourceHome $file.path
    if(![IO.File]::Exists($sourceFile) -or ([IO.FileInfo]$sourceFile).Length -ne $file.bytes -or (Get-YmccDeckyHash $sourceFile) -cne $file.sha256){throw ('MODULE_PACKAGE_HASH_MISMATCH '+$file.path)}
  }
  $entries=@(); $incoming=@{}
  foreach ($file in @($Manifest.files)) {
    $src=Resolve-YmccDeckyPath $sourceHome $file.path; $dst=Resolve-YmccUpdateFileTarget $targetHome $file.path
    if (![IO.File]::Exists($src) -or ([IO.FileInfo]$src).Length -ne $file.bytes -or (Get-YmccDeckyHash $src) -cne $file.sha256) { throw ('MODULE_PACKAGE_HASH_MISMATCH '+$file.path) }
    $before=$null; if ([IO.File]::Exists($dst)) { $before=Get-YmccDeckyHash $dst }
    if($InstalledPayload -and $before -cne $file.sha256){throw 'MODULE_CURRENT_PAYLOAD_CHANGED'}
    $incoming[$file.path]=$true
    if ($before -cne $file.sha256) { $entries += [pscustomobject]@{path=$file.path;source=$src;before=$before;after=$file.sha256;remove=$false;bytes=$null} }
  }
  # The authenticated incoming package supplies a coherent SDK/consumer tuple.
  # Installed BUS/driver state is still handled by its existing setup path.
  $receipt=Resolve-YmccUpdateFileTarget $targetHome '.ymcc-input-managed.json'
  $previous=$null
  $receiptExists=Test-YmccModuleJournalExists $receipt
  if ($receiptExists) {
    try{$previous=Read-YmccModuleJournalJson $receipt;Assert-YmccModuleManifest $previous}
    catch{Move-YmccLegacyUpdateMetadata $targetHome '.ymcc-input-managed.json';$previous=$null;$receiptExists=$false}
    foreach ($file in @($previous.files | Where-Object { $null -ne $_ })) {
      if ($incoming.ContainsKey($file.path)) { continue }
      $dst=Resolve-YmccUpdateFileTarget $targetHome $file.path
      if ([IO.File]::Exists($dst) -and (Get-YmccDeckyHash $dst) -ceq $file.sha256) { $entries += [pscustomobject]@{path=$file.path;source=$null;before=$file.sha256;after=$null;remove=$true;bytes=$null} }
    }
  }
  # Clean stale code/data only inside the two YMCC-owned module roots.
  # This also works when the old receipt was corrupt and could not be trusted.
  $planned=@{};foreach($entry in $entries){$planned[$entry.path]=$true}
  foreach($rootName in @('feature-assets/virtual-gamepad','feature-assets/gyro-motion')){
    $folder=Resolve-YmccDeckyPath $targetHome $rootName
    if(![IO.Directory]::Exists($folder)){continue}
    foreach($old in @(Get-ChildItem -LiteralPath $folder -Recurse -File -Force -ErrorAction Stop)){
      $relative=$old.FullName.Substring($targetHome.Length+1).Replace('\','/')
      if($incoming.ContainsKey($relative) -or $planned.ContainsKey($relative) -or !(Test-YmccModuleFile $relative)){continue}
      $safe=Resolve-YmccDeckyPath $targetHome $relative;$hash=Get-YmccDeckyHash $safe
      $entries += [pscustomobject]@{path=$relative;source=$null;before=$hash;after=$null;remove=$true;bytes=$null};$planned[$relative]=$true
    }
  }
  $receiptManifest=Merge-YmccModuleManifestAnnotations $Manifest $previous
  $receiptBytes=[Text.Encoding]::UTF8.GetBytes(($receiptManifest | ConvertTo-Json -Depth 64 -Compress))
  if($receiptBytes.Length -gt 4194304){throw 'MODULE_RECEIPT_TOO_LARGE'}
  $sha=[Security.Cryptography.SHA256]::Create()
  try { $receiptHash=([BitConverter]::ToString($sha.ComputeHash($receiptBytes))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
  $before=$null; if ($receiptExists) { $before=Get-YmccDeckyHash $receipt }
  if ($before -cne $receiptHash) { $entries += [pscustomobject]@{path='.ymcc-input-managed.json';source=$null;before=$before;after=$receiptHash;remove=$false;bytes=$receiptBytes} }
  foreach ($entry in $entries) { if ($entry.before) {
    Assert-YmccUpdateTargetWritable (Resolve-YmccDeckyPath $targetHome $entry.path)
  } }
  return [pscustomobject]@{source=$sourceHome;target=$targetHome;entries=$entries;manifest=$Manifest}
}
function Install-YmccModulePackage($Plan, [string]$BackupRoot) {
  $lease=Enter-YmccModuleMaintenance
  try { return Invoke-YmccDeckyInstall $Plan $BackupRoot }
  finally { Exit-YmccModuleMaintenance $lease }
}
function Restore-YmccModulePackage($Transaction) {
  $lease=Enter-YmccModuleMaintenance
  try { Undo-YmccDeckyTransaction $Transaction }
  finally { Exit-YmccModuleMaintenance $lease }
}
