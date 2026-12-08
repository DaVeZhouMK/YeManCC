param([Parameter(Mandatory)][string]$Output,[string]$BeforeLegacy)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'fixtures/media_power_projection_io.ps1')
$target=Resolve-MediaPowerProjectionOutput $Output
$main=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot '../native/main.cpp')
function Extract([string]$Pattern,[int]$Group=0){
    $rows=[regex]::Matches($main,$Pattern)
    if($rows.Count-ne 1){throw "Nonunique source anchor $Pattern"}
    $rows[0].Groups[$Group].Value
}
$scope=(Extract '(?ms)^struct PowerWriteAdmissionRejected .*?^};\r?\n')+(Extract '(?ms)^class PowerPolicyWriteScope .*?^};\r?\n')+(Extract '(?ms)^static PowerPolicyWriteScope requireMediaReadPermit\(.*?(?=^// The opt-in)')
$ingress=Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'
function Handler([string]$Name){(Extract ('(?ms)^    ipc_on\("gameMedia\.'+$Name+'", (.*?)^    }\);') 1)+'}'}
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_legacy_receipt_power.cpp.in')
$bind=if($BeforeLegacy){(Read-MediaPowerProjectionInput $BeforeLegacy).Trim()}else{Handler 'legacy'}
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* LEGACY */',$bind).Replace('/* BEGIN */',(Handler 'begin')).Replace('/* FINISH */',(Handler 'finish')).Replace('/* CLAIM */',(Handler 'claim')).Replace('/* CANCEL */',(Handler 'cancel')))
