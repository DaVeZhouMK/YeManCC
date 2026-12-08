param([Parameter(Mandatory)][string]$Output,[string]$BeforeTextRead)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
function Extract([string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($main,$Pattern)
    if($rows.Count-ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^static bool isPowerRegistryPath)')
$ingress=Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
function Handler([string]$Command){(Extract ('(?ms)^    ipc_on\("'+[regex]::Escape($Command)+'", (.*?)^    }\);') 1)+'}'}
$read=if($BeforeTextRead){(Read-MediaPowerProjectionInput $BeforeTextRead).Trim()}else{Handler 'fs.readTextFile'}
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/steam_media_inventory_power.cpp.in')
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* TEXT */',$read).Replace('/* DIRECTORY */',(Handler 'fs.readDir')).Replace('/* ROOTS */',(Handler 'steamInformation.get')))
