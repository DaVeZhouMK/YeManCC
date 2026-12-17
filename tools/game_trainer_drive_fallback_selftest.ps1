# Run in a disposable powershell.exe process. Do not mount or remove any drives.
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('ymcc-drive-'+[guid]::NewGuid().ToString('N'))
$pc=New-Item -ItemType Directory -Path "$root\PowerControl"
Copy-Item "$PSScriptRoot\..\PowerControl\Trainer" $pc.FullName -Recurse
Copy-Item "$PSScriptRoot\..\PowerControl\GameTitlePolicy.ps1" $pc.FullName
$backend=Import-Module "$pc\Trainer\TrainerBackend.psm1" -PassThru -DisableNameChecking
& $backend {
 param($base)
 function Get-PSDrive { param($Name,$PSProvider,$ErrorAction) if($online){return 'D'} }
 $online=$false
 $env:APPDATA="$base\profile"
 $env:LOCALAPPDATA="$base\local"
 $env:YEMAN_STEAM_BIG_PICTURE_DATA_ROOT='D:\stale'
 $settings=Get-TrainerProfileDirectory 'GCM Settings'
 $default=Get-TrainerProfileDirectory 'GCM Trainers'
 [void][IO.Directory]::CreateDirectory($settings)
 $file="$settings\settings.json"
 if((Get-GcmTrainerRoot $settings $default) -ne $default){throw 'fresh profile'}
 [IO.File]::WriteAllText($file,'{"downloadPath":"D:\\stale"}')
 if((Get-GcmTrainerRoot $settings $default) -ne $default){throw 'stale config'}
 $exe="$base\Game.exe"
 [IO.File]::WriteAllText($exe,'fixture')
 $identity=Resolve-TrainerIdentity 'GAMER520' $exe "$base\db" @{games=@{}}
 if($identity.method -ne 'exact-title'){throw 'no library'}
 foreach($path in @("$base\local\YeMan\CustomSteamLibrary\data","$base\YeManCC\CustomSteamLibrary\data")){
   [void][IO.Directory]::CreateDirectory("$path\state")
   [IO.File]::WriteAllText("$path\state\library-scan.json",('x'*100))
   if((Get-TrainerDefaultLibraryRoot) -ne $path){throw "library $path"}
 }
 $env:APPDATA='D:\old'
 if((Get-TrainerProfileDirectory 'GCM Trainers') -match '^D:'){throw 'stale profile'}
 $online=$true
 if((Get-TrainerDefaultLibraryRoot) -ne 'D:\stale'){throw 'valid override'}
 if([IO.File]::ReadAllText($file) -ne '{"downloadPath":"D:\\stale"}'){throw 'overwritten'}
 "PASS $base"
} $root
