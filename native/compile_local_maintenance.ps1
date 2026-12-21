[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
$sourceRoot=Join-Path (Split-Path $PSScriptRoot -Parent) 'installer'
$out=Join-Path $OutputDirectory 'YMCC-LocalMaintenance.exe'
$inventory=Join-Path $OutputDirectory 'YMCC-LocalMaintenance.files'
# Only known program paths. Never enumerate the installed directory for removal.
$files=@('YeManCC/YeManCC.exe','YeManCC/native-build-identity.json','YeManCC/YeManRecoveryService.exe',
 'YeManCC/YeManControllerVisibilityProbe.exe','YeManCC/YMCCNetworkLogonWorker.exe','YeManCC/YMCCRtssProfileHelper.exe')
$web=Join-Path (Split-Path $OutputDirectory -Parent) 'Web'
if(Test-Path -LiteralPath (Join-Path $web 'index.html') -PathType Leaf){
 $web=[IO.Path]::GetFullPath($web)
 foreach($item in Get-ChildItem -LiteralPath $web -File -Recurse) {
    $rel=$item.FullName.Substring($web.Length+1).Replace('\','/')
    if($rel -cmatch '^(?:index\.html|app\.config\.json|(?:assets|boot-modes)/[a-zA-Z0-9_./-]+\.(?:js|css|woff2?|png|jpg|webp|svg|mp4))$'){
        $files+='YeManCC/'+$rel
    }
 }
}
[IO.File]::WriteAllLines($inventory,[string[]]$files,[Text.UTF8Encoding]::new($false))
$out=[IO.Path]::GetFullPath($out)
$inventory=[IO.Path]::GetFullPath($inventory)
$framework=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc=Join-Path $framework 'csc.exe'
$names=@('Model','SafeFiles','Native','DesktopShortcuts','InstallPlatform','WorkSecurity','MaintenanceRegistration','MaintenanceProgram','MaintenanceRollback','MaintenanceUpdate','EarlyStart','DefenderExclusions','HidHide','RuntimeProtectionProbe','Runtimes')
$sources=@($names|ForEach-Object{Join-Path $sourceRoot ($_.ToString()+'.cs')})
$common=@('/define:YMCC_MAINTENANCE_ONLY','/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/utf8output',('/lib:'+$framework),'/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Management.dll','/r:System.ServiceProcess.dll','/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:Microsoft.CSharp.dll')
& $csc @common '/main:YeMan.Setup.MaintenanceProgram' ("/out:"+$out) ("/win32icon:"+(Join-Path $sourceRoot 'ui\app.ico')) ("/win32manifest:"+(Join-Path $sourceRoot 'maintenance.manifest')) ("/resource:"+$inventory+',maintenance.files') @sources
if ($LASTEXITCODE) { throw "Maintenance compilation failed ($LASTEXITCODE)" }
