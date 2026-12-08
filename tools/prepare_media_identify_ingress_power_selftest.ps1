param([Parameter(Mandatory)][string]$Output,[string]$BeforeIdentify,[string]$BeforeIngress)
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
$ingress=if($BeforeIngress){Read-MediaPowerProjectionInput $BeforeIngress}else{Extract '(?ms)^        const bool optionalMediaRead=.*?^        }\r?\n(?=        if\(cmd=="gameMedia\.background")'}
$handler=if($BeforeIdentify){(Read-MediaPowerProjectionInput $BeforeIdentify).Trim()}else{(Extract '(?ms)^    ipc_on\("gameMedia\.identify", (.*?)^    }\);' 1)+'}'}
$template=Read-MediaPowerProjectionInput (Join-Path $PSScriptRoot 'fixtures/media_identify_ingress_power.cpp.in')
Write-MediaPowerProjection $target ($template.Replace('/* SCOPE */',$scope).Replace('/* INGRESS */',$ingress).Replace('/* HANDLER */',$handler))
